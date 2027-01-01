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
  const max = given.length >= 9 ? 2 : given.length >= 6 ? 1 : 0;
  if (!max) return false;
  return editDistance(given, expected) <= max;
}

// Reads numbers written in many equivalent ways: 1,250 | 36 % | 3/4 | 2.5e3 | 45 cm
function parseNumber(s) {
  if (s === null || s === undefined) return null;
  let t = String(s).trim().replace(/\u2212/g, '-').replace(/,/g, '');
  if (!t) return null;
  let percent = false;
  if (/%\s*$/.test(t) || /\bpercent\s*$/i.test(t)) {
    percent = true;
    t = t.replace(/(%|\bpercent)\s*$/i, '').trim();
  }
  if (!t) return null;
  const frac = t.match(/(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)/);
  if (frac) {
    const den = Number(frac[2]);
    if (!den) return null;
    const value = Number(frac[1]) / den;
    return Number.isFinite(value) ? { value, percent, decimals: 0 } : null;
  }
  const m = t.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/i);
  if (!m) return null;
  const value = Number(m[0]);
  if (!Number.isFinite(value)) return null;
  const mantissa = m[0].split(/e/i)[0];
  const decimals = mantissa.includes('.') ? mantissa.split('.')[1].length : 0;
  return { value, percent, decimals, scientific: /e/i.test(m[0]) };
}

function toNumber(s) {
  const n = parseNumber(s);
  return n ? n.value : null;
}

