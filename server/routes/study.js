const express = require('express');
const { db, tx } = require('../db');
const { wrap, nowIso, cleanText, toId, HttpError, parseTimeSettings } = require('../util');
const { requireAuth } = require('../auth');
const { studyAnswer, generateQuiz, providerInfo } = require('../ai');
const { TYPES, normalizeDifficulty } = require('../exam');
const { pickRelevantContext, materialOutline } = require('../material');
const { getKnowledge } = require('../knowledge');

const router = express.Router();
router.use(requireAuth);

function optionsLetter(optionsJson, answer) {
  try {
    const options = JSON.parse(optionsJson || '[]');
    if (!Array.isArray(options)) return '';
    const idx = options.findIndex((o) => String(o).trim().toLowerCase() === String(answer).trim().toLowerCase());
    return idx >= 0 ? String.fromCharCode(65 + idx) : '';
  } catch {
    return '';
  }
}

function parseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function historyWhere(materialId, courseId) {
  if (materialId) return { sql: 'material_id = ?', params: [materialId] };
  if (courseId) return { sql: 'course_id = ? AND material_id IS NULL', params: [courseId] };
  return { sql: 'course_id IS NULL AND material_id IS NULL', params: [] };
}

// ---------- Study Hub ----------

router.post(
  '/study',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const mode = ['explain', 'summarize', 'steps', 'practice', 'ask'].includes(req.body?.mode) ? req.body.mode : 'ask';
    let message = cleanText(req.body?.message, 4000);
    const materialId = toId(req.body?.materialId);
    const courseId = toId(req.body?.courseId);

    if (mode === 'summarize' && !message) message = 'Summarise this material for my exam preparation.';
    if (mode === 'practice' && !message) message = 'Give me practice questions on the main ideas in this material.';
    if (!message) throw new HttpError(400, 'Type a question first.');

    let material = null;
    let context = '';
    let contextTitle = '';
    if (materialId) {
      material = db.prepare('SELECT * FROM materials WHERE id = ? AND user_id = ?').get(materialId, uid);
      if (!material) throw new HttpError(404, 'Material not found.');
      // Long documents: pick the passages that match the question, not only the first pages.
      const outline = material.text.length > 4000 ? materialOutline(material.text).slice(0, 1200) : '';
      const body = pickRelevantContext(material.text, message, 15000);
      context = `${outline ? `MATERIAL OUTLINE:\n${outline}\n\n` : ''}${body}`;
      contextTitle = material.title;
    } else if (courseId) {
      const course = db.prepare('SELECT * FROM courses WHERE id = ? AND user_id = ?').get(courseId, uid);
      if (!course) throw new HttpError(404, 'Course not found.');
      contextTitle = `${course.code} - ${course.title}`;
      const mats = db
        .prepare('SELECT title, text FROM materials WHERE user_id = ? AND course_id = ? AND char_count > 40 ORDER BY created_at DESC LIMIT 5')
        .all(uid, courseId);
      if (mats.length) {
        const per = Math.floor(15000 / mats.length);
        context = mats.map((m) => `[${m.title}]\n${pickRelevantContext(m.text, message, per)}`).join('\n\n').slice(0, 15500);
      }
    }
    if (mode === 'summarize' && !context) {
      throw new HttpError(400, 'Choose a material or a course with uploaded files before you ask for a summary.');
    }

    const key = historyWhere(material ? material.id : null, material ? null : courseId);
    const history = db
      .prepare(`SELECT role, content FROM study_messages WHERE user_id = ? AND ${key.sql} ORDER BY id DESC LIMIT 6`)
      .all(uid, ...key.params)
      .reverse();

    const created = nowIso();
    db.prepare('INSERT INTO study_messages (user_id, material_id, course_id, role, content, mode, engine, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      uid,
      material ? material.id : null,
      material ? null : courseId,
      'user',
      message,
      mode,
      '',
      created
    );

    const result = await studyAnswer({
      mode,
      message,
      materialTitle: contextTitle,
      context,
      history: history.map((h) => ({ role: h.role, content: h.content })),
      userId: uid
    });

    db.prepare('INSERT INTO study_messages (user_id, material_id, course_id, role, content, mode, engine, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      uid,
      material ? material.id : null,
      material ? null : courseId,
      'assistant',
      result.answer,
      mode,
      result.engine,
      nowIso()
    );

    res.json({ answer: result.answer, engine: result.engine, ai: providerInfo(uid) });
  })
);

router.get(
  '/study/history',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const key = historyWhere(toId(req.query.materialId), toId(req.query.courseId));
    const rows = db
      .prepare(`SELECT id, role, content, mode, engine, created_at FROM study_messages WHERE user_id = ? AND ${key.sql} ORDER BY id DESC LIMIT 40`)
      .all(uid, ...key.params)
      .reverse();
    res.json({ messages: rows });
  })
);

