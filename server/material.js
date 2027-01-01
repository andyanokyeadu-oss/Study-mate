// Reads a study material and works out its structure: headings, sections,
// subject area and academic level. The quiz builder uses this to spread
// questions across the whole document and to set the right exam level.

const SUBJECTS = [
  { name: 'Biology / Life Sciences', words: ['cell', 'enzyme', 'photosynthesis', 'dna', 'protein', 'organism', 'gene', 'mitosis', 'respiration', 'ecosystem', 'bacteria', 'tissue', 'chlorophyll'] },
  { name: 'Chemistry', words: ['mole', 'reaction', 'acid', 'base', 'oxidation', 'bond', 'atom', 'molecule', 'solution', 'titration', 'enthalpy', 'equilibrium', 'catalyst'] },
  { name: 'Physics', words: ['velocity', 'force', 'energy', 'momentum', 'circuit', 'voltage', 'current', 'wavelength', 'gravity', 'friction', 'magnetic', 'photon'] },
  { name: 'Engineering', words: ['beam', 'stress', 'strain', 'load', 'torque', 'tension', 'compression', 'circuit', 'flow', 'pressure', 'tolerance', 'resistor', 'concrete', 'turbine'] },
  { name: 'Mathematics / Statistics', words: ['theorem', 'integral', 'derivative', 'matrix', 'probability', 'function', 'equation', 'vector', 'proof', 'limit', 'variance', 'polynomial'] },
  { name: 'Computer Science', words: ['algorithm', 'complexity', 'database', 'network', 'memory', 'compiler', 'protocol', 'array', 'recursion', 'operating system', 'cache', 'packet'] },
  { name: 'Economics', words: ['demand', 'supply', 'inflation', 'market', 'gdp', 'elasticity', 'cost', 'revenue', 'monopoly', 'fiscal', 'interest rate', 'trade'] },
  { name: 'Business / Accounting', words: ['ledger', 'asset', 'liability', 'profit', 'balance sheet', 'budget', 'inventory', 'depreciation', 'audit', 'cash flow', 'equity'] },
  { name: 'Medicine / Health Sciences', words: ['patient', 'diagnosis', 'symptom', 'dose', 'therapy', 'clinical', 'infection', 'anatomy', 'pharmacology', 'nursing', 'syndrome', 'pathway'] },
  { name: 'Law', words: ['statute', 'contract', 'liability', 'jurisdiction', 'plaintiff', 'defendant', 'tort', 'precedent', 'clause', 'legal', 'court'] }
];

const ADVANCED_WORDS = ['derive', 'prove', 'theorem', 'integrate', 'differentiate', 'optimise', 'optimize', 'evaluate', 'synthesis', 'mechanism', 'hypothesis', 'constitutive', 'boundary condition', 'eigenvalue', 'critically', 'limitation', 'validity', 'assumption', 'methodology', 'coefficient', 'asymptotic'];
const BASIC_WORDS = ['define', 'list', 'name', 'identify', 'basic', 'introduction', 'overview', 'simple', 'state'];

