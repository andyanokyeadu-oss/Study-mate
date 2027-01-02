const express = require('express');
const { db, tx } = require('../db');
const { wrap, nowIso, toId, HttpError } = require('../util');
const { requireAuth } = require('../auth');
const { gradeAnswer } = require('../grade');
const { normalizeDifficulty } = require('../exam');

const router = express.Router();
router.use(requireAuth);

// Small grace window so a keystroke made just before the deadline is saved.
const GRACE_MS = 1500;

function parseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function loadAttempt(uid, id) {
  return db.prepare('SELECT * FROM attempts WHERE id = ? AND user_id = ?').get(id, uid);
}
function loadQA(attemptId, qaId) {
  return db.prepare('SELECT * FROM attempt_answers WHERE id = ? AND attempt_id = ?').get(qaId, attemptId);
}
function quizOf(attempt) {
  return db.prepare('SELECT * FROM quizzes WHERE id = ?').get(attempt.quiz_id);
}

async function finalizeAttempt(attemptId) {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id = ?').get(attemptId);
  if (!attempt || attempt.status !== 'active') return attempt;
  const rows = db.prepare('SELECT * FROM attempt_answers WHERE attempt_id = ? ORDER BY idx ASC').all(attemptId);
  const now = Date.now();
  const endMs = attempt.expires_ms ? Math.min(now, attempt.expires_ms) : now;
  let score = 0;
  let maxScore = 0;
  const weakItems = [];
  for (const qa of rows) {
    maxScore += Number(qa.points) || 0;
    const responded = qa.response !== null && qa.response !== undefined && String(qa.response).trim() !== '';
    let result;
    if (!responded) {
      result = { is_correct: 0, awarded: 0, feedback: qa.deadline_ms && endMs > qa.deadline_ms ? 'Time ran out for this question. It was not answered.' : 'Not answered.' };
    } else if (qa.deadline_ms && (qa.answered_ms === null || qa.answered_ms === undefined || qa.answered_ms > qa.deadline_ms + GRACE_MS)) {
      // The saved answer was made only after the question was already locked out.
      result = { is_correct: 0, awarded: 0, feedback: 'Time ran out for this question. The answer could not be accepted.' };
    } else {
      result = await gradeAnswer(
        {
          id: qa.id,
          type: qa.type,
          prompt: qa.prompt,
          options: qa.options,
          correct_answer: qa.correct_answer,
          answer_key: qa.answer_key,
          scheme: qa.scheme,
          points: qa.points,
          tolerance: qa.tolerance
        },
        qa.response,
        attempt.user_id
      );
    }
    score += Number(result.awarded) || 0;
    const fullyCorrect = !!result.is_correct && Number(result.awarded) >= Number(qa.points) - 1e-9;
    if (!fullyCorrect) weakItems.push({ qa, result });
    const endForQ = qa.deadline_ms && qa.deadline_ms < endMs ? qa.deadline_ms : endMs;
    const timeSpent = qa.served_ms ? Math.max(0, endForQ - qa.served_ms) : 0;
    db.prepare(
      `UPDATE attempt_answers SET is_correct = ?, awarded = ?, feedback = ?, time_spent_ms = ?,
        locked = CASE WHEN locked = 1 OR (deadline_ms IS NOT NULL AND ? > deadline_ms) THEN 1 ELSE 0 END WHERE id = ?`
    ).run(result.is_correct ? 1 : 0, Number(result.awarded) || 0, result.feedback || '', Math.round(timeSpent), endMs, qa.id);
  }
  // Save weak questions to the spaced review queue.
  try {
    const quiz = quizOf(db.prepare('SELECT * FROM attempts WHERE id = ?').get(attemptId));
    const materialId = quiz ? quiz.material_id : null;
    const now = new Date().toISOString();
    const nextReview = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const ins = db.prepare(
      'INSERT INTO review_items (user_id, attempt_id, quiz_id, material_id, type, prompt, correct_answer, explanation, concept, interval_days, next_review_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    // One review item per user and prompt. A wrong answer in a later attempt
    // refreshes the existing item instead of adding a duplicate.
    const keyOf = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const existing = db.prepare('SELECT id, prompt FROM review_items WHERE user_id = ?').all(attempt.user_id);
    const byPrompt = new Map();
    for (const row of existing) {
      const key = keyOf(row.prompt);
      if (key && !byPrompt.has(key)) byPrompt.set(key, row.id);
    }
    const upd = db.prepare(
      'UPDATE review_items SET attempt_id = ?, quiz_id = ?, material_id = ?, type = ?, correct_answer = ?, explanation = ?, concept = ?, interval_days = 1, next_review_at = ?, last_reviewed_at = NULL WHERE id = ?'
    );
    for (const { qa } of weakItems) {
      const key = keyOf(qa.prompt);
      if (!key) continue;
      const existingId = byPrompt.get(key);
      if (existingId) {
        upd.run(attemptId, attempt.quiz_id, materialId, qa.type, qa.correct_answer || '', qa.explanation || '', qa.concept || '', nextReview, existingId);
        continue;
      }
      const info = ins.run(attempt.user_id, attemptId, attempt.quiz_id, materialId, qa.type, qa.prompt, qa.correct_answer || '', qa.explanation || '', qa.concept || '', 1, nextReview, now);
      byPrompt.set(key, Number(info.lastInsertRowid));
    }
  } catch (err) {
    console.error('[review] save failed:', err.message);
  }

  db.prepare("UPDATE attempts SET status = 'completed', submitted_at = ?, submitted_ms = ?, score = ?, max_score = ?, duration_seconds = ? WHERE id = ?").run(
    nowIso(),
    now,
    Math.round(score * 100) / 100,
    maxScore,
    Math.max(0, Math.round((endMs - attempt.started_ms) / 1000)),
    attempt.id
  );
  return db.prepare('SELECT * FROM attempts WHERE id = ?').get(attempt.id);
}

function buildResult(attempt) {
  const quiz = quizOf(attempt);
  const material = quiz.material_id ? db.prepare('SELECT title FROM materials WHERE id = ?').get(quiz.material_id) : null;
  const rows = db.prepare('SELECT * FROM attempt_answers WHERE attempt_id = ? ORDER BY idx ASC').all(attempt.id);
  return {
    id: attempt.id,
    quiz: {
      id: quiz.id,
      title: quiz.title,
      difficulty: normalizeDifficulty(quiz.difficulty),
      mode: quiz.mode === 'practical' ? 'practical' : 'standard',
      timer_mode: quiz.timer_mode,
      per_question_seconds: quiz.per_question_seconds,
      total_seconds: quiz.total_seconds,
      engine: quiz.engine,
      material_title: material ? material.title : null
    },
    started_at: attempt.started_at,
    submitted_at: attempt.submitted_at,
    duration_seconds: attempt.duration_seconds,
    score: attempt.score,
    max_score: attempt.max_score,
    percentage: attempt.max_score > 0 ? Math.round((attempt.score / attempt.max_score) * 100) : 0,
    questions: rows.map((r) => ({
      id: r.id,
      idx: r.idx,
      type: r.type,
      prompt: r.prompt,
      options: parseJson(r.options),
      response: r.response,
      correct_answer: r.correct_answer,
      answer_key: r.answer_key || '',
      scheme: parseJson(r.scheme) || null,
      explanation: r.explanation,
      concept: r.concept || '',
      feedback: r.feedback || '',
      is_correct: r.is_correct === null || r.is_correct === undefined ? null : !!r.is_correct,
      awarded: Number(r.awarded || 0),
      points: Number(r.points),
      locked: !!r.locked,
      time_spent_ms: r.time_spent_ms
    }))
  };
}

// Start (or resume) an attempt for a quiz.
router.post(
  '/quizzes/:id/start',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ? AND user_id = ?').get(toId(req.params.id), uid);
    if (!quiz) throw new HttpError(404, 'Quiz not found.');
    const now = Date.now();
    const active = db.prepare("SELECT * FROM attempts WHERE quiz_id = ? AND user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1").get(quiz.id, uid);
    if (active) {
      if (active.expires_ms && now >= active.expires_ms) {
        await finalizeAttempt(active.id);
        return res.json({ attempt_id: active.id, expired: true });
      }
      return res.json({ attempt_id: active.id, resumed: true });
    }
    const questions = db.prepare('SELECT * FROM questions WHERE quiz_id = ? ORDER BY idx ASC').all(quiz.id);
    if (!questions.length) throw new HttpError(400, 'This quiz has no questions.');
    const attemptId = tx(() => {
      const info = db
        .prepare('INSERT INTO attempts (quiz_id, user_id, started_at, started_ms, expires_ms, status) VALUES (?, ?, ?, ?, ?, ?)')
        .run(quiz.id, uid, nowIso(), now, quiz.timer_mode === 'total' ? now + Number(quiz.total_seconds) * 1000 : null, 'active');
      const id = Number(info.lastInsertRowid);
      const ins = db.prepare(
        'INSERT INTO attempt_answers (attempt_id, question_id, idx, type, prompt, options, correct_answer, answer_key, explanation, points, tolerance, scheme, concept) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      let max = 0;
      for (const q of questions) {
        let key = q.answer_key || '';
        if (!key && q.options) {
          try {
            const opts = JSON.parse(q.options);
            const i = Array.isArray(opts) ? opts.findIndex((o) => String(o).trim().toLowerCase() === String(q.answer).trim().toLowerCase()) : -1;
            if (i >= 0) key = String.fromCharCode(65 + i);
          } catch {
            /* keep empty key */
          }
        }
        ins.run(id, q.id, q.idx, q.type, q.prompt, q.options, q.answer, key, q.explanation, Number(q.points) || 1, Number(q.tolerance) || 0, q.scheme || '', q.concept || '');
        max += Number(q.points) || 0;
      }
      db.prepare('UPDATE attempts SET max_score = ? WHERE id = ?').run(max, id);
      return id;
    });
    res.status(201).json({ attempt_id: attemptId });
  })
);

