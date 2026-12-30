const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { db } = require('./db');
const { nowIso, HttpError } = require('./util');

const COOKIE = 'sm_session';
const SESSION_DAYS = 30;

function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

function verifyPassword(password, hash) {
  try {
    return bcrypt.compareSync(password, hash);
  } catch {
    return false;
  }
}

function publicUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    university: row.university || '',
    programme: row.programme || '',
    level: row.level || '',
    created_at: row.created_at
  };
}

function isHttps(req) {
  return Boolean(req && (req.secure || req.headers?.['x-forwarded-proto'] === 'https'));
}

function cookieOptions(req, maxAge) {
  const https = isHttps(req);
  return {
    httpOnly: true,
    // SameSite=None lets the cookie work inside the embedded preview panel on HTTPS.
    sameSite: https ? 'none' : 'lax',
    secure: https || process.env.COOKIE_SECURE === '1',
    path: '/',
    ...(maxAge ? { maxAge } : {})
  };
}

function createSession(res, userId, req) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresMs = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  db.prepare('INSERT INTO sessions (token, user_id, expires_ms, created_at) VALUES (?, ?, ?, ?)').run(token, userId, expiresMs, nowIso());
  // Opportunistic cleanup of expired sessions.
  db.prepare('DELETE FROM sessions WHERE expires_ms < ?').run(Date.now());
  res.cookie(COOKIE, token, cookieOptions(req, SESSION_DAYS * 24 * 60 * 60 * 1000));
  return token;
}

function destroySession(req, res) {
  const token = req.cookies?.[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.clearCookie(COOKIE, cookieOptions(req));
}

function getUserFromRequest(req) {
  const token = req.cookies?.[COOKIE];
  if (!token) return null;
  const session = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!session) return null;
  if (Number(session.expires_ms) < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.user_id);
  return user || null;
}

function requireAuth(req, res, next) {
  const user = getUserFromRequest(req);
  if (!user) return next(new HttpError(401, 'Please log in to continue.'));
  req.user = user;
  next();
}

module.exports = { COOKIE, hashPassword, verifyPassword, publicUser, createSession, destroySession, getUserFromRequest, requireAuth };
