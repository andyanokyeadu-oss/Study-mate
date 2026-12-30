const express = require('express');
const { db } = require('../db');
const { wrap, nowIso, cleanText, toId, HttpError } = require('../util');
const { requireAuth } = require('../auth');

const router = express.Router();
router.use(requireAuth);

const PALETTE = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#3b82f6'];

function ownsSemester(userId, id) {
  return db.prepare('SELECT * FROM semesters WHERE id = ? AND user_id = ?').get(id, userId);
}
function ownsCourse(userId, id) {
  return db.prepare('SELECT * FROM courses WHERE id = ? AND user_id = ?').get(id, userId);
}

function listSemesters(userId) {
  const semesters = db
    .prepare('SELECT * FROM semesters WHERE user_id = ? ORDER BY is_active DESC, id ASC')
    .all(userId)
    .map((s) => ({ ...s, is_active: !!s.is_active, courses: [] }));
  const courses = db
    .prepare(
      `SELECT c.*, 
        (SELECT COUNT(*) FROM materials m WHERE m.course_id = c.id) AS material_count,
        (SELECT COUNT(*) FROM quizzes q WHERE q.course_id = c.id) AS quiz_count
       FROM courses c WHERE c.user_id = ? ORDER BY c.code COLLATE NOCASE ASC`
    )
    .all(userId);
  const unassigned = [];
  const byId = new Map(semesters.map((s) => [s.id, s]));
  for (const c of courses) {
    const sem = c.semester_id ? byId.get(c.semester_id) : null;
    if (sem) sem.courses.push(c);
    else unassigned.push({ ...c, semester_id: null });
  }
  return { semesters, unassigned };
}

// ---------- Semesters ----------

router.get('/semesters', (req, res) => {
  res.json(listSemesters(req.user.id));
});

router.post(
  '/semesters',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const name = cleanText(req.body?.name, 80);
    const start_date = cleanText(req.body?.start_date, 20);
    const end_date = cleanText(req.body?.end_date, 20);
    if (name.length < 2) throw new HttpError(400, 'Give the semester a name, for example "Year 2 Semester 1".');
    const activeCount = db.prepare('SELECT COUNT(*) AS n FROM semesters WHERE user_id = ? AND is_active = 1').get(uid).n;
    const makeActive = activeCount === 0 || !!req.body?.is_active;
    if (makeActive) db.prepare('UPDATE semesters SET is_active = 0 WHERE user_id = ?').run(uid);
    const info = db
      .prepare('INSERT INTO semesters (user_id, name, start_date, end_date, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(uid, name, start_date, end_date, makeActive ? 1 : 0, nowIso());
    res.status(201).json({ id: Number(info.lastInsertRowid), ...listSemesters(uid) });
  })
);

router.patch(
  '/semesters/:id',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const sem = ownsSemester(uid, toId(req.params.id));
    if (!sem) throw new HttpError(404, 'Semester not found.');
    const name = req.body.name !== undefined ? cleanText(req.body.name, 80) : sem.name;
    if (name.length < 2) throw new HttpError(400, 'Semester name is too short.');
    const start_date = req.body.start_date !== undefined ? cleanText(req.body.start_date, 20) : sem.start_date;
    const end_date = req.body.end_date !== undefined ? cleanText(req.body.end_date, 20) : sem.end_date;
    db.prepare('UPDATE semesters SET name = ?, start_date = ?, end_date = ? WHERE id = ?').run(name, start_date, end_date, sem.id);
    if (req.body.is_active) {
      db.prepare('UPDATE semesters SET is_active = 0 WHERE user_id = ?').run(uid);
      db.prepare('UPDATE semesters SET is_active = 1 WHERE id = ?').run(sem.id);
    }
    res.json(listSemesters(uid));
  })
);

router.post(
  '/semesters/:id/activate',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const sem = ownsSemester(uid, toId(req.params.id));
    if (!sem) throw new HttpError(404, 'Semester not found.');
    db.prepare('UPDATE semesters SET is_active = 0 WHERE user_id = ?').run(uid);
    db.prepare('UPDATE semesters SET is_active = 1 WHERE id = ?').run(sem.id);
    res.json(listSemesters(uid));
  })
);

