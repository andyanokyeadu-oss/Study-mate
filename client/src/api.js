export async function api(path, { method = 'GET', body, form } = {}) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (form) {
    opts.body = form;
  } else if (body !== undefined) {
    opts.headers['content-type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch('/api' + path, opts);
  } catch {
    const err = new Error('You seem to be offline. Check your connection and try again.');
    err.offline = true;
    throw err;
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `The request failed (${res.status}). Please try again.`);
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }
  return data;
}

export function cls(...args) {
  return args.filter(Boolean).join(' ');
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDate(iso, withTime = false) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const opts = { day: 'numeric', month: 'short', year: 'numeric' };
  if (withTime) return `${d.toLocaleDateString('en-GB', opts)}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  return d.toLocaleDateString('en-GB', opts);
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return rem ? `${m}m ${rem}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function scoreTone(pct) {
  if (pct === null || pct === undefined) return 'muted';
  if (pct >= 75) return 'good';
  if (pct >= 50) return 'mid';
  return 'low';
}

export function timerLabel(quiz) {
  if (!quiz) return '';
  if (quiz.timer_mode === 'per_question') return `${quiz.per_question_seconds}s per question`;
  if (quiz.timer_mode === 'total') {
    const s = Number(quiz.total_seconds) || 0;
    if (s % 60 === 0) return `${s / 60} min total`;
    return `${formatDuration(s)} total`;
  }
  return 'No timer';
}

export const TYPE_META = {
  mcq: { label: 'Multiple choice', short: 'MCQ' },
  truefalse: { label: 'True or false', short: 'True/False' },
  fill: { label: 'Fill in the blank', short: 'Fill blank' },
  numerical: { label: 'Numerical', short: 'Numerical' },
  theory: { label: 'Theory', short: 'Theory' },
  case: { label: 'Case study', short: 'Case study' }
};

export const DIFFICULTY_META = {
  easy: { label: 'Easy', hint: 'Fundamental knowledge and basic understanding' },
  intermediate: { label: 'Intermediate', hint: 'Explanations, comparisons and straightforward applications' },
  difficult: { label: 'Difficult', hint: 'Advanced applications, analysis and calculations' },
  expert: { label: 'Expert', hint: 'Complex problem-solving, critical thinking and advanced university exam questions' }
};

export function difficultyLabel(value) {
  const v = String(value || '').toLowerCase();
  const key = v === 'medium' ? 'intermediate' : v === 'hard' ? 'difficult' : v;
  return (DIFFICULTY_META[key] || DIFFICULTY_META.intermediate).label;
}

export const KIND_META = {
  pdf: { label: 'PDF', tone: 'pdf' },
  slides: { label: 'Slides', tone: 'slides' },
  doc: { label: 'Document', tone: 'doc' },
  text: { label: 'Notes', tone: 'notes' },
  other: { label: 'File', tone: 'other' }
};

export function providerLabel(ai) {
  if (!ai || !ai.available) return 'Built-in engine';
  if (ai.source === 'free') return ai.model ? `Free AI · ${ai.model}` : 'Free AI';
  return ai.model ? `AI · ${ai.model}` : 'AI';
}