router.delete(
  '/study/history',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const key = historyWhere(toId(req.query.materialId), toId(req.query.courseId));
    db.prepare(`DELETE FROM study_messages WHERE user_id = ? AND ${key.sql}`).run(uid, ...key.params);
    res.json({ ok: true });
  })
);

// ---------- Quizzes ----------

function quizRowSummary(q) {
  return {
    id: q.id,
    title: q.title,
    course_id: q.course_id,
    course_code: q.course_code || null,
    course_color: q.course_color || null,
    course_title: q.course_title || null,
    material_id: q.material_id,
    material_title: q.material_title || null,
    difficulty: normalizeDifficulty(q.difficulty),
    mode: q.mode === 'practical' ? 'practical' : 'standard',
    timer_mode: q.timer_mode,
    per_question_seconds: q.per_question_seconds,
    total_seconds: q.total_seconds,
    engine: q.engine,
    created_at: q.created_at,
    question_count: q.question_count ?? 0,
    attempt_count: q.attempt_count ?? 0,
    best_pct: q.best_pct === null || q.best_pct === undefined ? null : Math.round(q.best_pct),
    last_pct: q.last_pct === null || q.last_pct === undefined ? null : Math.round(q.last_pct),
    last_attempt_at: q.last_attempt_at || null
  };
}

const QUIZ_SELECT = `SELECT q.*, m.title AS material_title, c.code AS course_code, c.color AS course_color, c.title AS course_title,
  (SELECT COUNT(*) FROM questions qq WHERE qq.quiz_id = q.id) AS question_count,
  (SELECT COUNT(*) FROM attempts a WHERE a.quiz_id = q.id AND a.user_id = q.user_id AND a.status = 'completed') AS attempt_count,
  (SELECT MAX(a.score * 100.0 / NULLIF(a.max_score, 0)) FROM attempts a WHERE a.quiz_id = q.id AND a.user_id = q.user_id AND a.status = 'completed') AS best_pct,
  (SELECT a.score * 100.0 / NULLIF(a.max_score, 0) FROM attempts a WHERE a.quiz_id = q.id AND a.user_id = q.user_id AND a.status = 'completed' ORDER BY a.submitted_ms DESC LIMIT 1) AS last_pct,
  (SELECT a.submitted_at FROM attempts a WHERE a.quiz_id = q.id AND a.user_id = q.user_id AND a.status = 'completed' ORDER BY a.submitted_ms DESC LIMIT 1) AS last_attempt_at
  FROM quizzes q LEFT JOIN materials m ON m.id = q.material_id LEFT JOIN courses c ON c.id = q.course_id`;

router.get(
  '/quizzes',
  wrap(async (req, res) => {
    const rows = db.prepare(`${QUIZ_SELECT} WHERE q.user_id = ? ORDER BY q.created_at DESC, q.id DESC`).all(req.user.id);
    res.json({ quizzes: rows.map(quizRowSummary) });
  })
);

router.post(
  '/quizzes/generate',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const material = db.prepare('SELECT * FROM materials WHERE id = ? AND user_id = ?').get(toId(req.body?.materialId), uid);
    if (!material) throw new HttpError(404, 'Choose a material from your library first.');
    if (!material.char_count || material.char_count < 200) {
      throw new HttpError(400, 'This material has too little readable text to make a quiz. Upload a text-based PDF, DOCX or PPTX file, or upload a TXT file with your notes.');
    }
    const counts = {};
    for (const t of TYPES) counts[t] = Math.max(0, Math.min(150, Math.round(Number(req.body?.counts?.[t]) || 0)));
    const total = TYPES.reduce((n, t) => n + counts[t], 0);
    if (total < 1) throw new HttpError(400, 'Choose at least one question to generate.');
    if (total > 150) throw new HttpError(400, 'A quiz can have at most 150 questions.');
    const difficulty = normalizeDifficulty(req.body?.difficulty);
    const mode = req.body?.mode === 'practical' ? 'practical' : 'standard';
    const timer = parseTimeSettings(req.body || {});
    const title = cleanText(req.body?.title, 140) || `${material.title} — ${mode === 'practical' ? 'Practical quiz' : 'Quiz'}`;

    // Avoid asking the same questions, concepts or reworded versions again from
    // earlier quizzes on this material.
    const avoid = db
      .prepare(
        'SELECT q.prompt, q.concept FROM questions q JOIN quizzes z ON z.id = q.quiz_id WHERE z.user_id = ? AND z.material_id = ? ORDER BY z.id DESC, q.id ASC LIMIT 400'
      )
      .all(uid, material.id)
      .map((r) => ({ prompt: r.prompt, concept: r.concept || '' }));

    // Structured knowledge base for the material: cached by content fingerprint.
    const kb = getKnowledge(material.id, material.text, uid);
    const generated = await generateQuiz({ text: material.text, title, counts, difficulty, userId: uid, mode, avoid, materialInfo: { ...kb, knowledge: kb } });
    if (!generated.questions.length) throw new HttpError(422, 'No questions could be created from this material. Try a longer document.');

    const quizId = tx(() => {
      const info = db
        .prepare(
          'INSERT INTO quizzes (user_id, course_id, material_id, title, difficulty, mode, timer_mode, per_question_seconds, total_seconds, engine, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(uid, material.course_id || null, material.id, title, difficulty, mode, timer.timer_mode, timer.per_question_seconds, timer.total_seconds, generated.engine, nowIso());
      const id = Number(info.lastInsertRowid);
      const ins = db.prepare(
        'INSERT INTO questions (quiz_id, idx, type, prompt, options, answer, answer_key, explanation, points, tolerance, scheme, concept, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      generated.questions.forEach((q, i) => {
        const optionsJson = q.options ? JSON.stringify(q.options) : null;
        const key = q.answer_key || (optionsJson ? optionsLetter(optionsJson, q.answer) : '');
        const scheme = Array.isArray(q.scheme) && q.scheme.length ? JSON.stringify(q.scheme) : '';
        ins.run(
          id,
          i,
          q.type,
          q.prompt,
          optionsJson,
          String(q.answer),
          key,
          q.explanation || '',
          Number(q.points) || 1,
          Number(q.tolerance) || 0,
          scheme,
          String(q.concept || '').slice(0, 120),
          String(q.source || '').slice(0, 600)
        );
      });
      return id;
    });
    const row = db.prepare(`${QUIZ_SELECT} WHERE q.id = ?`).get(quizId);
    res.status(201).json({ quiz: quizRowSummary(row), warning: generated.aiNote || null });
  })
);