function parseOptions(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

function letterIndex(letter) {
  const s = String(letter || '').trim();
  if (!/^[A-Fa-f]$/.test(s)) return -1;
  return s.toUpperCase().charCodeAt(0) - 65;
}

// Work out which option the student chose. Accepts the option letter, the
// option text, or the option position. The correct answer is checked by its
// identifier (answer_key) first, so display text alone can never mark it wrong.
function resolveMcq(qa, response) {
  const options = parseOptions(qa.options) || [];
  const resp = String(response ?? '').trim();
  const norm = normalizeAnswer(resp);
  let keyIdx = letterIndex(qa.answer_key);
  if (keyIdx < 0 || (options.length && keyIdx >= options.length)) keyIdx = -1;
  let textIdx = -1;
  if (options.length) {
    textIdx = options.findIndex((o) => normalizeAnswer(o) === norm);
    if (textIdx < 0 && /^[A-F]$/i.test(resp)) {
      const i = letterIndex(resp);
      if (i >= 0 && i < options.length) textIdx = i;
    }
    if (textIdx < 0) {
      const partial = options.map((o, i) => ({ i, n: normalizeAnswer(o) })).filter((o) => o.n && (o.n.includes(norm) || norm.includes(o.n)));
      if (partial.length === 1) textIdx = partial[0].i;
    }
  }
  let correctIdx = keyIdx;
  if (correctIdx < 0 && options.length) {
    correctIdx = options.findIndex((o) => normalizeAnswer(o) === normalizeAnswer(qa.correct_answer));
  }
  if (correctIdx >= 0) {
    const chosen = textIdx >= 0 ? textIdx : -1;
    return { ok: chosen >= 0 && chosen === correctIdx, correctKey: String.fromCharCode(65 + correctIdx), correctText: options[correctIdx] || qa.correct_answer };
  }
  if (textIdx >= 0 && qa.correct_answer) {
    // No identifier available: compare chosen option text with the answer text.
    return { ok: normalizeAnswer(options[textIdx]) === normalizeAnswer(qa.correct_answer), correctKey: '', correctText: qa.correct_answer };
  }
  return { ok: normalizeAnswer(resp) === normalizeAnswer(qa.correct_answer), correctKey: '', correctText: qa.correct_answer };
}

function gradeTrueFalse(qa, response) {
  const options = ['True', 'False'];
  const norm = String(response ?? '').trim().toLowerCase();
  let chosen = -1;
  if (['true', 't', 'yes', '1', 'a'].includes(norm)) chosen = 0;
  else if (['false', 'f', 'no', '0', 'b'].includes(norm)) chosen = 1;
  if (chosen < 0) {
    const r = resolveMcq({ ...qa, options, answer_key: qa.answer_key || (normalizeAnswer(qa.correct_answer) === 'true' ? 'A' : 'B'), correct_answer: qa.correct_answer }, response);
    return r;
  }
  const correct = normalizeAnswer(qa.correct_answer) === 'true' ? 0 : normalizeAnswer(qa.correct_answer) === 'false' ? 1 : qa.answer_key === 'A' ? 0 : 1;
  return { ok: chosen === correct, correctKey: correct === 0 ? 'A' : 'B', correctText: correct === 0 ? 'True' : 'False' };
}

function gradeObjective(qa, response) {
  const resp = String(response ?? '').trim();
  const points = Number(qa.points) || 1;
  if (!resp) return { is_correct: 0, awarded: 0, feedback: 'Not answered.' };
  const answer = String(qa.correct_answer ?? '');

  if (qa.type === 'mcq' || qa.type === 'truefalse') {
    const r = qa.type === 'truefalse' ? gradeTrueFalse(qa, resp) : resolveMcq(qa, resp);
    const shown = r.correctKey ? `${r.correctKey}. ${r.correctText}` : r.correctText;
    return { is_correct: r.ok ? 1 : 0, awarded: r.ok ? points : 0, feedback: r.ok ? 'Correct.' : `Incorrect. The correct answer is ${shown}.` };
  }
  if (qa.type === 'fill') {
    const alts = answer.split('|').map((a) => stripArticles(normalizeAnswer(a))).filter(Boolean);
    const given = stripArticles(normalizeAnswer(resp));
    let ok = alts.includes(given);
    if (!ok) {
      const g = parseNumber(resp);
      ok = !!g && alts.some((a) => {
        const e = parseNumber(a);
        if (!e) return false;
        return Math.abs(e.value - g.value) < 1e-9;
      });
    }
    if (!ok) ok = alts.some((a) => closeSpelling(given, a));
    if (!ok) {
      // Accept a missing plural or a short abbreviation that matches a word token.
      const gTokens = given.split(' ').filter(Boolean);
      ok = alts.some((a) => a.split(' ').filter(Boolean).every((w) => gTokens.some((t) => t === w || closeSpelling(t, w))));
    }
    return { is_correct: ok ? 1 : 0, awarded: ok ? points : 0, feedback: ok ? 'Correct.' : `Incorrect. Expected answer: ${answer.split('|')[0]}` };
  }
  if (qa.type === 'numerical') {
    const expected = parseNumber(answer);
    const given = parseNumber(resp);
    const tol = Number(qa.tolerance) || 0;
    if (!expected) return { is_correct: 0, awarded: 0, feedback: 'This question has no valid answer key.' };
    if (!given) return { is_correct: 0, awarded: 0, feedback: `Incorrect. Expected a number, for example ${answer}.` };
    const expectedSet = [expected.value];
    if (expected.percent) expectedSet.push(expected.value / 100);
    const givenSet = [given.value];
    if (given.percent) givenSet.push(given.value / 100);
    let ok = false;
    for (const e of expectedSet) {
      for (const g of givenSet) {
        const diff = Math.abs(g - e);
        if (diff <= tol + 1e-9) ok = true;
        // Reasonable rounding: accept a value rounded to the precision the student wrote.
        if (!ok && !expected.percent && !given.percent && !given.scientific) {
          const dec = Math.min(6, given.decimals);
          const rounded = Number(e.toFixed(dec));
          // Do not let rounding turn a small nonzero answer into 0, or accept a
          // rounded value that is far from the expected value (for example 1 for 0.6).
          if (!(Math.abs(e) > 0 && rounded === 0) && Math.abs(e - g) <= Math.max(tol, Math.abs(e) * 0.05)) {
            if (Math.abs(rounded - g) <= 1e-9) ok = true;
          }
        }
        if (!ok && tol === 0 && Math.abs(e) > 0 && diff <= Math.abs(e) * 0.001) ok = true;
      }
    }
    const shown = Number.isInteger(expected.value) ? expected.value : Number(expected.value.toFixed(4));
    return {
      is_correct: ok ? 1 : 0,
      awarded: ok ? points : 0,
      feedback: ok ? 'Correct.' : `Incorrect. The expected value is ${shown}${tol > 0 ? ` (accepted range ±${tol})` : ''}.`
    };
  }
  return { is_correct: 0, awarded: 0, feedback: 'Unsupported question type.' };
}

// ---------- Written answers (theory, case study) ----------

function keyIdeasFrom(text) {
  const words = (String(text || '').match(/[A-Za-z][A-Za-z'-]{3,}/g) || []).map((w) => w.toLowerCase().replace(/'s$/, ''));
  const freq = new Map();
  for (const w of words) {
    if (STOP.has(w) || w.length < 4) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  const ideas = [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 10)
    .map(([w]) => w);
  const numbers = [...new Set(String(text || '').match(/-?\d+(?:\.\d+)?/g) || [])].slice(0, 6);
  return { ideas, numbers };
}

function parseScheme(qa) {
  let raw = qa.scheme;
  if (!raw) return [];
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .map((it) => ({ point: String(typeof it === 'string' ? it : it?.point || it?.text || '').trim(), marks: Number(it?.marks) || 0 }))
    .filter((it) => it.point && it.marks > 0);
}

// Words that describe how marks are awarded, not subject content. They must
// not lower a student's score when the marking point is checked.
const MARK_FRAME = new Set(
  `relevant principle concept identified accurate explanation analysis working sound reasoning application scenario correct values reasons justified conclusion answer definition statement fact process detail second example clear complete critical factors limitations supported argument evaluation implication clearly precise wording correct correctly explain term idea score point marks describe described discuss state stated gives give using used shown show from with that this these those have has been being into about also only very much more most some such than then them their there they what when which while will with your you core evidence link situation`.split(
    /\s+/
  )
);

// Score one marking point by how many of its key ideas appear in the answer.
function pointCoverage(pointText, normResp) {
  const tokens = (String(pointText || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').match(/[a-z][a-z0-9]{3,}/g) || [])
    .filter((w) => !STOP.has(w) && !MARK_FRAME.has(w) && w.length >= 4)
    .map((w) => w.replace(/'s$/, ''));
  const unique = [...new Set(tokens)];
  if (!unique.length) return { ratio: 0, matched: 0, total: 0, missing: [] };
  const hit = (w) => {
    const stem = w.length > 6 ? w.slice(0, w.length - 2) : w;
    return normResp.includes(stem) || normResp.includes(w);
  };
  const matched = unique.filter(hit);
  const missing = unique.filter((w) => !hit(w));
  return { ratio: matched.length / unique.length, matched: matched.length, total: unique.length, missing };
}

function roundHalf(n) {
  return Math.round(n * 2) / 2;
}

function gradeTheoryLocal(qa, response) {
  const resp = String(response ?? '').trim();
  const points = Number(qa.points) || 5;
  if (!resp) return { is_correct: 0, awarded: 0, feedback: 'Not answered.' };
  const words = resp.split(/\s+/).filter(Boolean);
  const norm = ` ${normalizeAnswer(resp)} `;
  const scheme = parseScheme(qa);

  if (scheme.length) {
    let earned = 0;
    const lines = [];
    for (let i = 0; i < scheme.length; i++) {
      const item = scheme[i];
      const cov = pointCoverage(item.point, norm);
      // A short point can be met by one keyword; longer points need half their ideas.
      const need = cov.total <= 1 ? 1 : 0.5;
      const ratio = cov.total ? Math.min(1, cov.ratio) : 0;
      // A marking point is met when enough of its key ideas are present. Give
      // full marks for a met point and part marks for a partly made point.
      const got = ratio >= need ? item.marks : Math.round(item.marks * Math.min(ratio, 0.5) * 2) / 2;
      earned += got;
      const mark = ratio >= need ? 'earned' : cov.ratio > 0 ? 'partly earned' : 'not earned';
      lines.push(`${i + 1}. ${mark}: ${got}/${item.marks} marks — ${item.point}${cov.missing.length && ratio < need ? ` (include: ${cov.missing.slice(0, 4).join(', ')})` : ''}`);
    }
    const awarded = Math.max(0, Math.min(points, roundHalf(earned)));
    const ratio = points > 0 ? awarded / points : 0;
    let feedback = `Marking scheme result: ${awarded} of ${points} marks.\n${lines.join('\n')}`;
    if (words.length < 4) feedback += '\nYour answer is too short to earn marks. Write in full sentences.';
    return { is_correct: ratio >= 0.6 ? 1 : 0, awarded, feedback };
  }

  // No scheme: fall back to keyword coverage of the model answer.
  const { ideas, numbers } = keyIdeasFrom(qa.correct_answer);
  let matched = 0;
  for (const idea of ideas) {
    const stem = idea.length > 6 ? idea.slice(0, idea.length - 2) : idea;
    if (norm.includes(stem)) matched += 1;
  }
  const ideaCoverage = ideas.length ? matched / ideas.length : 0.5;
  let numberHits = 0;
  if (numbers.length) {
    const given = parseNumber(resp);
    if (given && numbers.some((n) => Math.abs(Number(n) - given.value) <= Math.max(0.01, Math.abs(Number(n)) * 0.01))) numberHits = 1;
  }
  const lengthFactor = Math.min(1, words.length / 14);
  let score = 0.7 * ideaCoverage + 0.3 * lengthFactor;
  if (numbers.length) score = 0.6 * ideaCoverage + 0.2 * numberHits + 0.2 * lengthFactor;
  if (words.length < 4) score = Math.min(score, 0.25);
  score = Math.max(0, Math.min(1, score));
  const awarded = roundHalf(points * score);
  const missing = ideas.filter((idea) => {
    const stem = idea.length > 6 ? idea.slice(0, idea.length - 2) : idea;
    return !norm.includes(stem);
  });
  let feedback = `Built-in check: you used ${words.length} words and covered ${matched} of ${ideas.length} key ideas from the model answer.`;
  if (missing.length) feedback += ` Try to include: ${missing.slice(0, 5).join(', ')}.`;
  return { is_correct: score >= 0.6 ? 1 : 0, awarded, feedback };
}

async function gradeTheoryWithAi(qa, response, userId) {
  const scheme = parseScheme(qa);
  const points = Number(qa.points) || 5;
  const schemeText = scheme.length
    ? scheme.map((s, i) => `${i + 1}. (${s.marks} mark${s.marks === 1 ? '' : 's'}) ${s.point}`).join('\n')
    : `No detailed scheme. Mark out of 100 using the model answer.`;
  const system = `You are a fair, experienced university examiner marking a written answer against a marking scheme.
Rules:
- Award marks only for points the student actually makes. Accept correct synonyms and different wording.
- Be strict with wrong facts, contradictions or unsupported claims.
- Do not award marks for a point that is missing, even if the answer is long.
- Return ONLY valid JSON.
If a detailed marking scheme is given, return: {"awards":[{"index":0,"awarded":2,"comment":"short reason"}],"feedback":"2 short sentences: what was good, what to improve"} where each "awarded" is between 0 and that point's marks.
If no scheme is given, return: {"score":0-100,"feedback":"2 short sentences"}.`;
  const user = `QUESTION: ${qa.prompt}\n\nTOTAL MARKS: ${points}\n\nMODEL ANSWER:\n${qa.correct_answer}\n\nMARKING SCHEME:\n${schemeText}\n\nSTUDENT ANSWER:\n${response}`;
  const reply = (
    await chatWithFallback(
      [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ],
      { maxTokens: 700, temperature: 0, userId }
    )
  ).text;
  const parsed = parseJsonLoose(reply);
  if (!parsed) throw new Error('AI marker returned an invalid reply');
  const feedbackNote = String(parsed.feedback || '').trim().slice(0, 600);

  if (scheme.length) {
    const awards = Array.isArray(parsed.awards) ? parsed.awards : null;
    if (!awards) throw new Error('AI marker did not return point awards');
    let total = 0;
    const lines = [];
    for (let i = 0; i < scheme.length; i++) {
      const found = awards.find((a) => Number(a?.index) === i) || awards[i];
      let got = Number(found?.awarded);
      if (!Number.isFinite(got)) got = 0;
      got = Math.max(0, Math.min(scheme[i].marks, Math.round(got * 2) / 2));
      total += got;
      lines.push(`${i + 1}. ${got}/${scheme[i].marks} marks — ${scheme[i].point}${found?.comment ? ` (${String(found.comment).slice(0, 140)})` : ''}`);
    }
    const awarded = Math.max(0, Math.min(points, roundHalf(total)));
    const feedback = `Marking scheme result: ${awarded} of ${points} marks.\n${lines.join('\n')}${feedbackNote ? `\nExaminer comment: ${feedbackNote}` : ''}`;
    return { is_correct: points > 0 && awarded / points >= 0.6 ? 1 : 0, awarded, feedback };
  }

  let score = Number(parsed.score);
  if (!Number.isFinite(score)) throw new Error('AI marker returned an invalid score');
  score = Math.max(0, Math.min(100, score));
  const awarded = roundHalf(points * (score / 100));
  return { is_correct: score >= 60 ? 1 : 0, awarded, feedback: feedbackNote || `AI marker score: ${Math.round(score)}%.` };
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
  if (qa.type === 'theory' || qa.type === 'case') return gradeTheory(qa, response, userId);
  return gradeObjective(qa, response);
}

module.exports = { gradeAnswer, gradeObjective, gradeTheoryLocal, toNumber, parseNumber, normalizeAnswer, resolveMcq };
