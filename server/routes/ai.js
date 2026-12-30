const express = require('express');
const { db } = require('../db');
const { wrap, nowIso, cleanText, HttpError } = require('../util');
const { requireAuth } = require('../auth');
const { providerInfo, testProvider, inferPreset, DEFAULT_BASE, DEFAULT_MODELS } = require('../ai');

const router = express.Router();
router.use(requireAuth);

function maskKey(key) {
  const tail = String(key || '').slice(-4);
  return tail ? `••••••••${tail}` : '';
}

function settingsFor(userId) {
  const row = db.prepare('SELECT provider, api_key, base_url, model, updated_at FROM ai_settings WHERE user_id = ?').get(userId);
  const inferred = row ? inferPreset(row.api_key) : null;
  return {
    configured: !!row,
    provider: row ? row.provider : 'openai',
    key_hint: row ? maskKey(row.api_key) : '',
    base_url: row ? row.base_url || inferred?.base || '' : '',
    model: row ? row.model || inferred?.model || '' : '',
    default_base_url: DEFAULT_BASE,
    default_model: { ...DEFAULT_MODELS },
    updated_at: row ? row.updated_at : null
  };
}

router.get(
  '/settings',
  wrap(async (req, res) => {
    res.json({ settings: settingsFor(req.user.id), ai: providerInfo(req.user.id) });
  })
);

router.put(
  '/settings',
  wrap(async (req, res) => {
    const userId = req.user.id;
    const existing = db.prepare('SELECT * FROM ai_settings WHERE user_id = ?').get(userId);
    const provider = req.body?.provider === 'anthropic' ? 'anthropic' : 'openai';

    let key = String(req.body?.api_key || '').trim();
    if (!key && existing) key = existing.api_key;
    if (!key) throw new HttpError(400, 'Paste your API key first.');
    if (/\s/.test(key) || key.length < 8) throw new HttpError(400, 'That does not look like a full API key. Paste the key again.');
    if (key.length > 400) throw new HttpError(400, 'That API key is too long.');

    let base = cleanText(req.body?.base_url, 300).replace(/\/+$/, '');
    if (provider === 'anthropic') {
      base = '';
    } else if (base && !/^https?:\/\/[^\s/]+/i.test(base)) {
      throw new HttpError(400, 'The base URL must start with http:// or https://.');
    }
    const model = cleanText(req.body?.model, 80);

    db.prepare(
      `INSERT INTO ai_settings (user_id, provider, api_key, base_url, model, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET provider = excluded.provider, api_key = excluded.api_key,
         base_url = excluded.base_url, model = excluded.model, updated_at = excluded.updated_at`
    ).run(userId, provider, key, base, model, nowIso());

    let test = { ok: true, error: null };
    try {
      await testProvider(userId);
    } catch (err) {
      test = { ok: false, error: err.message };
    }
    res.json({ settings: settingsFor(userId), ai: providerInfo(userId), test });
  })
);

router.delete(
  '/settings',
  wrap(async (req, res) => {
    const userId = req.user.id;
    db.prepare('DELETE FROM ai_settings WHERE user_id = ?').run(userId);
    res.json({ settings: settingsFor(userId), ai: providerInfo(userId) });
  })
);

module.exports = router;
