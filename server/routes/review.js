const express = require('express');
const { db, tx } = require('../db');
const { wrap, nowIso, toId, HttpError } = require('../util');
const { requireAuth } = require('../auth');

const router = express.Router();
router.use(requireAuth);

router.get(
  '/review',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const now = new Date().toISOString();
    const items = db
      .prepare(
        `SELECT * FROM review_items WHERE user_id = ? AND next_review_at <= ? ORDER BY next_review_at ASC, id ASC`
      )
      .all(uid, now);
    res.json({ items, due: items.length });
  })
);

router.get(
  '/review/all',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const items = db.prepare('SELECT * FROM review_items WHERE user_id = ? ORDER BY next_review_at ASC, id ASC').all(uid);
    res.json({ items });
  })
);

router.post(
  '/review/:id/done',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const item = db.prepare('SELECT * FROM review_items WHERE id = ? AND user_id = ?').get(toId(req.params.id), uid);
    if (!item) throw new HttpError(404, 'Review item not found.');
    const gotIt = req.body?.got_it !== false;
    const intervals = [1, 3, 7, 14, 30];
    let idx = intervals.indexOf(item.interval_days);
    if (idx < 0) idx = 0;
    let nextInterval;
    if (gotIt) {
      idx = Math.min(intervals.length - 1, idx + 1);
      nextInterval = intervals[idx];
    } else {
      nextInterval = intervals[0];
    }
    const nextReview = new Date(Date.now() + nextInterval * 24 * 60 * 60 * 1000).toISOString();
    db.prepare(
      'UPDATE review_items SET interval_days = ?, next_review_at = ?, last_reviewed_at = ?, review_count = review_count + 1 WHERE id = ?'
    ).run(nextInterval, nextReview, nowIso(), item.id);
    res.json({ ok: true, next_review_at: nextReview, interval_days: nextInterval });
  })
);

router.delete(
  '/review/:id',
  wrap(async (req, res) => {
    const uid = req.user.id;
    const item = db.prepare('SELECT * FROM review_items WHERE id = ? AND user_id = ?').get(toId(req.params.id), uid);
    if (!item) throw new HttpError(404, 'Review item not found.');
    db.prepare('DELETE FROM review_items WHERE id = ?').run(item.id);
    res.json({ ok: true });
  })
);

module.exports = router;
