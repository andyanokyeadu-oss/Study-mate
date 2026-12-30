class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const nowIso = () => new Date().toISOString();

function cleanText(value, max = 500) {
  if (typeof value !== 'string') return '';
  return value.replace(/\u0000/g, '').trim().slice(0, max);
}

function toId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value || '');
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function parseTimeSettings(body = {}) {
  const mode = ['none', 'per_question', 'total'].includes(body.timer_mode) ? body.timer_mode : 'none';
  let perQuestion = null;
  let total = null;
  if (mode === 'per_question') {
    perQuestion = Math.round(Number(body.per_question_seconds));
    if (!Number.isFinite(perQuestion) || perQuestion < 10 || perQuestion > 900) {
      throw new HttpError(400, 'Time per question must be between 10 seconds and 15 minutes.');
    }
  }
  if (mode === 'total') {
    total = Math.round(Number(body.total_seconds));
    if (!Number.isFinite(total) || total < 30 || total > 10800) {
      throw new HttpError(400, 'Total quiz time must be between 30 seconds and 3 hours.');
    }
  }
  return { timer_mode: mode, per_question_seconds: perQuestion, total_seconds: total };
}

module.exports = { HttpError, wrap, nowIso, cleanText, toId, isEmail, shuffle, parseTimeSettings };
