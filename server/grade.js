const { getProvider, chatWithFallback, parseJsonLoose } = require('./ai');
const { STOP } = require('./local');

function normalizeAnswer(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^a-z0-9\s'.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripArticles(s) {
  return s.replace(/^(the|a|an)\s+/, '');
}

// Small spelling differences should not cost a correct answer its marks.
function editDistance(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

function closeSpelling(given, expected) {
  const max = given.length >= 9 ? 2 : given.length >= 5 ? 1 : 0;
  if (!max) return false;
  return editDistance(given, expected) <= max;
}

function toNumber(s) {
  if (s === null || s === undefined) return null;
  const m = String(s).replace(/,/g, '').match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/i);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function gradeObjective(qa, response) {
  const resp = String(response ?? '').trim();
  const points = Number(qa.points) || 1;
  if (!resp) return { is_correct: 0, awarded: 0, feedback: 'Not answered.' };
  const answer = String(qa.correct_answer ?? '');

  if (qa.type === 'mcq') {
    const ok = normalizeAnswer(resp) === normalizeAnswer(answer);
    return { is_correct: ok ? 1 : 0, awarded: ok ? points : 0, feedback: ok ? 'Correct.' : `Incorrect. The correct option is: ${answer}` };
  }
  if (qa.type === 'fill') {
    const alts = answer.split('|').map((a) => stripArticles(normalizeAnswer(a))).filter(Boolean);
    const given = stripArticles(normalizeAnswer(resp));
    let ok = alts.includes(given);
    if (!ok) {
      const studentNum = toNumber(resp);
      ok = studentNum !== null && alts.some((a) => toNumber(a) !== null && Math.abs(toNumber(a) - studentNum) < 1e-9);
    }
    if (!ok) ok = alts.some((a) => closeSpelling(given, a));
    return { is_correct: ok ? 1 : 0, awarded: ok ? points : 0, feedback: ok ? 'Correct.' : `Incorrect. Expected answer: ${answer.split('|')[0]}` };
  }
  if (qa.type === 'numerical') {
    const expected = Number(answer);
    const given = toNumber(resp);
    const tol = Number(qa.tolerance) || 0;
    if (given === null) return { is_correct: 0, awarded: 0, feedback: `Incorrect. Expected a number, for example ${expected}.` };
    const ok = Math.abs(given - expected) <= tol + 1e-9 || Math.abs(given - expected) <= Math.abs(expected) * 1e-6;
    return {
      is_correct: ok ? 1 : 0,
      awarded: ok ? points : 0,
      feedback: ok ? 'Correct.' : `Incorrect. The expected value is ${Number.isInteger(expected) ? expected : Number(expected.toFixed(4))}${tol > 0 ? ` (accepted range ±${tol})` : ''}.`
    };
  }
  return { is_correct: 0, awarded: 0, feedback: 'Unsupported question type.' };
}

function keyIdeasFrom(modelAnswer) {
  const text = String(modelAnswer || '');
  const words = (text.match(/[A-Za-z][A-Za-z'-]{3,}/g) || []).map((w) => w.toLowerCase().replace(/'s$/, ''));
  const freq = new Map();
  for (const w of words) {
    if (STOP.has(w) || w.length < 4) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  const ideas = [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 8)
    .map(([w]) => w);
  const numbers = [...new Set(text.match(/-?\d+(?:\.\d+)?/g) || [])].slice(0, 4);
  return { ideas, numbers };
}

function gradeTheoryLocal(qa, response) {
  const resp = String(response ?? '').trim();
  const points = Number(qa.points) || 5;
  if (!resp) return { is_correct: 0, awarded: 0, feedback: 'Not answered.' };
  const words = resp.split(/\s+/).filter(Boolean);
  const norm = ` ${normalizeAnswer(resp)} `;
  const { ideas, numbers } = keyIdeasFrom(qa.correct_answer);
  let matched = 0;
  for (const idea of ideas) {
    const stem = idea.length > 6 ? idea.slice(0, idea.length - 2) : idea;
    if (norm.includes(stem)) matched += 1;
  }
  const ideaCoverage = ideas.length ? matched / ideas.length : 0.5;
  let numberHits = 0;
  if (numbers.length) {
    const given = toNumber(resp);
    if (given !== null && numbers.some((n) => Math.abs(Number(n) - given) <= Math.max(0.01, Math.abs(Number(n)) * 0.01))) numberHits = 1;
  }
  const lengthFactor = Math.min(1, words.length / 14);
  let score = 0.7 * ideaCoverage + 0.3 * lengthFactor;
  if (numbers.length) score = 0.6 * ideaCoverage + 0.2 * numberHits + 0.2 * lengthFactor;
  if (words.length < 4) score = Math.min(score, 0.25);
  score = Math.max(0, Math.min(1, score));
  const awarded = Math.round(points * score * 2) / 2;
  const missing = ideas.filter((idea) => {
    const stem = idea.length > 6 ? idea.slice(0, idea.length - 2) : idea;
    return !norm.includes(stem);
  });
  let feedback = `Built-in check: you used ${words.length} words and covered ${matched} of ${ideas.length} key ideas from the model answer.`;
  if (missing.length) feedback += ` Try to include: ${missing.slice(0, 5).join(', ')}.`;
  return { is_correct: score >= 0.6 ? 1 : 0, awarded, feedback };
}

async function gradeTheoryWithAi(qa, response, userId) {
  const system = `You are a fair university examiner marking a short theory answer.
Compare the student's answer with the model answer.
Mark on: correct facts, completeness, use of key terms, clarity.
Return ONLY JSON: {"score": <0 to 100>, "feedback": "<2 short sentences: what was good, what to improve>"}.
Score 0 if the answer is blank or off-topic. Be generous with wording differences but strict with wrong facts.`;
  const user = `QUESTION: ${qa.prompt}

MODEL ANSWER: ${qa.correct_answer}

STUDENT ANSWER: ${response}`;
  const reply = (
    await chatWithFallback(
      [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ],
      { maxTokens: 300, temperature: 0, userId }
    )
  ).text;
  const parsed = parseJsonLoose(reply);
  let score = Number(parsed?.score);
  if (!Number.isFinite(score)) throw new Error('AI marker returned an invalid score');
  score = Math.max(0, Math.min(100, score));
  const points = Number(qa.points) || 5;
  const awarded = Math.round(points * (score / 100) * 2) / 2;
  const feedback = String(parsed?.feedback || '').trim().slice(0, 600) || `AI marker score: ${Math.round(score)}%.`;
  return { is_correct: score >= 60 ? 1 : 0, awarded, feedback };
}

async function gradeTheory(qa, response, userId) {
  const resp = String(response ?? '').trim();
  if (!resp) return { is_correct: 0, awarded: 0, feedback: 'Not answered.' };
  if (getProvider(userId)) {
    try {
      return await gradeTheoryWithAi(qa, resp, userId);
    } catch (err) {
      console.error('[grade] AI theory marking failed:', err.message);
    }
  }
  return gradeTheoryLocal(qa, resp);
}

async function gradeAnswer(qa, response, userId) {
  if (qa.type === 'theory') return gradeTheory(qa, response, userId);
  return gradeObjective(qa, response);
}

module.exports = { gradeAnswer, gradeObjective, gradeTheoryLocal, toNumber, normalizeAnswer };
