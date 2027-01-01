// Structured knowledge base for the built-in exam engine.
// It reads the uploaded material once, organises topics, definitions, formulas,
// principles, examples and exam areas, and keeps the result in the database so
// the same document does not need to be analysed again.
// All question generation in this file is checked by calculation, not guessed.

const crypto = require('node:crypto');
const { analyzeMaterial } = require('./material');

const STOP = new Set(
  `a about above after again against all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours yourself yourselves`.split(
    /\s+/
  )
);

const NON_TERM = new Set(
  `place takes take occur occurs produce produces increase increases decrease allow allows absorbs absorb reflects reflect fixes fix converts convert formed form called used uses use shown show given give known made make means mean found find following include includes process processes calculated calculate record recorded measured measure result results value values level levels based show shows state states contain contains depends depend affect affects change changes different similar controls control determines determine divided produces represents equal material materials method methods example examples figure table problem solution case study topic section part type types way ways test tests experiment experiments difference member members side sides point points newton newtons pascal pascals joule joules watt watts metre metres meter meters kelvin kelvins unit units written normal compressive cross-sectional water-cement reading`.split(
    /\s+/
  )
);

// Sentences that explain a process, cause, relationship or calculation are the
// best source of exam-standard questions at higher levels.
const EXPLAIN_RE = /\b(because|due to|therefore|thus|so that|causes|results in|leads to|depends on|proportional|means that|allows|enables|prevents|requires|when|if|used to|used in|is used|are used|calculated|determined|divided|controls|affects|increases|decreases|produces|consists|contains|measures|measure|represents|equal to|defined as|calculated as|found from|given by|written as)\b/i;

const SYMBOL_LABEL = {
  sigma: 'σ',
  epsilon: 'ε',
  rho: 'ρ',
  deltaL: 'ΔL',
  deltaT: 'ΔT',
  KE: 'E_k',
  pi: 'π'
};

const NAMED_VARS = new Set(['sigma', 'epsilon', 'rho', 'deltaT', 'deltaL', 'KE', 'pi']);

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function mentions(sentence, term) {
  return new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i').test(sentence);
}

