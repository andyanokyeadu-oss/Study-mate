const express = require('express');
const { db } = require('../db');
const { wrap, nowIso, cleanText, isEmail, HttpError } = require('../util');
const { hashPassword, verifyPassword, publicUser, createSession, destroySession, requireAuth } = require('../auth');
const { providerInfo } = require('../ai');

const router = express.Router();

router.post(
  '/register',
  wrap(async (req, res) => {
    const name = cleanText(req.body?.name, 80);
    const email = cleanText(req.body?.email, 160).toLowerCase();
    const password = String(req.body?.password || '');
    const university = cleanText(req.body?.university, 120);
    const programme = cleanText(req.body?.programme, 120);
    const level = cleanText(req.body?.level, 60);
    if (name.length < 2) throw new HttpError(400, 'Enter your full name.');
    if (!isEmail(email)) throw new HttpError(400, 'Enter a valid email address.');
    if (password.length < 6) throw new HttpError(400, 'Your password must have at least 6 characters.');
    if (password.length > 200) throw new HttpError(400, 'Your password is too long.');
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) throw new HttpError(409, 'An account with this email already exists. Log in instead.');
    const created = nowIso();
    const info = db
      .prepare('INSERT INTO users (name, email, password_hash, university, programme, level, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(name, email, hashPassword(password), university, programme, level, created);
    const userId = Number(info.lastInsertRowid);
    db.prepare('INSERT INTO semesters (user_id, name, start_date, end_date, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
      userId,
      'My First Semester',
      '',
      '',
      created
    );
    createSession(res, userId, req);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    res.status(201).json({ user: publicUser(user), ai: providerInfo(userId) });
  })
);

router.post(
  '/login',
  wrap(async (req, res) => {
    const email = cleanText(req.body?.email, 160).toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) throw new HttpError(400, 'Enter your email and password.');
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || !verifyPassword(password, user.password_hash)) throw new HttpError(401, 'Email or password is not correct.');
    createSession(res, user.id, req);
    res.json({ user: publicUser(user), ai: providerInfo(user.id) });
  })
);

router.post('/logout', (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  const user = req.user || require('../auth').getUserFromRequest(req);
  if (!user) return res.status(401).json({ error: 'Please log in to continue.' });
  res.json({ user: publicUser(user), ai: providerInfo(user.id) });
});

router.patch(
  '/profile',
  requireAuth,
  wrap(async (req, res) => {
    const u = req.user;
    const name = req.body.name !== undefined ? cleanText(req.body.name, 80) : u.name;
    if (name.length < 2) throw new HttpError(400, 'Enter your full name.');
    const university = req.body.university !== undefined ? cleanText(req.body.university, 120) : u.university;
    const programme = req.body.programme !== undefined ? cleanText(req.body.programme, 120) : u.programme;
    const level = req.body.level !== undefined ? cleanText(req.body.level, 60) : u.level;
    let hash = u.password_hash;
    if (req.body.new_password) {
      const next = String(req.body.new_password);
      if (next.length < 6) throw new HttpError(400, 'Your new password must have at least 6 characters.');
      if (!verifyPassword(String(req.body.current_password || ''), u.password_hash)) throw new HttpError(400, 'Your current password is not correct.');
      hash = hashPassword(next);
    }
    db.prepare('UPDATE users SET name = ?, university = ?, programme = ?, level = ?, password_hash = ? WHERE id = ?').run(name, university, programme, level, hash, u.id);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
    res.json({ user: publicUser(updated) });
  })
);

module.exports = router;
