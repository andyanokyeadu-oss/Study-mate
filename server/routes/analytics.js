const express = require('express');
const { db } = require('../db');
const { wrap } = require('../util');
const { requireAuth } = require('../auth');

const router = express.Router();
router.use(requireAuth);

router.get(
  '/summary',
  wrap(async (req, res) => {
    const uid = req.user.id;

    const attempts = db
      .prepare(
        `SELECT a.*, q.title AS quiz_title, q.course_id, q.engine, c.code AS course_code, c.color AS course_color, c.title AS course_title
         FROM attempts a JOIN quizzes q ON q.id = a.quiz_id LEFT JOIN courses c ON c.id = q.course_id
         WHERE a.user_id = ? AND a.status = 'completed' ORDER BY a.submitted_ms ASC, a.id ASC`
      )
      .all(uid);

    const rows = attempts.map((a) => ({
      id: a.id,
      quiz_id: a.quiz_id,
      title: a.quiz_title,
      score: a.score,
      max_score: a.max_score,
      pct: a.max_score > 0 ? Math.round((a.score / a.max_score) * 100) : 0,
      submitted_ms: a.submitted_ms,
      submitted_at: a.submitted_at,
      duration_seconds: a.duration_seconds,
      course_id: a.course_id,
      course_code: a.course_code,
      course_color: a.course_color,
      course_title: a.course_title
    }));

    const pcts = rows.map((r) => r.pct);
    const avg = pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null;
    const best = pcts.length ? Math.max(...pcts) : null;
    const totalTime = rows.reduce((n, r) => n + (Number(r.duration_seconds) || 0), 0);

    const typeRows = db
      .prepare(
        `SELECT aa.type, COUNT(*) AS attempted,
                SUM(CASE WHEN aa.is_correct = 1 THEN 1 ELSE 0 END) AS correct,
                SUM(COALESCE(aa.awarded, 0)) AS awarded, SUM(aa.points) AS total_points
         FROM attempt_answers aa JOIN attempts a ON a.id = aa.attempt_id
         WHERE a.user_id = ? AND a.status = 'completed' GROUP BY aa.type`
      )
      .all(uid);
    const typeMeta = { mcq: 'Multiple choice', fill: 'Fill in the blank', numerical: 'Numerical', theory: 'Theory' };
    const byType = Object.keys(typeMeta).map((t) => {
      const r = typeRows.find((x) => x.type === t);
      const attempted = r ? r.attempted : 0;
      const awarded = r ? Number(r.awarded) : 0;
      const totalPoints = r ? Number(r.total_points) : 0;
      return {
        type: t,
        label: typeMeta[t],
        attempted,
        correct: r ? r.correct : 0,
        pct: totalPoints > 0 ? Math.round((awarded / totalPoints) * 100) : null
      };
    });

    const courseMap = new Map();
    for (const r of rows) {
      const key = r.course_id || 'general';
      if (!courseMap.has(key)) {
        courseMap.set(key, {
          id: r.course_id || null,
          code: r.course_code || 'General',
          title: r.course_title || 'Unassigned quizzes',
          color: r.course_color || '#94a3b8',
          attempts: 0,
          totalPct: 0,
          best: 0
        });
      }
      const c = courseMap.get(key);
      c.attempts += 1;
      c.totalPct += r.pct;
      c.best = Math.max(c.best, r.pct);
    }
    const perCourse = [...courseMap.values()].map((c) => ({ ...c, avgPct: Math.round(c.totalPct / c.attempts) })).sort((a, b) => b.attempts - a.attempts);

    const trend = rows.slice(-12).map((r) => ({ label: r.submitted_at ? r.submitted_at.slice(5, 10) : '', pct: r.pct, title: r.title, id: r.id }));

    // Activity for the last 14 days (UTC days)
    const daily = [];
    const dayMs = 24 * 60 * 60 * 1000;
    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);
    for (let i = 13; i >= 0; i--) {
      const start = todayStart.getTime() - i * dayMs;
      const end = start + dayMs;
      const dayRows = rows.filter((r) => r.submitted_ms >= start && r.submitted_ms < end);
      daily.push({
        date: new Date(start).toISOString().slice(0, 10),
        label: new Date(start).toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' }),
        attempts: dayRows.length,
        avgPct: dayRows.length ? Math.round(dayRows.reduce((n, r) => n + r.pct, 0) / dayRows.length) : null
      });
    }

    const counts = {
      quizzes: db.prepare('SELECT COUNT(*) AS n FROM quizzes WHERE user_id = ?').get(uid).n,
      attempts: rows.length,
      materials: db.prepare('SELECT COUNT(*) AS n FROM materials WHERE user_id = ?').get(uid).n,
      courses: db.prepare('SELECT COUNT(*) AS n FROM courses WHERE user_id = ?').get(uid).n,
      studyQuestions: db.prepare("SELECT COUNT(*) AS n FROM study_messages WHERE user_id = ? AND role = 'user'").get(uid).n
    };

    let activeSemester = db.prepare('SELECT * FROM semesters WHERE user_id = ? AND is_active = 1').get(uid) || null;
    if (activeSemester) {
      const semCourses = db
        .prepare(
          `SELECT c.id, c.code, c.title, c.color, c.credits,
            (SELECT COUNT(*) FROM materials m WHERE m.course_id = c.id) AS material_count,
            (SELECT COUNT(*) FROM quizzes q WHERE q.course_id = c.id) AS quiz_count
           FROM courses c WHERE c.user_id = ? AND c.semester_id = ? ORDER BY c.code COLLATE NOCASE ASC`
        )
        .all(uid, activeSemester.id);
      activeSemester = { ...activeSemester, is_active: true, courses: semCourses };
    }

    const recentMaterials = db
      .prepare(
        `SELECT m.id, m.title, m.kind, m.size, m.char_count, m.created_at, c.code AS course_code, c.color AS course_color
         FROM materials m LEFT JOIN courses c ON c.id = m.course_id WHERE m.user_id = ? ORDER BY m.created_at DESC, m.id DESC LIMIT 4`
      )
      .all(uid);

    res.json({
      stats: {
        avgPct: avg,
        bestPct: best,
        totalQuizzes: rows.length,
        totalTimeSeconds: totalTime,
        totalQuestions: byType.reduce((n, t) => n + t.attempted, 0)
      },
      counts,
      perCourse,
      byType,
      trend,
      daily,
      recentAttempts: rows.slice(-5).reverse(),
      recentMaterials,
      activeSemester
    });
  })
);

module.exports = router;