router.get(
  '/quizzes/:id',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const quiz = db.prepare(`${QUIZ_SELECT} WHERE q.id = ? AND q.user_id = ?`).get(toId(req.params.id), uid);
    if (!quiz) throw new HttpError(404, 'Quiz not found.');
    const questions = db
      .prepare('SELECT id, idx, type, prompt, options, points FROM questions WHERE quiz_id = ? ORDER BY idx ASC')
      .all(quiz.id)
      .map((q) => ({ id: q.id, idx: q.idx, type: q.type, prompt: q.prompt, options: parseJson(q.options), points: Number(q.points) }));
    const attempts = db
      .prepare("SELECT id, score, max_score, duration_seconds, submitted_at FROM attempts WHERE quiz_id = ? AND user_id = ? AND status = 'completed' ORDER BY submitted_ms DESC LIMIT 20")
      .all(quiz.id, uid)
      .map((a) => ({ ...a, percentage: a.max_score > 0 ? Math.round((a.score / a.max_score) * 100) : 0 }));
    const active = db.prepare("SELECT id FROM attempts WHERE quiz_id = ? AND user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1").get(quiz.id, uid);
    res.json({ quiz: quizRowSummary(quiz), questions, attempts, active_attempt_id: active ? active.id : null });
  })
);

router.patch(
  '/quizzes/:id',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ? AND user_id = ?').get(toId(req.params.id), uid);
    if (!quiz) throw new HttpError(404, 'Quiz not found.');
    const title = req.body.title !== undefined ? cleanText(req.body.title, 140) : quiz.title;
    if (title.length < 2) throw new HttpError(400, 'Give the quiz a title.');
    const merged = {
      timer_mode: req.body.timer_mode !== undefined ? req.body.timer_mode : quiz.timer_mode,
      per_question_seconds: req.body.per_question_seconds !== undefined ? req.body.per_question_seconds : quiz.per_question_seconds,
      total_seconds: req.body.total_seconds !== undefined ? req.body.total_seconds : quiz.total_seconds
    };
    const timer = parseTimeSettings(merged);
    db.prepare('UPDATE quizzes SET title = ?, timer_mode = ?, per_question_seconds = ?, total_seconds = ? WHERE id = ?').run(
      title,
      timer.timer_mode,
      timer.per_question_seconds,
      timer.total_seconds,
      quiz.id
    );
    const row = db.prepare(`${QUIZ_SELECT} WHERE q.id = ?`).get(quiz.id);
    res.json({ quiz: quizRowSummary(row) });
  })
);

router.delete(
  '/quizzes/:id',
  wrap(async (req, res) => {
    const quiz = db.prepare('SELECT id FROM quizzes WHERE id = ? AND user_id = ?').get(toId(req.params.id), req.user.id);
    if (!quiz) throw new HttpError(404, 'Quiz not found.');
    db.prepare('DELETE FROM quizzes WHERE id = ?').run(quiz.id);
    res.json({ ok: true });
  })
);

module.exports = router;