// Current state of an active attempt (questions without the answers).
router.get(
  '/attempts/:id',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const attempt = loadAttempt(uid, toId(req.params.id));
    if (!attempt) throw new HttpError(404, 'Quiz attempt not found.');
    if (attempt.status !== 'active') return res.json({ status: 'completed' });
    const now = Date.now();
    if (attempt.expires_ms && now >= attempt.expires_ms) {
      await finalizeAttempt(attempt.id);
      return res.json({ status: 'completed', expired: true });
    }
    const quiz = quizOf(attempt);
    const material = quiz.material_id ? db.prepare('SELECT title FROM materials WHERE id = ?').get(quiz.material_id) : null;
    const rows = db.prepare('SELECT * FROM attempt_answers WHERE attempt_id = ? ORDER BY idx ASC').all(attempt.id);
    res.json({
      status: 'active',
      id: attempt.id,
      quiz: {
        id: quiz.id,
        title: quiz.title,
        mode: quiz.mode === 'practical' ? 'practical' : 'standard',
        timer_mode: quiz.timer_mode,
        per_question_seconds: quiz.per_question_seconds,
        total_seconds: quiz.total_seconds,
        material_title: material ? material.title : null
      },
      started_ms: attempt.started_ms,
      expires_ms: attempt.expires_ms,
      server_now: now,
      questions: rows.map((r) => ({
        id: r.id,
        idx: r.idx,
        type: r.type,
        prompt: r.prompt,
        options: parseJson(r.options),
        points: Number(r.points),
        response: r.response,
        served: r.served_ms !== null && r.served_ms !== undefined,
        deadline_ms: r.deadline_ms || null,
        locked: !!r.locked || !!(r.deadline_ms && now > r.deadline_ms + GRACE_MS)
      }))
    });
  })
);