function splitSentences(text) {
  const raw = String(text || '')
    .replace(/\r/g, '\n')
    .split(/\n+/)
    .flatMap((line) => {
      const l = line.replace(/[ \t]+/g, ' ').trim();
      if (!l || l.length < 25) return [];
      if (/^(slide|speaker notes|slide \d+)\s*:?$/i.test(l)) return [];
      // All-uppercase lines are document headings, not study sentences or terms.
      if (!/[a-z]/.test(l) && /[A-Z]{2,}/.test(l)) return [];
      // Title-style headings are short lines without sentence-ending punctuation.
      const wordCount = l.split(/\s+/).filter(Boolean).length;
      if (wordCount <= 6 && l.length < 60 && !/[.!?]$/.test(l)) return [];
      return l.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/);
    });
  const out = [];
  const seen = new Set();
  for (let s of raw) {
    s = s.replace(/^[•▪◦*\-–—]\s+/, '').replace(/\s+/g, ' ').trim();
    const words = s.split(' ').filter(Boolean);
    if (words.length < 4 || s.length < 25 || s.length > 600) continue;
    const letters = (s.match(/[A-Za-z]/g) || []).length;
    if (letters / s.length < 0.5) continue;
    const key = s.toLowerCase().replace(/[^a-z0-9 ]/g, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

// Words in the material that behave like study terms. Named phrases such as
// "Calvin cycle" stay whole because they appear together in the notes.
function analyzeText(text) {
  const sentences = splitSentences(text);
  const freq = new Map();
  const casing = new Map();
  for (const s of sentences) {
    const tokens = s.match(/[A-Za-z][A-Za-z'-]{2,}/g) || [];
    for (const tok of tokens) {
      const lower = tok.toLowerCase().replace(/'s$/, '');
      if (lower.length < 3 || STOP.has(lower)) continue;
      freq.set(lower, (freq.get(lower) || 0) + 1);
      if (!casing.has(lower) || (/^[A-Z]/.test(tok) && !/^[A-Z]/.test(casing.get(lower)))) casing.set(lower, tok);
    }
  }
  const followers = new Map();
  for (const s of sentences) {
    for (const m of s.matchAll(/\b([A-Z][A-Za-z'-]{2,})\s+([a-z][a-z'-]{2,})\b/g)) {
      const first = m[1].toLowerCase().replace(/'s$/, '');
      const second = m[2].toLowerCase();
      if (STOP.has(first) || STOP.has(second) || NON_TERM.has(second)) continue;
      // Allow a possessive name at the start of a sentence ("Hooke's law", "Young's modulus").
      if (!s.slice(0, m.index).trim() || /[.!?]\s*$/.test(s.slice(0, m.index))) {
        if (!/'s$/.test(m[1])) continue;
      }
      if (!followers.has(first)) followers.set(first, new Map());
      const f = followers.get(first);
      f.set(second, (f.get(second) || 0) + 1);
    }
  }
  const terms = [];
  for (const [lower, count] of freq.entries()) {
    let display = casing.get(lower) || lower;
    let key = lower;
    const capitalized = /^[A-Z]/.test(display);
    if (lower.length < 4) continue;
    if (count < 2 && !capitalized) continue;
    if (NON_TERM.has(lower)) continue;
    if (capitalized && followers.has(lower)) {
      const best = [...followers.get(lower).entries()].sort((a, b) => b[1] - a[1])[0];
      if (best) {
        display = `${display} ${casing.get(best[0]) || best[0]}`;
        key = `${lower} ${best[0]}`;
      }
    }
    terms.push({ term: display.replace(/['-]+$/, ''), key, freq: count, score: count * Math.log(2 + key.length) + (capitalized ? 0.4 : 0) });
  }
  terms.sort((a, b) => b.score - a.score || b.freq - a.freq);
  const topTerms = terms.slice(0, 200);

  const scoreSentence = (s) => {
    const tokens = (s.match(/[A-Za-z][A-Za-z'-]{2,}/g) || []).map((t) => t.toLowerCase().replace(/'s$/, ''));
    if (!tokens.length) return 0;
    let total = 0;
    for (const t of tokens) total += freq.get(t) || 0;
    const avg = total / Math.sqrt(tokens.length);
    const posBonus = sentences.indexOf(s) < 3 ? 1.15 : 1;
    return avg * posBonus;
  };
  const ranked = sentences.map((s, i) => ({ s, i, score: scoreSentence(s) })).sort((a, b) => b.score - a.score);
  return { sentences, freq, terms: topTerms, ranked };
}

function findDefinitions(sentences) {
  const defs = [];
  const badStart = /^(it|this|that|there|these|those|they|he|she|we|you|i|which|what|who|one|some|many|each|all|such|here|then|now|his|her|its|our|their|your|my)\b/i;
  for (const sentence of sentences) {
    const m =
      sentence.match(/^(.{2,64}?)\s+(?:is|are)\s+(?:(?:a|an|the)\s+|(?:defined|known|referred to)\s+as\s+|called\s+)?(.{15,})$/i) ||
      sentence.match(/^(.{2,64}?)\s+(?:refers to|means|describes|is defined as|can be defined as)\s+(.{15,})$/i);
    if (!m) continue;
    let term = m[1].trim().replace(/^(the|a|an)\s+/i, '');
    if (!term || badStart.test(term)) continue;
    if (term.split(/\s+/).length > 5) continue;
    if (m[0].length - term.length < 25) continue;
    if (term.split(/\s+/).some((w) => ['that', 'which', 'who', 'because', 'when', 'while', 'if', 'and', 'or'].includes(w.toLowerCase()))) continue;
    defs.push({ term, sentence, key: term.toLowerCase() });
  }
  return defs;
}

// ---------- Formulas: library plus careful parsing of formulas in the text ----------

const FORMULA_LIB = [
  { id: 'newton2', name: "Newton's second law", re: /\bF\s*=\s*m\s*(?:[·*×]\s*)?a\b/i, expr: 'F = m * a', units: { F: 'N', m: 'kg', a: 'm/s²' } },
  { id: 'weight', name: 'weight', re: /\bW\s*=\s*m\s*(?:[·*×]\s*)?g\b/i, expr: 'W = m * g', units: { W: 'N', m: 'kg', g: 'm/s²' } },
  { id: 'kin1', name: 'first equation of motion', re: /\bv\s*=\s*u\s*\+\s*a\s*(?:[·*×]\s*)?t\b/i, expr: 'v = u + a * t', units: { v: 'm/s', u: 'm/s', a: 'm/s²', t: 's' } },
  { id: 'kin2', name: 'second equation of motion', re: /\bs\s*=\s*u\s*(?:[·*×]\s*)?t\s*\+\s*(?:1\s*\/\s*2|½|0?\.5)\s*(?:[·*×]\s*)?a\s*(?:[·*×]\s*)?t\s*(?:\^\s*2|²)/i, expr: 's = u * t + 0.5 * a * t^2', units: { s: 'm', u: 'm/s', t: 's', a: 'm/s²' } },
  { id: 'kin3', name: 'third equation of motion', re: /\bv\s*(?:\^\s*2|²)\s*=\s*u\s*(?:\^\s*2|²)\s*\+\s*2\s*(?:[·*×]\s*)?a\s*(?:[·*×]\s*)?s\b/i, expr: 'v^2 = u^2 + 2 * a * s', units: { v: 'm/s', u: 'm/s', a: 'm/s²', s: 'm' } },
  { id: 'stress', name: 'normal stress', re: /(?:σ|sigma)\s*=\s*F\s*\/\s*A\b/i, expr: 'sigma = F / A', units: { sigma: 'Pa', F: 'N', A: 'm²' } },
  { id: 'strain', name: 'strain', re: /(?:ε|epsilon)\s*=\s*(?:ΔL|dL)\s*\/\s*L\b/i, expr: 'epsilon = deltaL / L', units: { epsilon: '', deltaL: 'm', L: 'm' } },
  { id: 'youngs', name: "Young's modulus", re: /\bE\s*=\s*(?:σ|sigma)\s*\/\s*(?:ε|epsilon)(?![A-Za-z])/i, expr: 'E = sigma / epsilon', units: { E: 'Pa' } },
  { id: 'density', name: 'density', re: /(?:ρ|rho)\s*=\s*m\s*\/\s*V\b|density\s*=\s*mass\s*\/\s*volume/i, expr: 'rho = m / V', units: { rho: 'kg/m³', m: 'kg', V: 'm³' } },
  { id: 'work', name: 'work done', re: /\bW\s*=\s*F\s*(?:[·*×]\s*)?d\b/i, expr: 'W = F * d', units: { W: 'J', F: 'N', d: 'm' } },
  { id: 'power', name: 'power', re: /\bP\s*=\s*W\s*\/\s*t\b/i, expr: 'P = W / t', units: { P: 'W', W: 'J', t: 's' } },
  { id: 'ohm', name: "Ohm's law", re: /\bV\s*=\s*I\s*(?:[·*×]\s*)?R\b/i, expr: 'V = I * R', units: { V: 'V', I: 'A', R: 'Ω' } },
  { id: 'elecPower', name: 'electrical power', re: /\bP\s*=\s*V\s*(?:[·*×]\s*)?I\b/i, expr: 'P = V * I', units: { P: 'W', V: 'V', I: 'A' } },
  { id: 'circleArea', name: 'area of a circle', re: /\bA\s*=\s*(?:π|pi)\s*(?:[·*×]\s*)?r\s*(?:\^\s*2|²)/i, expr: 'A = pi * r^2', units: { A: 'm²', r: 'm' } },
  { id: 'triArea', name: 'area of a triangle', re: /\bA\s*=\s*(?:1\s*\/\s*2|½|0?\.5)\s*(?:[·*×]\s*)?b\s*(?:[·*×]\s*)?h\b/i, expr: 'A = 0.5 * b * h', units: { A: 'm²', b: 'm', h: 'm' } },
  { id: 'heat', name: 'heat energy equation', re: /\bQ\s*=\s*m\s*(?:[·*×]\s*)?c\s*(?:[·*×]\s*)?(?:ΔT|dT)\b/i, expr: 'Q = m * c * deltaT', units: { Q: 'J', m: 'kg', c: 'J/(kg·K)', deltaT: 'K' } },
  { id: 'moment', name: 'moment of a force', re: /\bM\s*=\s*F\s*(?:[·*×]\s*)?d\b/i, expr: 'M = F * d', units: { M: 'N·m', F: 'N', d: 'm' } },
  { id: 'speed', name: 'average speed', re: /\bv\s*=\s*(?:s|d)\s*\/\s*t\b/i, expr: 'v = s / t', units: { v: 'm/s', s: 'm', t: 's' } },
  { id: 'pressure', name: 'pressure', re: /\b[Pp]\s*=\s*F\s*\/\s*A\b/i, expr: 'P = F / A', units: { P: 'Pa', F: 'N', A: 'm²' } },
  { id: 'momentum', name: 'linear momentum', re: /\bp\s*=\s*m\s*(?:[·*×]\s*)?v\b/i, expr: 'p = m * v', units: { p: 'kg·m/s', m: 'kg', v: 'm/s' } },
  { id: 'hooke', name: "Hooke's law", re: /\bF\s*=\s*k\s*(?:[·*×]\s*)?(?:x|ΔL|Δx)\b/i, expr: 'F = k * x', units: { F: 'N', k: 'N/m', x: 'm' } },
  { id: 'discharge', name: 'discharge (flow rate)', re: /\bQ\s*=\s*A\s*(?:[·*×]\s*)?v\b/i, expr: 'Q = A * v', units: { Q: 'm³/s', A: 'm²', v: 'm/s' } },
  { id: 'gravPE', name: 'gravitational potential energy', re: /\bE\s*=\s*m\s*(?:[·*×]\s*)?g\s*(?:[·*×]\s*)?h\b/i, expr: 'E = m * g * h', units: { E: 'J', m: 'kg', g: 'm/s²', h: 'm' } },
  { id: 'kinetic', name: 'kinetic energy', re: /\b(?:KE|E\s*_?k|E_k)\s*=\s*(?:1\s*\/\s*2|½|0?\.5)\s*(?:[·*×]\s*)?m\s*(?:[·*×]\s*)?v\s*(?:\^\s*2|²)/i, expr: 'KE = 0.5 * m * v^2', units: { KE: 'J', m: 'kg', v: 'm/s' } },
  { id: 'accel', name: 'acceleration', re: /\ba\s*=\s*(?:Δv|dv)\s*\/\s*t\b/i, expr: 'a = dv / t', units: { a: 'm/s²', dv: 'm/s', t: 's' } }
];

function tokenizeFormula(expr) {
  const t = String(expr)
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/½/g, '0.5')
    .replace(/[×·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/[−–—]/g, '-')
    .replace(/π/g, 'pi')
    .replace(/σ/g, 'sigma')
    .replace(/ε/g, 'epsilon')
    .replace(/ρ/g, 'rho')
    .replace(/ΔT/g, 'deltaT')
    .replace(/ΔL/g, 'deltaL');
  const out = [];
  let i = 0;
  while (i < t.length) {
    const c = t[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < t.length && /[0-9.]/.test(t[j])) j++;
      const s = t.slice(i, j);
      if ((s.match(/\./g) || []).length > 1) return null;
      out.push({ t: 'num', v: Number(s) });
      i = j;
      continue;
    }
    if (/[A-Za-zΔσερ]/.test(c)) {
      let j = i;
      while (j < t.length && /[A-Za-zΔσερ0-9_]/.test(t[j])) j++;
      const s = t.slice(i, j);
      const ok = s === 'pi' || NAMED_VARS.has(s) || /^[A-Za-zΔσερ][0-9]*$/.test(s);
      if (!ok) return null;
      out.push({ t: 'id', v: s });
      i = j;
      continue;
    }
    if ('+-*/^()'.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
      continue;
    }
    return null;
  }
  return out;
}

function parseFormulaAst(expr) {
  const tokens = tokenizeFormula(expr);
  if (!tokens || !tokens.length) return null;
  let pos = 0;
  const peek = () => tokens[pos];
  function parseExpr() {
    let left = parseTerm();
    while (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = tokens[pos++].v;
      const right = parseTerm();
      left = { type: op === '+' ? 'add' : 'sub', left, right };
    }
    return left;
  }
  function parseTerm() {
    let left = parseUnary();
    while (true) {
      const p = peek();
      if (p && p.t === 'op' && (p.v === '*' || p.v === '/')) {
        pos++;
        const right = parseUnary();
        left = { type: p.v === '*' ? 'mul' : 'div', left, right };
        continue;
      }
      if (p && (p.t === 'num' || p.t === 'id' || (p.t === 'op' && p.v === '('))) {
        const right = parseUnary();
        left = { type: 'mul', left, right };
        continue;
      }
      break;
    }
    return left;
  }
  function parseUnary() {
    const p = peek();
    if (p && p.t === 'op' && (p.v === '-' || p.v === '+')) {
      pos++;
      const inner = parseUnary();
      return p.v === '-' ? { type: 'neg', inner } : inner;
    }
    return parsePower();
  }
  function parsePower() {
    const base = parsePrimary();
    const p = peek();
    if (p && p.t === 'op' && p.v === '^') {
      pos++;
      const exp = parseUnary();
      return { type: 'pow', base, exp };
    }
    return base;
  }
  function parsePrimary() {
    const p = tokens[pos];
    if (!p) throw new Error('unexpected end');
    if (p.t === 'num') {
      pos++;
      return { type: 'num', v: p.v };
    }
    if (p.t === 'id') {
      pos++;
      if (p.v === 'pi') return { type: 'num', v: Math.PI };
      return { type: 'var', name: p.v };
    }
    if (p.t === 'op' && p.v === '(') {
      pos++;
      const e = parseExpr();
      if (!peek() || peek().v !== ')') throw new Error('missing bracket');
      pos++;
      return e;
    }
    throw new Error('unexpected token');
  }
  try {
    const ast = parseExpr();
    if (pos !== tokens.length) return null;
    return ast;
  } catch {
    return null;
  }
}

function astVars(ast, set = new Set()) {
  if (!ast) return set;
  if (ast.type === 'var') set.add(ast.name);
  if (ast.left) astVars(ast.left, set);
  if (ast.right) astVars(ast.right, set);
  if (ast.base) astVars(ast.base, set);
  if (ast.exp) astVars(ast.exp, set);
  if (ast.inner) astVars(ast.inner, set);
  return set;
}

function evalAst(ast, env) {
  switch (ast.type) {
    case 'num':
      return ast.v;
    case 'var':
      return env[ast.name];
    case 'neg':
      return -evalAst(ast.inner, env);
    case 'add':
      return evalAst(ast.left, env) + evalAst(ast.right, env);
    case 'sub':
      return evalAst(ast.left, env) - evalAst(ast.right, env);
    case 'mul':
      return evalAst(ast.left, env) * evalAst(ast.right, env);
    case 'div':
      return evalAst(ast.left, env) / evalAst(ast.right, env);
    case 'pow':
      return Math.pow(evalAst(ast.base, env), evalAst(ast.exp, env));
    default:
      return NaN;
  }
}

// Turn an "A = B" string into a checked formula object.
function prettyFormula(expr) {
  return String(expr || '')
    .replace(/\bsigma\b/g, 'σ')
    .replace(/\bepsilon\b/g, 'ε')
    .replace(/\brho\b/g, 'ρ')
    .replace(/\bKE\b/g, 'E_k')
    .replace(/deltaT/g, 'ΔT')
    .replace(/deltaL/g, 'ΔL')
    .replace(/\bpi\b/g, 'π')
    .replace(/\s*\*\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function formulaSignature(f) {
  return `${f.lhsVar}|${[...f.vars].sort().join(',')}`;
}

function makeFormula({ id, name, raw, expr, units = {}, source = '' }) {
  const parts = String(expr).split('=');
  if (parts.length !== 2) return null;
  const lhsAst = parseFormulaAst(parts[0]);
  const rhsAst = parseFormulaAst(parts[1]);
  if (!lhsAst || !rhsAst) return null;
  let lhsVar = '';
  if (lhsAst.type === 'var') lhsVar = lhsAst.name;
  else if (lhsAst.type === 'pow' && lhsAst.base && lhsAst.base.type === 'var') lhsVar = lhsAst.base.name;
  else return null;
  const allVars = new Set([...astVars(lhsAst), ...astVars(rhsAst)]);
  if (allVars.size < 2) return null;
  const inputs = [...astVars(rhsAst)].filter((v) => v !== lhsVar);
  if (!inputs.length) return null;
  return { id, name, raw: prettyFormula(raw || expr), expr, lhsAst, rhsAst, lhsVar, vars: [...allVars], inputs, units, source };
}

function extractFormulas(text, sentences) {
  const found = [];
  const ids = new Set();
  for (const entry of FORMULA_LIB) {
    if (!entry.re.test(text)) continue;
    const f = makeFormula({ id: entry.id, name: entry.name, expr: entry.expr, units: entry.units });
    if (!f) continue;
    const src = sentences.find((s) => entry.re.test(s)) || '';
    f.source = src || `Formula from your material: ${entry.expr}.`;
    f.raw = prettyFormula(entry.expr);
    found.push(f);
    ids.add(entry.id);
  }
  // Read simple formulas written in the material, e.g. "A = l w" or "Q = mcΔT".
  const eqRe = /(?:^|[\s(])([A-Za-zΔσερ][A-Za-z0-9_Δσερ]{0,3})\s*=\s*([A-Za-z0-9Δσερπ +\-*/^().²½·×÷]{2,40})(?=[\s.,;)]|$)/g;
  for (const sentence of sentences) {
    let m;
    eqRe.lastIndex = 0;
    while ((m = eqRe.exec(sentence))) {
      const lhs = m[1];
      const rhs = m[2].trim();
      if (!/[A-Za-zΔσερ]/.test(rhs)) continue;
      if (!/[=]/.test(m[0])) continue;
      if (/^\d/.test(lhs)) continue;
      const expr = `${lhs} = ${rhs}`;
      const key = normText(expr);
      if (ids.has(key)) continue;
      if (found.some((f) => normText(f.expr) === key)) continue;
      // Skip a formula already covered by the library with the same left side and variables.
      const f = makeFormula({ id: `text-${key.replace(/\s+/g, '-')}`, name: `the relationship ${expr}`, expr, units: {}, source: sentence });
      if (!f) continue;
      // A formula already stored with the same subject and variables is the same relation.
      if (found.some((g) => formulaSignature(g) === formulaSignature(f))) continue;
      found.push(f);
      ids.add(f.id);
    }
  }
  return found;
}

// ---------- Build the knowledge base ----------

function chunkSentences(sentences, size) {
  const out = [];
  for (let i = 0; i < sentences.length; i += size) out.push(sentences.slice(i, i + size));
  return out;
}

const KNOWLEDGE_VERSION = 6;

function buildKnowledge(text, opts = {}) {
  const raw = String(text || '');
  const info = analyzeMaterial(raw);
  const analysis = analyzeText(raw);
  const sentences = analysis.sentences;
  const defs = findDefinitions(sentences).filter((d) => d.term.length >= 3);

  // Organise the document into topics and subtopics.
  let sections = (info.sections || []).filter((s) => s && s.text && s.text.trim().length >= 30);
  if (!sections.length) sections = [{ title: 'Main content', text: raw }];
  let topics = sections
    .map((s, idx) => ({
      index: idx,
      title: String(s.title || `Section ${idx + 1}`).replace(/^#+\s*/, '').slice(0, 90),
      text: s.text,
      sentences: splitSentences(s.text)
    }))
    .filter((t) => t.sentences.length > 0);
  if (topics.length === 1 && sentences.length >= 12) {
    // One long block: split into study units named after their main terms.
    const groups = chunkSentences(sentences, Math.max(6, Math.ceil(sentences.length / 5)));
    if (groups.length >= 2) {
      topics = groups.map((g, idx) => {
        const chunkText = g.join(' ');
        const top = analysis.terms
          .filter((t) => mentions(chunkText, t.term) && !NON_TERM.has(t.term.toLowerCase()))
          .slice(0, 2)
          .map((t) => t.term.replace(/^./, (c) => c.toUpperCase()));
        return {
          index: idx,
          title: top.length ? `Topic: ${top.join(' and ')}` : `Topic ${idx + 1}`,
          text: g.join(' '),
          sentences: g
        };
      });
    }
  }
  // Which topic does each sentence belong to?
  const sentenceTopic = new Map();
  for (const topic of topics) {
    for (const s of topic.sentences) if (!sentenceTopic.has(s)) sentenceTopic.set(s, topic.index);
  }
  for (const s of sentences) {
    if (sentenceTopic.has(s)) continue;
    const owner = topics.find((t) => mentions(t.text, s.slice(0, 20)));
    sentenceTopic.set(s, owner ? owner.index : 0);
  }

  // Attach terms to topics.
  for (const t of analysis.terms) {
    let best = { idx: -1, hits: 0 };
    for (const topic of topics) {
      const hits = topic.sentences.filter((s) => mentions(s, t.term)).length;
      if (hits > best.hits) best = { idx: topic.index, hits };
    }
    t.topic = best.idx >= 0 ? best.idx : 0;
  }
  for (const topic of topics) {
    topic.terms = analysis.terms.filter((t) => t.topic === topic.index && mentions(topic.text, t.term)).slice(0, 12);
    topic.sentences = topic.sentences.length ? topic.sentences : [];
  }

  const formulas = extractFormulas(raw, sentences);
  for (const f of formulas) {
    const src = f.source || sentences.find((s) => f.raw && mentions(s, f.lhsVar)) || '';
    f.topic = src && sentenceTopic.has(src) ? sentenceTopic.get(src) : 0;
  }

  const PRINCIPLE_RE = /\b(principle|law|theorem|rule|postulate|axiom|conservation|relationship|proportional|proportionality|equation of)\b/i;
  const APPLICATION_RE = /\b(used to|used in|is used|are used|applies|applied|application|in practice|for example|such as|serves to|purpose|engineer|design|construct|measure|test|procedure|field|industry)\b/i;
  const numberRe = /(?<![\w.])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?:\s*(%|percent))?/;

  const principles = [];
  const applications = [];
  const explanations = [];
  const numericalExamples = [];
  for (const s of sentences) {
    const topic = sentenceTopic.get(s) ?? 0;
    if (PRINCIPLE_RE.test(s)) principles.push({ sentence: s, topic });
    if (APPLICATION_RE.test(s)) applications.push({ sentence: s, topic });
    if (EXPLAIN_RE.test(s)) explanations.push({ sentence: s, topic });
    if (numberRe.test(s) && !/\b(figure|fig|table|chapter|unit|slide|page|section|equation|eq|model|week|part|no|level|year|grade|figure)\s*\.?\s*$/i.test(s.slice(0, 30))) {
      numericalExamples.push({ sentence: s, topic });
    }
  }

  // Grounded study areas an examiner would ask about.
  const examAreas = [];
  for (const topic of topics.slice(0, 12)) {
    examAreas.push({ topic: topic.index, area: `Concepts and processes in ${topic.title}`, terms: topic.terms.slice(0, 4).map((t) => t.term) });
  }
  for (const f of formulas.slice(0, 10)) {
    examAreas.push({ topic: f.topic, area: `Calculation and formula application: ${f.name} (${f.raw})`, formula: f.id });
  }
  for (const d of defs.slice(0, 12)) {
    examAreas.push({ topic: sentenceTopic.get(d.sentence) ?? 0, area: `Definition and explanation of ${d.term}`, term: d.term });
  }

  return {
    version: KNOWLEDGE_VERSION,
    materialId: opts.materialId || null,
    subject: info.subject || 'general academic subject',
    level: info.level || 'undergraduate',
    wordCount: info.wordCount || 0,
    hasFormulas: !!info.hasFormulas || formulas.length > 0,
    topics,
    sentences,
    terms: analysis.terms,
    definitions: defs,
    formulas,
    principles,
    applications,
    explanations,
    numericalExamples,
    examAreas,
    sentenceTopic: Object.fromEntries(sentenceTopic)
  };
}

// ---------- Persistent knowledge base and question history ----------

function fingerprint(text) {
  return crypto.createHash('sha1').update(String(text || '')).digest('hex');
}

function dbSafe() {
  try {
    const { db } = require('./db');
    return db;
  } catch {
    return null;
  }
}

function getKnowledge(materialId, text, userId = null) {
  const fp = fingerprint(text);
  const db = dbSafe();
  if (db && materialId) {
    try {
      const row = db.prepare('SELECT fingerprint, data FROM material_knowledge WHERE material_id = ?').get(materialId);
      if (row && row.fingerprint === fp) {
        const data = JSON.parse(row.data);
        // Rebuild when the knowledge-base format has changed.
        if (data.version === KNOWLEDGE_VERSION) {
          data.materialId = materialId;
          if (userId) data.userId = userId;
          return data;
        }
      }
    } catch {
      /* fall through and build again */
    }
  }
  const kb = buildKnowledge(text, { materialId });
  kb.fingerprint = fp;
  if (userId) kb.userId = userId;
  if (db && materialId) {
    try {
      const now = new Date().toISOString();
      db.prepare(
        'INSERT INTO material_knowledge (material_id, fingerprint, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(material_id) DO UPDATE SET fingerprint = excluded.fingerprint, data = excluded.data, updated_at = excluded.updated_at'
      ).run(materialId, fp, JSON.stringify(kb), now);
    } catch {
      /* knowledge still usable without cache */
    }
  }
  return kb;
}

// Previously asked questions for this user and material: used to avoid repeats.
function getHistory(materialId, userId) {
  const db = dbSafe();
  if (!db || !materialId) return [];
  try {
    if (userId) {
      return db
        .prepare(
          'SELECT q.prompt, q.concept FROM questions q JOIN quizzes z ON z.id = q.quiz_id WHERE z.user_id = ? AND z.material_id = ? ORDER BY z.id DESC, q.id ASC LIMIT 400'
        )
        .all(userId, materialId);
    }
    return db
      .prepare('SELECT q.prompt, q.concept FROM questions q JOIN quizzes z ON z.id = q.quiz_id WHERE z.material_id = ? ORDER BY z.id DESC, q.id ASC LIMIT 400')
      .all(materialId);
  } catch {
    return [];
  }
}

function recordBank(materialId, questions, difficulty = '') {
  const db = dbSafe();
  if (!db || !materialId || !Array.isArray(questions)) return;
  try {
    const stmt = db.prepare(
      'INSERT OR IGNORE INTO question_bank (material_id, type, difficulty, prompt_key, concept, prompt, answer, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const now = new Date().toISOString();
    for (const q of questions) {
      const key = normText(q.prompt);
      if (!key) continue;
      stmt.run(materialId, q.type || '', difficulty || '', key, q.concept || '', q.prompt || '', String(q.answer ?? ''), q.source || '', now);
    }
  } catch {
    /* the quiz itself is saved by the route */
  }
}

// ---------- Numeric question generation with checked arithmetic ----------

function label(sym) {
  return SYMBOL_LABEL[sym] || sym;
}

function roundSig(x, sig = 3) {
  if (!Number.isFinite(x) || x === 0) return 0;
  const mag = Math.floor(Math.log10(Math.abs(x)));
  const factor = Math.pow(10, sig - 1 - mag);
  return Math.round(x * factor) / factor;
}

function fmtNum(x, digits = 4) {
  if (!Number.isFinite(x)) return '';
  if (x === 0) return '0';
  const a = Math.abs(x);
  if (a >= 1e6 || a < 1e-4) return x.toExponential(Math.max(1, digits - 1)).replace(/e\+?/, ' × 10^');
  const r = roundSig(x, digits);
  return String(r);
}

const VALUE_POOL = {
  g: [9.81],
  c: [4186],
  t: [2, 4, 5, 8, 10, 12, 15, 20, 25],
  m: [2, 4, 5, 8, 10, 12, 20, 25, 40],
  a: [2, 2.5, 3, 4, 5, 6, 7.5, 9.5],
  u: [2, 4, 5, 6, 8, 10, 12, 15, 20],
  v: [3, 5, 6, 8, 10, 12, 15, 20, 25],
  A: [0.5, 1, 2, 4, 5, 8, 10],
  d: [2, 3, 4, 5, 6, 8, 10, 12],
  L: [1, 2, 3, 4, 5, 6, 8, 10],
  s: [5, 10, 15, 20, 25, 30, 40, 50],
  V: [2, 3, 4, 5, 6, 9, 12, 24],
  I: [0.5, 1, 2, 3, 4, 5, 8, 10],
  R: [2, 4, 5, 10, 20, 50, 100],
  P: [10, 20, 50, 100, 250, 500, 1000],
  F: [10, 20, 50, 100, 250, 500, 1000, 2500],
  W: [50, 100, 200, 500, 1000, 2000],
  Q: [100, 500, 1000, 2500, 5000],
  E: [100, 500, 1000, 5000],
  k: [50, 100, 200, 400, 800, 1000],
  h: [2, 3, 4, 5, 8, 10, 12],
  b: [2, 4, 5, 6, 8, 10, 12],
  r: [1, 2, 3, 4, 5, 7, 10],
  x: [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2],
  p: [2, 4, 5, 8, 10, 12, 20],
  V0: [1, 2, 3, 5]
};

function pickValue(sym, simple) {
  if (sym === 'g') return 9.81;
  if (sym === 'c') return 4186;
  const pool = VALUE_POOL[sym] || [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50];
  let v = pool[Math.floor(Math.random() * pool.length)];
  if (!simple) v = Math.round(v * (0.75 + Math.random() * 0.5) * 100) / 100;
  return v;
}

function unitOf(f, sym) {
  const u = f.units?.[sym];
  return u === undefined ? null : u;
}

function withUnit(value, unit) {
  return unit ? `${fmtNum(value)} ${unit}` : fmtNum(value);
}

function solveFor(ast, target, env) {
  if (!ast || !astVars(ast).has(target)) return null;
  const f = (x) => evalAst(ast, { ...env, [target]: x });
  const samples = [0];
  for (let e = -4; e <= 8; e += 0.125) samples.push(Math.pow(10, e));
  for (const neg of [false, true]) {
    const list = samples.map((x) => (neg ? -x : x));
    let prevX = list[0];
    let prevY = f(prevX);
    for (let i = 1; i < list.length; i++) {
      const x = list[i];
      const y = f(x);
      if (!Number.isFinite(y)) {
        prevX = x;
        prevY = y;
        continue;
      }
      if (Number.isFinite(prevY) && (y === 0 || prevY * y < 0)) {
        let a = prevX;
        let b = x;
        let ya = prevY;
        for (let k = 0; k < 100; k++) {
          const m = (a + b) / 2;
          const ym = f(m);
          if (!Number.isFinite(ym)) break;
          if (Math.abs(ym) < 1e-12 * Math.max(1, Math.abs(b)) || Math.abs(b - a) < 1e-13 * Math.max(1, Math.abs(a))) return m;
          if (ya * ym <= 0) b = m;
          else {
            a = m;
            ya = ym;
          }
        }
        return (a + b) / 2;
      }
      prevX = x;
      prevY = y;
    }
  }
  return null;
}

// Check that a value satisfies the formula. This makes sure every numeric
// answer in the engine is verified by calculation.
function satisfies(f, values) {
  try {
    const lhs = evalAst(f.lhsAst, values);
    const rhs = evalAst(f.rhsAst, values);
    if (!Number.isFinite(lhs) || !Number.isFinite(rhs)) return false;
    return Math.abs(lhs - rhs) <= Math.max(1e-6, Math.abs(lhs) * 1e-4);
  } catch {
    return false;
  }
}

function unitConversion(f, sym, values, simple) {
  const unit = unitOf(f, sym);
  if (!unit) return null;
  const alt = ALT_UNITS[unit];
  if (!alt) return null;
  // Give the value in the alternative unit; the student converts it first.
  const base = values[sym];
  const altVal = roundSig(base / alt.factor, simple ? 2 : 3);
  if (!Number.isFinite(altVal) || altVal === 0) return null;
  const converted = altVal * alt.factor;
  return { unit, altUnit: alt.unit, altVal, converted, factor: alt.factor };
}

const ALT_UNITS = {
  N: { unit: 'kN', factor: 1000 },
  Pa: { unit: 'kPa', factor: 1000 },
  kPa: { unit: 'MPa', factor: 1000 },
  m: { unit: 'mm', factor: 0.001 },
  'm²': { unit: 'mm²', factor: 1e-6 },
  kg: { unit: 'g', factor: 0.001 },
  s: { unit: 'min', factor: 60 },
  'm/s': { unit: 'km/h', factor: 1 / 3.6 },
  J: { unit: 'kJ', factor: 1000 },
  W: { unit: 'kW', factor: 1000 },
  'N·m': { unit: 'kN·m', factor: 1000 },
  'm³': { unit: 'L', factor: 0.001 }
};

function explanationForFormula(f, target, env, answer, working) {
  const unit = unitOf(f, target) || '';
  const lines = [];
  lines.push(`**Correct answer:** ${withUnit(answer, unit)}`);
  lines.push(`**Formula from your material:** ${f.raw}`);
  lines.push('**Step-by-step solution:**');
  working.forEach((w, i) => lines.push(`${i + 1}. ${w}`));
  lines.push(`**Check:** The value satisfies ${f.raw} when substituted back into the equation.`);
  lines.push(`**Key concept:** ${f.name}. Keep units consistent, show the rearranged formula, and round only at the final step.`);
  return lines.join('\n');
}

function numericCandidates(kb, level) {
  const out = [];
  const formulas = kb.formulas || [];
  const simple = level === 'easy';

  for (const f of formulas) {
    // Direct calculation for the subject of the formula.
    if (level === 'easy' || level === 'intermediate') {
      const env = {};
      for (const v of f.inputs) env[v] = pickValue(v, simple);
      let answer;
      try {
        answer = evalAst(f.rhsAst, env);
      } catch {
        answer = NaN;
      }
      if (!Number.isFinite(answer) || answer <= 0) continue;
      const check = { ...env, [f.lhsVar]: answer };
      if (!satisfies(f, check)) continue;
      const given = f.inputs.map((v) => `${label(v)} = ${withUnit(env[v], unitOf(f, v))}`).join(', ');
      const rounded = roundSig(answer, level === 'easy' ? 3 : 4);
      const unit = unitOf(f, f.lhsVar) || '';
      const working = [
        `Write the formula: ${f.raw}`,
        `Substitute the values: ${f.inputs.map((v) => `${label(v)} = ${withUnit(env[v], unitOf(f, v))}`).join(', ')}`,
        `Substitute into ${f.raw} and calculate.`,
        `Calculate: ${label(f.lhsVar)} = ${withUnit(answer, unit)}`,
        level === 'easy' ? 'State the answer with its unit.' : `Round to 3 significant figures: ${withUnit(roundSig(answer, 3), unit)}`
      ];
      const prompt = `Using the formula ${f.raw} from your material, ${given}. Calculate ${label(f.lhsVar)}. Show your working${level === 'easy' ? '' : ' and give your answer to 3 significant figures'}.`;
      out.push({
        type: 'numerical',
        prompt,
        answer: String(rounded),
        tolerance: Math.max(Math.abs(answer) * 0.01, 1e-9),
        points: 2,
        explanation: explanationForFormula(f, f.lhsVar, env, answer, working),
        concept: `calc:${f.id}:${f.lhsVar}`,
        source: f.source,
        __difficulty: level,
        __topic: f.topic ?? 0,
        __formula: f.id
      });
    }

    // Rearrange the formula to make another variable the subject.
    if (level === 'difficult' || level === 'expert') {
      const targets = f.inputs.filter((v) => v !== f.lhsVar);
      for (const target of targets.slice(0, 2)) {
        // The subject of the formula is given too, so the student must rearrange it.
        const env = { [f.lhsVar]: pickValue(f.lhsVar, false) };
        for (const v of f.inputs) if (v !== target) env[v] = pickValue(v, false);
        const g = (x) => evalAst(f.lhsAst, { ...env, [target]: x }) - evalAst(f.rhsAst, { ...env, [target]: x });
        let answer = null;
        for (const guess of [1, 2, 5, 10, 25, 100]) {
          answer = solveForBisect(g, guess);
          if (answer !== null && Number.isFinite(answer) && answer > 0) break;
        }
        if (answer === null || !Number.isFinite(answer) || answer <= 0) continue;
        const check = { ...env, [target]: answer };
        if (!satisfies(f, check)) continue;
        const given = [...f.inputs.filter((v) => v !== target), f.lhsVar].map((v) => `${label(v)} = ${withUnit(check[v], unitOf(f, v))}`).join(', ');
        const unit = unitOf(f, target) || '';
        const working = [
          `Write the formula: ${f.raw}`,
          `Make ${label(target)} the subject by rearranging the formula.`,
          `Substitute the given values: ${f.inputs.map((v) => `${label(v)} = ${withUnit(check[v], unitOf(f, v))}`).join(', ')} and ${label(f.lhsVar)} = ${withUnit(check[f.lhsVar], unitOf(f, f.lhsVar))}`,
          `Calculate: ${label(target)} = ${withUnit(answer, unit)}`,
          `Round to 3 significant figures: ${withUnit(roundSig(answer, 3), unit)}`
        ];
        const rounded = roundSig(answer, 4);
        out.push({
          type: 'numerical',
          prompt: `A student must determine ${label(target)} using the formula ${f.raw} from the material. Given ${given}, rearrange the formula and calculate ${label(target)}. Show each step and give your answer to 3 significant figures.`,
          answer: String(rounded),
          tolerance: Math.max(Math.abs(answer) * 0.01, 1e-9),
          points: 2,
          explanation: explanationForFormula(f, target, check, answer, working),
          concept: `calc:${f.id}:${target}`,
          source: f.source,
          __difficulty: level,
          __topic: f.topic ?? 0,
          __formula: f.id
        });
      }
    }
  }

  // Expert: multi-step chain of two formulas that share a quantity.
  if (level === 'expert') {
    for (const f1 of formulas) {
      for (const f2 of formulas) {
        if (f1.id === f2.id) continue;
        const shared = f1.lhsVar;
        if (!f2.inputs.includes(shared)) continue;
        const u1 = unitOf(f1, shared);
        const u2 = unitOf(f2, shared);
        if (u1 && u2 && u1 !== u2) continue;
        if (f2.lhsVar === shared) continue;
        // Two different values for the same symbol would make the question ambiguous.
        if (f1.inputs.some((v) => v !== shared && f2.inputs.includes(v))) continue;
        const env1 = {};
        for (const v of f1.inputs) env1[v] = pickValue(v, false);
        let mid;
        try {
          mid = evalAst(f1.rhsAst, env1);
        } catch {
          continue;
        }
        if (!Number.isFinite(mid) || mid <= 0) continue;
        if (!satisfies(f1, { ...env1, [shared]: mid })) continue;
        const target = f2.lhsVar;
        const env2 = { [shared]: mid };
        for (const v of f2.inputs) if (v !== shared) env2[v] = pickValue(v, false);
        let answer;
        try {
          answer = evalAst(f2.rhsAst, env2);
          // Allow a formula whose subject is not isolated: solve it.
          if (!Number.isFinite(answer)) continue;
        } catch {
          continue;
        }
        if (!Number.isFinite(answer) || answer <= 0) continue;
        if (!satisfies(f2, { ...env2, [target]: answer })) continue;
        const given1 = f1.inputs.map((v) => `${label(v)} = ${withUnit(env1[v], unitOf(f1, v))}`).join(', ');
        const given2 = f2.inputs
          .filter((v) => v !== shared)
          .map((v) => `${label(v)} = ${withUnit(env2[v], unitOf(f2, v))}`)
          .join(', ');
        const unit = unitOf(f2, target) || '';
        const working = [
          `Step 1: use ${f1.raw} with ${given1}.`,
          `${label(shared)} = ${withUnit(mid, u1)}`,
          `Step 2: use ${f2.raw}${given2 ? ` with ${given2}` : ''} and ${label(shared)} = ${withUnit(mid, u2)}.`,
          `${label(target)} = ${withUnit(answer, unit)}`,
          `Round to 3 significant figures: ${withUnit(roundSig(answer, 3), unit)}`
        ];
        const rounded = roundSig(answer, 4);
        out.push({
          type: 'numerical',
          prompt: `A multi-step problem uses two relations from your material: ${f1.raw} and ${f2.raw}. Given ${given1}${given2 ? ` and ${given2}` : ''}, determine ${label(target)}. Show all steps and give your answer to 3 significant figures.`,
          answer: String(rounded),
          tolerance: Math.max(Math.abs(answer) * 0.01, 1e-9),
          points: 2,
          explanation: explanationForFormula(f2, target, env2, answer, working),
          concept: `calc:${f1.id}:${f2.id}:${target}`,
          source: `${f1.source} ${f2.source}`.trim().slice(0, 600),
          __difficulty: level,
          __topic: f2.topic ?? 0,
          __formula: f2.id
        });
      }
    }
  }

  // Expert fallback: a unit conversion plus a rearranged formula.
  if (level === 'expert' && out.length < 4) {
    for (const f of formulas) {
      for (const sym of f.inputs) {
        const conv = unitConversion(f, sym, { [sym]: pickValue(sym, false) }, false);
        if (!conv) continue;
        const targets = f.inputs.filter((v) => v !== sym);
        for (const target of targets.slice(0, 1)) {
          const env = { [sym]: conv.converted, [f.lhsVar]: pickValue(f.lhsVar, false) };
          for (const v of f.inputs) if (v !== sym && v !== target) env[v] = pickValue(v, false);
          const g = (x) => evalAst(f.lhsAst, { ...env, [target]: x }) - evalAst(f.rhsAst, { ...env, [target]: x });
          let answer = null;
          for (const guess of [1, 2, 5, 10]) {
            answer = solveForBisect(g, guess);
            if (answer !== null && answer > 0) break;
          }
          if (answer === null || !Number.isFinite(answer) || answer <= 0) continue;
          const check = { ...env, [target]: answer };
          if (!satisfies(f, check)) continue;
          const unit = unitOf(f, target) || '';
          const givenParts = [f.lhsVar, ...f.inputs]
            .filter((v) => v !== target)
            .map((v) => (v === sym ? `${label(v)} = ${conv.altVal} ${conv.altUnit}` : `${label(v)} = ${withUnit(env[v], unitOf(f, v))}`));
          const working = [
            `Convert the given value: ${sym} = ${conv.altVal} ${conv.altUnit} = ${withUnit(conv.converted, conv.unit)}`,
            `Write the formula: ${f.raw}`,
            `Substitute the given values: ${givenParts.join(', ')}`,
            `Rearrange the formula for ${label(target)} and calculate: ${label(target)} = ${withUnit(answer, unit)}`,
            `Round to 3 significant figures: ${withUnit(roundSig(answer, 3), unit)}`
          ];
          out.push({
            type: 'numerical',
            prompt: `A student must determine ${label(target)} using the formula ${f.raw} from the material. Given ${givenParts.join(', ')}, convert ${label(sym)} to ${conv.unit} first, rearrange the formula if needed, and calculate ${label(target)}. Show all steps and give your answer to 3 significant figures.`,
            answer: String(roundSig(answer, 4)),
            tolerance: Math.max(Math.abs(answer) * 0.01, 1e-9),
            points: 2,
            explanation: explanationForFormula(f, target, check, answer, working),
            concept: `calc:${f.id}:${target}:convert`,
            source: f.source,
            __difficulty: level,
            __topic: f.topic ?? 0,
            __formula: f.id
          });
        }
      }
    }
  }

  return out;
}

function solveForBisect(g, hint) {
  const samples = [0];
  for (let e = -4; e <= 8; e += 0.125) samples.push(Math.pow(10, e));
  let start = Math.max(0, samples.findIndex((x) => x >= Math.min(hint || 0, 1)));
  for (let pass = 0; pass < 2; pass++) {
    const list = pass === 0 ? samples : samples.map((x) => x).reverse();
    let prevX = list[0];
    let prevY = g(prevX);
    for (let i = 1; i < list.length; i++) {
      const x = list[i];
      const y = g(x);
      if (!Number.isFinite(y)) {
        prevX = x;
        prevY = y;
        continue;
      }
      if (Number.isFinite(prevY) && (y === 0 || prevY * y < 0)) {
        let a = Math.min(prevX, x);
        let b = Math.max(prevX, x);
        let ya = g(a);
        for (let k = 0; k < 120; k++) {
          const m = (a + b) / 2;
          const ym = g(m);
          if (!Number.isFinite(ym)) break;
          if (Math.abs(ym) < 1e-12 * Math.max(1, Math.abs(b)) || Math.abs(b - a) < 1e-13 * Math.max(1, Math.abs(a))) return m;
          if (ya * ym <= 0) b = m;
          else {
            a = m;
            ya = ym;
          }
        }
        return (a + b) / 2;
      }
      prevX = x;
      prevY = y;
    }
  }
  return null;
}

// Standalone unit conversion questions from units that appear in the material.
const UNIT_FAMILIES = [
  { name: 'force', base: 'N', units: { N: 1, kN: 1e3, MN: 1e6 } },
  { name: 'length', base: 'm', units: { mm: 1e-3, cm: 1e-2, m: 1, km: 1e3 } },
  { name: 'area', base: 'm²', units: { 'mm²': 1e-6, 'cm²': 1e-4, 'm²': 1 } },
  { name: 'stress', base: 'Pa', units: { Pa: 1, kPa: 1e3, MPa: 1e6, GPa: 1e9, 'N/mm²': 1e6 } },
  { name: 'mass', base: 'kg', units: { g: 1e-3, kg: 1, t: 1e3 } },
  { name: 'time', base: 's', units: { s: 1, min: 60, h: 3600 } },
  { name: 'volume', base: 'm³', units: { mL: 1e-6, L: 1e-3, 'm³': 1 } },
  { name: 'energy', base: 'J', units: { J: 1, kJ: 1e3, MJ: 1e6 } },
  { name: 'power', base: 'W', units: { W: 1, kW: 1e3, MW: 1e6 } },
  { name: 'speed', base: 'm/s', units: { 'm/s': 1, 'km/h': 1 / 3.6 } },
  { name: 'moment', base: 'N·m', units: { 'N·m': 1, 'kN·m': 1e3 } },
  { name: 'density', base: 'kg/m³', units: { 'kg/m³': 1, 'g/cm³': 1000 } }
];

function detectedUnits(text) {
  const unitRe = /(?:N\/mm²|kg\/m³|g\/cm³|kN·m|N·m|km\/h|m\/s|MPa|kPa|GPa|mm²|cm²|m²|m³|kN|MN|mm|cm|km|mL|kJ|MJ|kW|MW|kg|min|°C)/g;
  const set = new Set();
  const s = String(text || '');
  let m;
  while ((m = unitRe.exec(s))) set.add(m[0]);
  // Single-letter SI units only when they are clearly used as units.
  for (const u of ['N', 'Pa', 'J', 'W', 'V', 'A', 'S', 'K', 'L']) {
    if (new RegExp(`\\b\\d+(?:\\.\\d+)?\\s*${u}\\b`).test(s)) set.add(u);
  }
  for (const h of ['h', 'hr']) {
    if (new RegExp(`\\b\\d+(?:\\.\\d+)?\\s*${h}\\b`).test(s)) set.add('h');
  }
  return [...set];
}

function conversionCandidates(kb, level) {
  const out = [];
  const found = detectedUnits(kb.topics.map((t) => t.text).join('\n'));
  for (const fam of UNIT_FAMILIES) {
    const present = Object.keys(fam.units).filter((u) => found.includes(u));
    if (!present.length) continue;
    const from = present[0];
    const toCandidates = Object.keys(fam.units).filter((u) => u !== from);
    if (!toCandidates.length) continue;
    for (let k = 0; k < 3; k++) {
      const to = toCandidates[(k + 1) % toCandidates.length];
      const baseVal = [5, 12, 25, 40, 75, 120][Math.floor(Math.random() * 6)] * (level === 'easy' ? 1 : 1.5);
      const sourceSentence = kb.sentences.find((s) => mentions(s, from) && /\d/.test(s)) || kb.sentences.find((s) => mentions(s, from)) || '';
      if (!sourceSentence) continue;
      const inBase = baseVal * fam.units[from];
      const answer = inBase / fam.units[to];
      const factor = fam.units[from] / fam.units[to];
      if (!Number.isFinite(answer) || answer === 0 || factor === 1) continue;
      if (level === 'expert') {
        // Expert: convert, then increase by a percentage, then convert again to a third unit.
        const pct = [12, 15, 20, 25][Math.floor(Math.random() * 4)];
        const to2 = toCandidates[(k + 2) % toCandidates.length] || to;
        const newBase = inBase * (1 + pct / 100);
        const finalAns = newBase / fam.units[to2];
        if (to2 === to && toCandidates.length > 1) continue;
        out.push({
          type: 'numerical',
          prompt: `A measurement uses the unit ${from}, as in your material. Convert ${fmtNum(baseVal)} ${from} first to ${to}, then increase the result by ${pct}%, and finally convert it to ${to2}. Show each step and give your answer to 3 significant figures.`,
          answer: String(roundSig(finalAns, 4)),
          tolerance: Math.max(Math.abs(finalAns) * 0.01, 1e-9),
          points: 2,
          explanation: `**Correct answer:** ${withUnit(roundSig(finalAns, 3), to2)}\n**Step-by-step solution:**\n1. Convert: ${fmtNum(baseVal)} ${from} = ${withUnit(roundSig(inBase / fam.units[to], 4), to)} (multiply by ${fmtNum(factor)}).\n2. Increase by ${pct}%: multiply by ${1 + pct / 100}.\n3. Convert to ${to2}: ${withUnit(roundSig(finalAns, 3), to2)}.\n**Check:** Reverse the conversion to return to ${from}.\n**Key concept:** ${fam.name} unit conversion. Convert to one unit first, then apply the change.`,
          concept: `convert:${fam.name}:${from}:${to2}:percent`,
          source: sourceSentence,
          __difficulty: level,
          __topic: 0
        });
      } else if (level === 'difficult') {
        // Difficult: convert to a second unit, then to a third.
        const to2 = toCandidates[(k + 2) % toCandidates.length] || to;
        const finalAns = inBase / fam.units[to2];
        if (to2 === to) continue;
        out.push({
          type: 'numerical',
          prompt: `A value in your material is given as ${fmtNum(baseVal)} ${from}. Convert it first to ${to}, then to ${to2}. Show the conversion factors and give your answer to 3 significant figures.`,
          answer: String(roundSig(finalAns, 4)),
          tolerance: Math.max(Math.abs(finalAns) * 0.01, 1e-9),
          points: 2,
          explanation: `**Correct answer:** ${withUnit(roundSig(finalAns, 3), to2)}\n**Step-by-step solution:**\n1. ${fmtNum(baseVal)} ${from} = ${withUnit(roundSig(inBase / fam.units[to], 4), to)}.\n2. ${withUnit(roundSig(inBase / fam.units[to], 4), to)} = ${withUnit(roundSig(finalAns, 3), to2)}.\n**Check:** The final value converted back gives ${fmtNum(baseVal)} ${from}.\n**Key concept:** ${fam.name} unit conversion. Use one conversion factor per step.`,
          concept: `convert:${fam.name}:${from}:${to2}`,
          source: sourceSentence,
          __difficulty: level,
          __topic: 0
        });
      } else {
        const ans = roundSig(answer, 3);
        out.push({
          type: 'numerical',
          prompt: `Convert ${withUnit(baseVal, from)} to ${to}. Use the correct conversion factor and show your working. (The material uses the unit ${from}.)`,
          answer: String(roundSig(answer, 4)),
          tolerance: Math.max(Math.abs(answer) * 0.01, 1e-9),
          points: 1,
          explanation: `**Correct answer:** ${withUnit(ans, to)}\n**Step-by-step solution:**\n1. Conversion factor: 1 ${from} = ${fmtNum(factor)} ${to}.\n2. Multiply: ${fmtNum(baseVal)} × ${fmtNum(factor)} = ${withUnit(ans, to)}.\n**Check:** Divide the answer by the factor to get the original value.\n**Key concept:** ${fam.name} unit conversion: 1 ${from} = ${fmtNum(factor)} ${to}.`,
          concept: `convert:${fam.name}:${from}:${to}`,
          source: sourceSentence,
          __difficulty: level,
          __topic: 0
        });
      }
    }
  }
  return out;
}

// When the material has numbers but no formulas or units, generate checked
// percentage problems from a value that actually appears in the document.
function percentCandidates(kb, level) {
  const out = [];
  const skipBefore = /\b(figure|fig|table|chapter|unit|slide|page|section|equation|eq|model|week|part|no|level|year|grade|class|stage)\s*\.?\s*$/i;
  for (const s of kb.sentences) {
    if (out.length >= 12) break;
    // Use a plain quantity from the sentence, not a percentage or a year.
    let m = null;
    const re = /(?<![\w.])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?:\s*(%|percent))?/g;
    let hit;
    while ((hit = re.exec(s))) {
      if (hit[2]) continue;
      m = hit;
      break;
    }
    if (!m) continue;
    if (skipBefore.test(s.slice(Math.max(0, m.index - 16), m.index))) continue;
    if (/^(slide|week|chapter)\b/i.test(s)) continue;
    if (/\b(19|20)\d{2}\b/.test(m[1]) && /(in|since|from|year|by)\s*$/i.test(s.slice(0, m.index))) continue;
    const value = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(value) || value <= 0 || value > 1e9) continue;
    const combos = PERCENT_COMBOS[level] || PERCENT_COMBOS.intermediate;
    for (const [r1v, r2v] of combos) {
      if (out.length >= 40) break;
      if (level === 'easy') {
        const ans = value * (r1v / 100);
        out.push({
          type: 'numerical',
          prompt: `The value ${m[1]} appears in your material. Calculate ${r1v}% of this value. Show your working.`,
          answer: String(roundSig(ans, 4)),
          tolerance: Math.max(ans * 0.01, 1e-9),
          points: 1,
          explanation: `**Correct answer:** ${fmtNum(ans)}\n**Step-by-step:**\n1. ${r1v}% means ${r1v} ÷ 100 = ${r1v / 100}.\n2. ${m[1]} × ${r1v / 100} = ${fmtNum(ans)}.\n**Key concept:** Percentage means "per hundred". Divide by 100, then multiply.`,
          concept: `percent:${m[1]}:part:${r1v}`,
          source: s,
          __difficulty: level,
          __topic: kb.sentenceTopic[s] ?? 0
        });
      } else if (level === 'intermediate') {
        const ans = value * (1 + r1v / 100);
        out.push({
          type: 'numerical',
          prompt: `The value ${m[1]} in your material increases by ${r1v}%. Calculate the new value. Show your working.`,
          answer: String(roundSig(ans, 4)),
          tolerance: Math.max(ans * 0.01, 1e-9),
          points: 2,
          explanation: `**Correct answer:** ${fmtNum(ans)}\n**Step-by-step:**\n1. Increase = ${m[1]} × ${r1v}/100 = ${fmtNum((value * r1v) / 100)}.\n2. New value = ${m[1]} + ${fmtNum((value * r1v) / 100)} = ${fmtNum(ans)}.\n**Check:** ${m[1]} × (1 + ${r1v}/100) = ${fmtNum(ans)}.\n**Key concept:** Percentage change uses the original value as the base.`,
          concept: `percent:${m[1]}:inc:${r1v}`,
          source: s,
          __difficulty: level,
          __topic: kb.sentenceTopic[s] ?? 0
        });
      } else if (level === 'difficult') {
        const after1 = value * (1 - r1v / 100);
        const ans = after1 * (1 + r2v / 100);
        out.push({
          type: 'numerical',
          prompt: `The value ${m[1]} in your material first decreases by ${r1v}%, then the new value increases by ${r2v}%. Determine the final value. Show all steps.`,
          answer: String(roundSig(ans, 4)),
          tolerance: Math.max(ans * 0.01, 1e-9),
          points: 2,
          explanation: `**Correct answer:** ${fmtNum(ans)}\n**Step-by-step:**\n1. After the ${r1v}% decrease: ${m[1]} × (1 − ${r1v}/100) = ${fmtNum(after1)}.\n2. After the ${r2v}% increase: ${fmtNum(after1)} × (1 + ${r2v}/100) = ${fmtNum(ans)}.\n**Check:** The two changes act on different bases, so they do not cancel.\n**Key concept:** Apply each percentage change to the value that exists at that step.`,
          concept: `percent:${m[1]}:dec${r1v}:inc${r2v}`,
          source: s,
          __difficulty: level,
          __topic: kb.sentenceTopic[s] ?? 0
        });
      } else {
        const after1 = value * (1 + r1v / 100);
        const ans = after1 * (1 - r2v / 100);
        const overall = ((ans - value) / value) * 100;
        out.push({
          type: 'numerical',
          prompt: `A quantity with the value ${m[1]} in your material increases by ${r1v}%, and the result then decreases by ${r2v}%. Determine the final value and the overall percentage change. Show all steps and explain why the changes do not simply add.`,
          answer: String(roundSig(ans, 4)),
          tolerance: Math.max(ans * 0.01, 1e-9),
          points: 2,
          explanation: `**Correct answer:** ${fmtNum(ans)} (an overall change of ${overall >= 0 ? '+' : ''}${roundSig(overall, 2)}%)\n**Step-by-step:**\n1. After the ${r1v}% increase: ${m[1]} × ${1 + r1v / 100} = ${fmtNum(after1)}.\n2. After the ${r2v}% decrease: ${fmtNum(after1)} × ${1 - r2v / 100} = ${fmtNum(ans)}.\n3. Overall change = (${fmtNum(ans)} − ${m[1]}) ÷ ${m[1]} × 100 = ${roundSig(overall, 2)}%.\n**Key concept:** Multipliers combine as products: ×${1 + r1v / 100} × ${1 - r2v / 100}, not as a simple sum.`,
          concept: `percent:${m[1]}:inc${r1v}:dec${r2v}`,
          source: s,
          __difficulty: level,
          __topic: kb.sentenceTopic[s] ?? 0
        });
      }
    }
  }
  return out;
}

const PERCENT_COMBOS = {
  easy: [[10, 0], [25, 0], [50, 0]],
  intermediate: [[5, 0], [10, 0], [12, 0], [15, 0], [20, 0], [25, 0], [30, 0], [40, 0]],
  difficult: [[10, 5], [15, 10], [20, 15], [25, 10], [30, 20], [8, 12], [12, 8], [20, 5]],
  expert: [[5, 10], [10, 15], [12, 5], [15, 20], [20, 25], [25, 15], [30, 10], [8, 15]]
};

function numericProblems(kb, level) {
  const lvl = ['easy', 'intermediate', 'difficult', 'expert'].includes(level) ? level : 'intermediate';
  const out = [];
  const byFormula = numericCandidates(kb, lvl).filter((q) => q.__difficulty === lvl);
  out.push(...byFormula);
  out.push(...conversionCandidates(kb, lvl).filter((q) => q.__difficulty === lvl));
  // Percentage reasoning adds variety alongside formula and unit questions.
  for (const q of percentCandidates(kb, lvl).filter((x) => x.__difficulty === lvl)) out.push(q);
  return out;
}

module.exports = {
  STOP,
  NON_TERM,
  EXPLAIN_RE,
  splitSentences,
  analyzeText,
  findDefinitions,
  buildKnowledge,
  getKnowledge,
  getHistory,
  recordBank,
  fingerprint,
  extractFormulas,
  numericProblems,
  roundSig,
  fmtNum,
  conversionCandidates,
  percentCandidates,
  parseFormulaAst,
  evalAst,
  satifies: satisfies,
  satisfies
};
