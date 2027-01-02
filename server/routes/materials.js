const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const multer = require('multer');
const { db, UPLOAD_DIR } = require('../db');
const { wrap, nowIso, cleanText, toId, HttpError } = require('../util');
const { requireAuth } = require('../auth');
const { extractDocument, kindFromName } = require('../extract');

const router = express.Router();
router.use(requireAuth);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024, files: 1 } });
const STORAGE_LIMIT = 250 * 1024 * 1024; // 250 MB per student
const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8',
  '.rtf': 'text/plain; charset=utf-8'
};

function fixName(name) {
  let n = String(name || 'file');
  if (/[^\x00-\x7F]/.test(n)) {
    const fixed = Buffer.from(n, 'latin1').toString('utf8');
    if (!fixed.includes('\uFFFD')) n = fixed;
  }
  return n.replace(/[\\/]/g, '_').slice(0, 180) || 'file';
}

function serialize(row) {
  return {
    id: row.id,
    course_id: row.course_id,
    title: row.title,
    original_name: row.original_name,
    kind: row.kind,
    mime: row.mime,
    size: row.size,
    char_count: row.char_count,
    has_text: row.char_count >= 40,
    created_at: row.created_at,
    course_code: row.course_code || null,
    course_color: row.course_color || null
  };
}

function ownsMaterial(userId, id) {
  return db.prepare('SELECT * FROM materials WHERE id = ? AND user_id = ?').get(id, userId);
}

router.get('/', (req, res) => {
  const uid = req.user.id;
  const q = cleanText(req.query.q, 80);
  const courseFilter = toId(req.query.course_id);
  let sql = `SELECT m.id, m.course_id, m.title, m.original_name, m.kind, m.mime, m.size, m.char_count, m.created_at, c.code AS course_code, c.color AS course_color
             FROM materials m LEFT JOIN courses c ON c.id = m.course_id WHERE m.user_id = ?`;
  const params = [uid];
  if (courseFilter) {
    sql += ' AND m.course_id = ?';
    params.push(courseFilter);
  }
  if (q) {
    sql += ' AND (m.title LIKE ? OR m.original_name LIKE ?)';
    params.push(`%${q}%`, `%${q}%`);
  }
  sql += ' ORDER BY m.created_at DESC, m.id DESC';
  const materials = db.prepare(sql).all(...params).map(serialize);
  const used = db.prepare('SELECT COALESCE(SUM(size), 0) AS total FROM materials WHERE user_id = ?').get(uid).total;
  res.json({ materials, storage: { used, limit: STORAGE_LIMIT } });
});

router.post(
  '/',
  (req, res, next) => upload.single('file')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, 'This file is larger than 30 MB. Please upload a smaller file.'));
      return next(new HttpError(400, 'The upload failed. Please try again.'));
    }
    next();
  }),
  wrap(async (req, res) => {
    const uid = req.user.id;
    if (!req.file) throw new HttpError(400, 'Choose a file to upload.');
    const file = req.file;
    const originalName = fixName(file.originalname);
    const used = db.prepare('SELECT COALESCE(SUM(size), 0) AS total FROM materials WHERE user_id = ?').get(uid).total;
    if (used + file.size > STORAGE_LIMIT) {
      throw new HttpError(413, 'Your private storage is full (250 MB). Delete old files before you upload more.');
    }
    let courseId = toId(req.body?.course_id);
    if (courseId) {
      const owns = db.prepare('SELECT id FROM courses WHERE id = ? AND user_id = ?').get(courseId, uid);
      if (!owns) throw new HttpError(400, 'That course was not found.');
    } else {
      courseId = null;
    }
    const ext = path.extname(originalName).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10) || '.bin';
    const kind = kindFromName(originalName);
    const stored = `${uid}/${crypto.randomUUID()}${ext}`;
    const abs = path.join(UPLOAD_DIR, stored);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const extracted = await extractDocument(file.buffer, originalName, file.mimetype);
    const text = extracted.text;
    fs.writeFileSync(abs, file.buffer);
    const title = cleanText(req.body?.title, 140) || originalName.replace(/\.[^.]+$/, '').slice(0, 140) || 'Untitled material';
    const mime = MIME_BY_EXT[ext] || file.mimetype || 'application/octet-stream';
    const info = db
      .prepare(
        'INSERT INTO materials (user_id, course_id, title, original_name, stored_name, mime, size, kind, text, char_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(uid, courseId, title, originalName, stored, mime, file.size, kind, text, text.length, nowIso());
    const row = db.prepare('SELECT m.*, c.code AS course_code, c.color AS course_color FROM materials m LEFT JOIN courses c ON c.id = m.course_id WHERE m.id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({
      material: serialize(row),
      warning:
        text.length < 40
          ? extracted.kind === 'slides'
            ? 'The file is saved, but we could not read enough text from it, even after OCR. Try a clearer PowerPoint file or type your notes in a TXT file.'
            : 'The file is saved, but we could not read enough text from it, even after OCR. AI tools need readable text. Use a text-based PDF or type your notes in a TXT file.'
          : null
    });
  })
);

router.get(
  '/:id',
  wrap(async (req, res) => {
    const row = db
      .prepare('SELECT m.*, c.code AS course_code, c.color AS course_color FROM materials m LEFT JOIN courses c ON c.id = m.course_id WHERE m.id = ? AND m.user_id = ?')
      .get(toId(req.params.id), req.user.id);
    if (!row) throw new HttpError(404, 'Material not found.');
    res.json({ material: { ...serialize(row), text: row.text.slice(0, 40000) } });
  })
);

router.get(
  '/:id/file',
  wrap(async (req, res) => {
    const row = ownsMaterial(req.user.id, toId(req.params.id));
    if (!row) throw new HttpError(404, 'Material not found.');
    const abs = path.join(UPLOAD_DIR, row.stored_name);
    if (!fs.existsSync(abs)) throw new HttpError(404, 'The stored file is missing.');
    const inlineOk = row.kind === 'pdf' || row.kind === 'text';
    res.setHeader('Content-Type', row.kind === 'pdf' || row.kind === 'text' ? row.mime : row.mime || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `${inlineOk ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.original_name)}`);
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    res.sendFile(abs);
  })
);

router.patch(
  '/:id',
  wrap(async (req, res) => {
    const row = ownsMaterial(req.user.id, toId(req.params.id));
    if (!row) throw new HttpError(404, 'Material not found.');
    const title = req.body.title !== undefined ? cleanText(req.body.title, 140) : row.title;
    if (title.length < 1) throw new HttpError(400, 'The title cannot be empty.');
    let courseId = row.course_id;
    if (req.body.course_id !== undefined) {
      courseId = toId(req.body.course_id);
      if (courseId) {
        const owns = db.prepare('SELECT id FROM courses WHERE id = ? AND user_id = ?').get(courseId, req.user.id);
        if (!owns) throw new HttpError(400, 'That course was not found.');
      }
    }
    db.prepare('UPDATE materials SET title = ?, course_id = ? WHERE id = ?').run(title, courseId, row.id);
    res.json({ ok: true });
  })
);

router.delete(
  '/:id',
  wrap(async (req, res) => {
    const row = ownsMaterial(req.user.id, toId(req.params.id));
    if (!row) throw new HttpError(404, 'Material not found.');
    db.prepare('DELETE FROM materials WHERE id = ?').run(row.id);
    try {
      fs.unlinkSync(path.join(UPLOAD_DIR, row.stored_name));
    } catch {
      /* file already gone */
    }
    res.json({ ok: true });
  })
);

module.exports = router;