// Mark a question as served. Starts the per-question countdown on first serve.
router.post(
  '/attempts/:id/serve',
  wrap(async (req, res) => {
    const attempt = loadAttempt(req.user.id, toId(req.params.id));
    if (!attempt) throw new HttpError(404, 'Quiz attempt not found.');
    if (attempt.status !== 'active') throw new HttpError(409, 'This quiz is already submitted.', { code: 'SUBMITTED' });
    const now = Date.now();
    if (attempt.expires_ms && now >= attempt.expires_ms) {
      await finalizeAttempt(attempt.id);
      throw new HttpError(409, 'Time is up. Your quiz was submitted automatically.', { code: 'EXPIRED' });
    }
    const qa = loadQA(attempt.id, toId(req.body?.question_id));
    if (!qa) throw new HttpError(404, 'Question not found.');
    const quiz = quizOf(attempt);

    if (quiz.timer_mode === 'per_question') {
      if (qa.locked) throw new HttpError(409, 'Time for this question is over. It is now locked.', { code: 'LOCKED' });
      let deadline = qa.deadline_ms;
      if (qa.served_ms === null || qa.served_ms === undefined) {
        deadline = Date.now() + Number(quiz.per_question_seconds) * 1000;
        db.prepare('UPDATE attempt_answers SET served_ms = ?, deadline_ms = ? WHERE id = ?').run(Date.now(), deadline, qa.id);
      }
      if (deadline && now > deadline + GRACE_MS) {
        db.prepare('UPDATE attempt_answers SET locked = 1 WHERE id = ?').run(qa.id);
        throw new HttpError(409, 'Time for this question is over. It is now locked.', { code: 'LOCKED' });
      }
      return res.json({ deadline_ms: deadline, seconds_left: Math.max(0, Math.ceil((deadline - Date.now()) / 1000)), locked: false });
    }
    if (qa.served_ms === null || qa.served_ms === undefined) {
      db.prepare('UPDATE attempt_answers SET served_ms = ? WHERE id = ?').run(now, qa.id);
    }
    res.json({ deadline_ms: null, seconds_left: null, locked: false });
  })
);