router.delete(
  '/semesters/:id',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const sem = ownsSemester(uid, toId(req.params.id));
    if (!sem) throw new HttpError(404, 'Semester not found.');
    db.prepare('DELETE FROM semesters WHERE id = ?').run(sem.id);
    if (sem.is_active) {
      const next = db.prepare('SELECT id FROM semesters WHERE user_id = ? ORDER BY id ASC LIMIT 1').get(uid);
      if (next) db.prepare('UPDATE semesters SET is_active = 1 WHERE id = ?').run(next.id);
    }
    res.json(listSemesters(uid));
  })
);

// ---------- Courses ----------

router.get('/courses', (req, res) => {
  const courses = db
    .prepare(
      `SELECT c.*, s.name AS semester_name,
        (SELECT COUNT(*) FROM materials m WHERE m.course_id = c.id) AS material_count,
        (SELECT COUNT(*) FROM quizzes q WHERE q.course_id = c.id) AS quiz_count
       FROM courses c LEFT JOIN semesters s ON s.id = c.semester_id
       WHERE c.user_id = ? ORDER BY c.code COLLATE NOCASE ASC`
    )
    .all(req.user.id);
  res.json({ courses });
});

router.post(
  '/courses',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const code = cleanText(req.body?.code, 20).toUpperCase();
    const title = cleanText(req.body?.title, 120);
    const lecturer = cleanText(req.body?.lecturer, 100);
    let semester_id = toId(req.body?.semester_id);
    if (code.length < 2) throw new HttpError(400, 'Enter the course code, for example "BIO 101".');
    if (title.length < 2) throw new HttpError(400, 'Enter the course title.');
    if (semester_id) {
      if (!ownsSemester(uid, semester_id)) throw new HttpError(400, 'Semester not found.');
    } else {
      const active = db.prepare('SELECT id FROM semesters WHERE user_id = ? AND is_active = 1').get(uid);
      semester_id = active ? active.id : null;
    }
    const dup = db.prepare('SELECT id FROM courses WHERE user_id = ? AND UPPER(code) = ? AND semester_id IS ?').get(uid, code, semester_id);
    if (dup) throw new HttpError(409, 'You already registered this course code in that semester.');
    const count = db.prepare('SELECT COUNT(*) AS n FROM courses WHERE user_id = ?').get(uid).n;
    const color = /^#[0-9a-fA-F]{6}$/.test(req.body?.color || '') ? req.body.color : PALETTE[count % PALETTE.length];
    const credits = Math.max(0, Math.min(60, Math.round(Number(req.body?.credits) || 0)));
    const info = db
      .prepare('INSERT INTO courses (user_id, semester_id, code, title, lecturer, color, credits, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(uid, semester_id, code, title, lecturer, color, credits, nowIso());
    res.status(201).json({ id: Number(info.lastInsertRowid), ...listSemesters(uid) });
  })
);

router.patch(
  '/courses/:id',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const c = ownsCourse(uid, toId(req.params.id));
    if (!c) throw new HttpError(404, 'Course not found.');
    const code = req.body.code !== undefined ? cleanText(req.body.code, 20).toUpperCase() : c.code;
    const title = req.body.title !== undefined ? cleanText(req.body.title, 120) : c.title;
    const lecturer = req.body.lecturer !== undefined ? cleanText(req.body.lecturer, 100) : c.lecturer;
    const color = /^#[0-9a-fA-F]{6}$/.test(req.body.color || '') ? req.body.color : c.color;
    const credits = req.body.credits !== undefined ? Math.max(0, Math.min(60, Math.round(Number(req.body.credits) || 0))) : c.credits;
    let semester_id = c.semester_id;
    if (req.body.semester_id !== undefined) {
      semester_id = toId(req.body.semester_id);
      if (semester_id && !ownsSemester(uid, semester_id)) throw new HttpError(400, 'Semester not found.');
    }
    if (code.length < 2 || title.length < 2) throw new HttpError(400, 'Course code and title are required.');
    db.prepare('UPDATE courses SET code = ?, title = ?, lecturer = ?, color = ?, credits = ?, semester_id = ? WHERE id = ?').run(code, title, lecturer, color, credits, semester_id, c.id);
    res.json(listSemesters(uid));
  })
);

router.delete(
  '/courses/:id',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const c = ownsCourse(uid, toId(req.params.id));
    if (!c) throw new HttpError(404, 'Course not found.');
    db.prepare('DELETE FROM courses WHERE id = ?').run(c.id);
    res.json(listSemesters(uid));
  })
);

module.exports = router;
