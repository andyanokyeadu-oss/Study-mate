// Exam rules: difficulty levels, question types, answer-key checks and
// question validation. Every AI-made question passes through here before it
// can be shown to a student.

const { STOP } = require('./local');

const TYPES = ['mcq', 'truefalse', 'fill', 'numerical', 'theory', 'case'];
const TYPE_POINTS = { mcq: 1, truefalse: 1, fill: 1, numerical: 2, theory: 5, case: 10 };
const DIFFICULTIES = ['easy', 'intermediate', 'difficult', 'expert'];

function normalizeDifficulty(value) {
  const v = String(value || '').toLowerCase();
  if (v === 'easy') return 'easy';
  if (v === 'intermediate' || v === 'medium') return 'intermediate';
  if (v === 'difficult' || v === 'hard') return 'difficult';
  if (v === 'expert') return 'expert';
  return 'intermediate';
}

function cleanStr(v, max = 2000) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/\u0000/g, '').trim().slice(0, max);
}

function promptKey(p) {
  return String(p || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Question-frame words do not show what a question is about. Ignore them when
// checking two questions for similar wording.
const FRAME_WORDS = new Set([
  'statement', 'best', 'describes', 'describe', 'explain', 'following', 'correct', 'answer', 'question', 'choose', 'select',
  'option', 'options', 'likely', 'most', 'true', 'false', 'given', 'based', 'using', 'what', 'which', 'according',
  'define', 'evaluate', 'importance', 'limitations', 'discuss', 'analyse', 'analyze', 'compare', 'contrast', 'calculate',
  'determine', 'find', 'show', 'state', 'reason', 'reasons', 'construct', 'suggest', 'argument', 'supported', 'implication',
  'subject', 'material', 'your', 'words'
]);

function contentTokens(s) {
  return (promptKey(s).match(/[a-z0-9]{3,}/g) || []).filter((w) => !STOP.has(w) && !FRAME_WORDS.has(w) && !/^\d+$/.test(w));
}

function conceptKey(concept, prompt) {
  const c = promptKey(concept);
  if (c && c.split(' ').length <= 10) return c;
  const toks = contentTokens(prompt).slice(0, 8);
  return toks.sort().join(' ');
}

// Two questions are too close when most of their content words are the same.
function similarPrompts(a, b) {
  const A = new Set(contentTokens(a));
  const B = new Set(contentTokens(b));
  if (A.size < 3 || B.size < 3) return false;
  let common = 0;
  for (const w of A) if (B.has(w)) common += 1;
  const union = A.size + B.size - common;
  return common / union >= 0.72;
}

function normEvidence(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// The evidence quote must come from the actual material. This stops the AI
// from inventing facts that the document does not support.
function isGrounded(evidence, materialText) {
  const ev = normEvidence(evidence);
  const mat = normEvidence(materialText);
  if (!ev || ev.length < 12 || !mat) return false;
  if (mat.includes(ev)) return true;
  const words = ev.split(' ').filter(Boolean);
  for (let k = Math.min(words.length, 10); k >= 5; k--) {
    if (mat.includes(words.slice(0, k).join(' '))) return true;
  }
  return false;
}

function parseAnswerNumber(raw) {
  let t = cleanStr(raw, 120).replace(/\u2212/g, '-').replace(/,/g, '').trim();
  if (!t) return null;
  const m = t.match(/-?\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?/);
  if (!m) return null;
  const parts = m[0].split('/');
  const n = parts.length === 2 ? Number(parts[0]) / Number(parts[1]) : Number(parts[0]);
  return Number.isFinite(n) ? n : null;
}

function normalizeScheme(raw, fallbackPoints) {
  let list = raw;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      list = null;
    }
  }
  if (!Array.isArray(list)) {
    if (Array.isArray(raw?.marking_scheme)) list = raw.marking_scheme;
    else if (Array.isArray(raw?.scheme)) list = raw.scheme;
    else list = [];
  }
  const out = [];
  for (const item of list) {
    const point = cleanStr(typeof item === 'string' ? item : item?.point ?? item?.text ?? item?.criterion ?? item?.description, 600);
    if (!point) continue;
    let marks = Number(typeof item === 'object' ? item?.marks ?? item?.mark ?? item?.points : NaN);
    if (!Number.isFinite(marks) || marks <= 0) marks = 0;
    out.push({ point, marks });
  }
  if (!out.length) return [];
  let total = out.reduce((n, it) => n + it.marks, 0);
  if (total <= 0) out.forEach((it) => (it.marks = 1));
  total = out.reduce((n, it) => n + it.marks, 0);
  // Rescale to a clean total so the awarded marks always match the marking scheme.
  const target = Number.isFinite(fallbackPoints) && fallbackPoints > 0 ? fallbackPoints : Math.max(1, Math.min(20, Math.round(total * 2) / 2));
  const scale = target / total;
  out.forEach((it) => (it.marks = Math.max(0.5, Math.round(it.marks * scale * 2) / 2)));
  return out;
}

function mapType(raw) {
  let type = cleanStr(raw, 30).toLowerCase().replace(/_/g, ' ').trim();
  if (/^(multiple[\s-]?choice|mcq|choice)$/.test(type)) return 'mcq';
  if (/^(true\s*\/?\s*false|true\s+or\s+false|truefalse|boolean|tf)$/.test(type)) return 'truefalse';
  if (/^(fill([\s-]?in)?([\s-]?the)?([\s-]?blanks?)?|completion|cloze)$/.test(type)) return 'fill';
  if (/^(numerical|numeric|calculation|math|mathematical|problem|computation)$/.test(type)) return 'numerical';
  if (/^(theory|essay|short[\s-]?answer|long[\s-]?answer|written)$/.test(type)) return 'theory';
  if (/^(case[\s-]?stud(y|ies)|scenario|situational)$/.test(type)) return 'case';
  if (/^(practical|application|applied)$/.test(type)) return 'case';
  return null;
}

function normalizeQuestion(q, { materialText = '' } = {}) {
  if (!q || typeof q !== 'object') return null;
  const type = mapType(q.type);
  if (!type) return null;
  const prompt = cleanStr(q.prompt ?? q.question ?? q.stem, 4000);
  if (!prompt || prompt.length < 8) return null;
  const concept = cleanStr(q.concept ?? q.topic ?? q.skill ?? q.concept_tested, 100);
  const evidence = cleanStr(q.evidence ?? q.source_quote ?? q.quote ?? q.source, 600);
  if (materialText && !isGrounded(evidence, materialText)) return null;

  let explanation = cleanStr(q.explanation ?? q.rationale ?? q.why, 4000);
  let scheme = [];
  let answer = '';
  let options = null;
  let answerKey = '';
  let tolerance = 0;

  if (type === 'mcq') {
    options = Array.isArray(q.options) ? q.options.map((o) => cleanStr(o, 500)).filter(Boolean) : [];
    options = [...new Set(options)].slice(0, 6);
    if (options.length < 2) return null;
    const rawAns = cleanStr(q.answer ?? q.correct_answer ?? q.correctAnswer, 500);
    let textIdx = options.findIndex((o) => o.toLowerCase() === rawAns.toLowerCase());
    if (textIdx < 0 && rawAns.length > 2) {
      const partial = options.filter((o) => o.toLowerCase().includes(rawAns.toLowerCase()) || rawAns.toLowerCase().includes(o.toLowerCase()));
      if (partial.length === 1) textIdx = options.indexOf(partial[0]);
    }
    let keyIdx = -1;
    const rawIdx = q.answer_index ?? q.correct_index;
    if (Number.isInteger(Number(rawIdx)) && rawIdx !== null && rawIdx !== '' && options[Number(rawIdx)] !== undefined) keyIdx = Number(rawIdx);
    else if (/^[a-f]$/i.test(rawAns)) keyIdx = rawAns.toUpperCase().charCodeAt(0) - 65;
    if (keyIdx >= options.length) keyIdx = -1;
    if (textIdx < 0 && keyIdx < 0) return null;
    if (textIdx >= 0 && keyIdx >= 0 && textIdx !== keyIdx) return null; // conflicting answer key: reject
    const idx = textIdx >= 0 ? textIdx : keyIdx;
    answer = options[idx];
    answerKey = String.fromCharCode(65 + idx);
  } else if (type === 'truefalse') {
    options = ['True', 'False'];
    let idx = -1;
    const rawAns = q.answer ?? q.correct_answer ?? '';
    if (typeof rawAns === 'boolean') idx = rawAns ? 0 : 1;
    else {
      const s = cleanStr(rawAns, 20).toLowerCase();
      if (['true', 't', 'yes', '1', 'a'].includes(s)) idx = 0;
      if (['false', 'f', 'no', '0', 'b'].includes(s)) idx = 1;
    }
    if (idx < 0) {
      const keyIdx = Number(q.answer_index ?? q.correct_index);
      if (keyIdx === 0 || keyIdx === 1) idx = keyIdx;
    }
    if (idx < 0) return null;
    answer = options[idx];
    answerKey = idx === 0 ? 'A' : 'B';
  } else if (type === 'fill') {
    let p = prompt.replace(/_{2,}|\.{3,}|\(\s*\)|\[\s*blank\s*\]|\[\s*\]/gi, '_____');
    if (!p.includes('_____')) return null;
    // Only one blank per question keeps the answer exact and unambiguous.
    if ((p.match(/_____/g) || []).length > 1) return null;
    answer = cleanStr(q.answer ?? q.correct_answer, 250);
    if (!answer) return null;
    explanation = explanation || `The missing term is "${answer.split('|')[0]}".`;
    return finish({ type, prompt: p, options: null, answer: answer.split('|')[0], answer_key: '', explanation, tolerance: 0, concept, source: evidence });
  } else if (type === 'numerical') {
    const cleanRaw = cleanStr(q.answer ?? q.numeric_answer, 120).replace(/,/g, '').replace(/%$/, '');
    const num = parseAnswerNumber(cleanRaw);
    if (num === null) return null;
    let tol = Number(q.tolerance);
    if (!Number.isFinite(tol) || tol < 0) tol = Math.max(0.01, Math.abs(num) * 0.005);
    tol = Math.min(tol, Math.abs(num) * 0.05 + 0.5);
    answer = String(Math.round(num * 1e6) / 1e6);
    explanation = explanation || `The correct value is ${answer}.`;
    return finish({ type, prompt, options: null, answer, answer_key: '', explanation, tolerance: tol, concept, source: evidence });
  } else {
    // theory / case
    answer = cleanStr(q.answer ?? q.model_answer ?? q.sample_answer, 6000);
    if (!answer) return null;
    scheme = normalizeScheme(q.scheme ?? q.marking_scheme, NaN);
    const points = scheme.length ? Math.min(20, Math.max(1, scheme.reduce((n, it) => n + it.marks, 0))) : TYPE_POINTS[type];
    if (!explanation) {
      explanation = scheme.length
        ? `Marking guide:\n${scheme.map((it, i) => `${i + 1}. ${it.point} (${it.marks} mark${it.marks === 1 ? '' : 's'})`).join('\n')}`
        : `The model answer above shows the points a full-mark answer must make.`;
    }
    return finish({ type, prompt, options: null, answer, answer_key: '', explanation, tolerance: 0, concept, source: evidence, scheme, points });
  }
  explanation = explanation || `The correct answer is: ${answer}`;
  return finish({ type, prompt, options, answer, answer_key: answerKey, explanation, tolerance, concept, source: evidence });
}

function finish(q) {
  return {
    ...q,
    points: q.points ?? TYPE_POINTS[q.type],
    tolerance: Number(q.tolerance) || 0,
    scheme: q.scheme || []
  };
}

function normalizeQuestions(raw, opts = {}) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.questions) ? raw.questions : [];
  const out = [];
  for (const item of list) {
    const q = normalizeQuestion(item, opts);
    if (q) out.push(q);
  }
  return out;
}

module.exports = {
  TYPES,
  TYPE_POINTS,
  DIFFICULTIES,
  normalizeDifficulty,
  normalizeQuestions,
  normalizeQuestion,
  normalizeScheme,
  parseAnswerNumber,
  isGrounded,
  promptKey,
  conceptKey,
  similarPrompts,
  cleanStr
};