function normWords(text) {
  return (String(text || '').toLowerCase().match(/[a-z][a-z'-]{2,}/g) || []);
}

function looksLikeHeading(line) {
  const s = line.trim();
  if (!s || s.length > 90) return false;
  if (/^(slide|page)\s*\d+\s*:?$/i.test(s)) return false;
  if (/[.!?,;:]$/.test(s)) return false;
  if (/^\d+(\.\d+)*\.?\s+\S/.test(s) && s.length < 80) return true; // 1.2 Title
  if (/^(chapter|unit|section|topic|module|lecture|part)\s+[\dIVX]+/i.test(s)) return true;
  const upper = s.replace(/[^A-Za-z]/g, '');
  if (upper.length >= 4 && upper === upper.toUpperCase()) return true; // ALL CAPS
  // Title Case: most words start with a capital, at least 2 words
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length >= 2 && words.length <= 10) {
    const caps = words.filter((w) => /^[A-Z0-9]/.test(w)).length;
    if (caps / words.length >= 0.6 && !/[.!?]$/.test(s)) return true;
  }
  return false;
}

function analyzeMaterial(text) {
  const raw = String(text || '').replace(/\r\n?/g, '\n');
  const lines = raw.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim());
  const sections = [];
  let current = { title: 'Introduction', body: [] };
  for (const line of lines) {
    if (!line) continue;
    if (looksLikeHeading(line)) {
      if (current.body.join(' ').trim().length >= 60 || current.title !== 'Introduction') sections.push(current);
      current = { title: line.replace(/^#+\s*/, '').slice(0, 100), body: [] };
    } else {
      current.body.push(line);
    }
  }
  if (current.body.length || current.title !== 'Introduction') sections.push(current);
  const cleaned = sections
    .map((s, i) => ({ index: i + 1, title: s.title || `Section ${i + 1}`, text: s.body.join('\n').trim() }))
    .filter((s) => s.text.length >= 40);
  const words = normWords(raw);
  const wordCount = words.length;
  const lower = raw.toLowerCase();
  const subjectScores = SUBJECTS.map((s) => ({ name: s.name, hits: s.words.reduce((n, w) => n + (lower.includes(w) ? 1 : 0), 0) })).sort((a, b) => b.hits - a.hits);
  const subject = subjectScores[0]?.hits >= 2 ? subjectScores[0].name : '';
  const adv = ADVANCED_WORDS.reduce((n, w) => n + (lower.includes(w) ? 1 : 0), 0);
  const basic = BASIC_WORDS.reduce((n, w) => n + (lower.includes(w) ? 1 : 0), 0);
  let level = 'undergraduate';
  if (wordCount > 500 && adv >= 4) level = 'advanced undergraduate / postgraduate';
  else if (adv >= 2 && adv > basic) level = 'upper undergraduate';
  else if (wordCount < 250 || (basic >= 3 && adv === 0)) level = 'introductory undergraduate';
  const hasFormulas = /[=≈≤≥∑∫√±×÷]|\b\d+\s*[*/^]\s*\d+/.test(raw);
  return {
    subject,
    level,
    wordCount,
    hasFormulas,
    sections: cleaned,
    sectionCount: cleaned.length,
    titles: cleaned.map((s) => s.title).slice(0, 20)
  };
}

// A short text description of the material for AI prompts.
function materialOutline(text) {
  const info = analyzeMaterial(text);
  const lines = [
    `SUBJECT AREA (detected): ${info.subject || 'general academic subject'}`,
    `ESTIMATED ACADEMIC LEVEL (detected): ${info.level}`,
    `SIZE: about ${info.wordCount} words${info.hasFormulas ? ', contains formulas or calculations' : ''}`
  ];
  if (info.sections.length) {
    lines.push(`DOCUMENT STRUCTURE: ${info.sections.length} section(s).`);
    lines.push('SECTION TITLES AND OPENING LINES:');
    for (const s of info.sections.slice(0, 12)) {
      lines.push(`- [${s.title}] ${s.text.replace(/\s+/g, ' ').slice(0, 180)}${s.text.length > 180 ? '…' : ''}`);
    }
  }
  return lines.join('\n');
}

// Pick the passages of a long material that best match the student's question.
// Keeps AI answers focused on the whole document, not only the first pages.
function pickRelevantContext(text, query, limit = 16000) {
  const src = String(text || '');
  if (src.length <= limit) return src;
  const chunks = [];
  for (const line of src.split(/\n+/)) {
    const t = line.trim();
    if (t) chunks.push(t);
  }
  const qWords = [...new Set(normWords(query).filter((w) => w.length >= 4))];
  const scored = chunks.map((c, i) => {
    const lc = c.toLowerCase();
    let hits = 0;
    for (const w of qWords) if (lc.includes(w)) hits += 1;
    return { c, i, hits };
  });
  const order = scored.slice().sort((a, b) => b.hits - a.hits || a.i - b.i);
  const picked = new Map();
  let used = 0;
  for (const s of order) {
    if (used >= limit) break;
    const add = s.c.length + 1;
    if (used + add > limit) continue;
    picked.set(s.i, s.c);
    used += add;
  }
  return [...picked.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c).join('\n').slice(0, limit);
}

module.exports = { analyzeMaterial, materialOutline, pickRelevantContext };