// Save the answer to a question.
router.post(
  '/attempts/:id/answer',
  wrap(async (req, res) => {
    const attempt = loadAttempt(req.user.id, toId(req.params.id));
    if (!attempt) throw new HttpError(404, 'Quiz attempt not found.');
    if (attempt.status !== 'active') throw new HttpError(409, 'This quiz is already submitted.', { code: 'SUBMITTED' });
    const now = Date.now();
    if (attempt.expires_ms && now > attempt.expires_ms + GRACE_MS) {
      await finalizeAttempt(attempt.id);
      throw new HttpError(409, 'Time is up. Your quiz was submitted automatically.', { code: 'EXPIRED' });
    }
    const qa = loadQA(attempt.id, toId(req.body?.question_id));
    if (!qa) throw new HttpError(404, 'Question not found.');
    if (qa.locked) throw new HttpError(409, 'Time for this question is over. It is now locked.', { code: 'LOCKED' });
    if (qa.deadline_ms && now > qa.deadline_ms + GRACE_MS) {
      db.prepare('UPDATE attempt_answers SET locked = 1 WHERE id = ?').run(qa.id);
      throw new HttpError(409, 'Time for this question is over. It is now locked.', { code: 'LOCKED' });
    }
    const quiz = quizOf(attempt);
    let servedMs = qa.served_ms;
    if (servedMs === null || servedMs === undefined) {
      servedMs = now;
      const deadline = quiz.timer_mode === 'per_question' ? now + Number(quiz.per_question_seconds) * 1000 : null;
      db.prepare('UPDATE attempt_answers SET served_ms = ?, deadline_ms = ? WHERE id = ?').run(now, deadline, qa.id);
    }
    const response = String(req.body?.response ?? '').slice(0, 20000);
    const final = req.body?.final === true;
    db.prepare('UPDATE attempt_answers SET response = ?, answered_ms = ?, time_spent_ms = ?, locked = CASE WHEN ? = 1 THEN 1 ELSE locked END WHERE id = ?').run(
      response,
      now,
      Math.max(0, now - servedMs),
      final ? 1 : 0,
      qa.id
    );
    res.json({ ok: true, locked: final });
  })
);

// Submit: automatic marking happens here.
router.post(
  '/attempts/:id/finish',
  wrap(async (req, res) => {
    const attempt = loadAttempt(req.user.id, toId(req.params.id));
    if (!attempt) throw new HttpError(404, 'Quiz attempt not found.');
    const done = attempt.status === 'active' ? await finalizeAttempt(attempt.id) : attempt;
    res.json({ attempt_id: done.id, score: done.score, max_score: done.max_score });
  })
);

router.get(
  '/attempts/:id/result',
  wrap(async (req, res) => {
    const attempt = loadAttempt(req.user.id, toId(req.params.id));
    if (!attempt) throw new HttpError(404, 'Quiz attempt not found.');
    const done = attempt.status === 'active' ? await finalizeAttempt(attempt.id) : attempt;
    res.json({ result: buildResult(done) });
  })
);

module.exports = router;
