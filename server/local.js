// Built-in study engine. Works with no external AI key.
// It builds a structured knowledge base from the student's material and uses
// it to make exam-standard questions: interpretation, analysis, application,
// calculation and case-study problems. Every answer is checked.

const knowledge = require('./knowledge');

const STOP = knowledge.STOP;

const NON_TERM = knowledge.NON_TERM;

const QUESTION_WORDS = new Set(
  `explain summarise summarize summary describe discuss define definition what how why steps step clearly simple words difference between concept concepts example examples please about tell give provide show help understand topic topics practice questions question generate with and the a an of in on for to is are do does can you me my i it this that these those from into by as at or be been being there their them then than also some any more most much many few little own same so such only just very too up out off over under again further once here when where which who whom whose what why how all each every both either neither no nor not main material materials lecture lectures slide slides notes note document documents file files`.split(
    /\s+/
  )
);

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitSentences(text) {
  return knowledge.splitSentences(text);
}

function analyze(text) {
  return knowledge.analyzeText(text);
}

function topSentences(sentences, n) {
  const a = analyze(sentences.join('\n'));
  return a.ranked.slice(0, n).sort((x, y) => x.i - y.i).map((r) => r.s);
}

function findDefinitions(sentences) {
  return knowledge.findDefinitions(sentences);
}

function shorten(s, max = 170) {
  if (s.length <= max) return s;
  return s.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}

function mentions(sentence, term) {
  return new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i').test(sentence);
}

// Blank only the first occurrence so a sentence with the term twice never shows
// two gaps for one answer.
function blankTerm(sentence, term) {
  return sentence.replace(new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i'), '_____');
}

function sentenceTerms(sentence, terms) {
  return terms.filter((t) => mentions(sentence, t.term)).sort((a, b) => b.score - a.score);
}

function cleanQuestionText(s) {
  return String(s).replace(/\s+/g, ' ').trim();
}

const MAX_POOL = 150;
const POINTS = { mcq: 1, truefalse: 1, fill: 1, numerical: 2, theory: 5, case: 10 };
const LEVEL_INDEX = { easy: 0, intermediate: 1, difficult: 2, expert: 3 };

function normalizeLevel(difficulty) {
  const v = String(difficulty || '').toLowerCase();
  if (v === 'easy') return 'easy';
  if (v === 'difficult' || v === 'hard') return 'difficult';
  if (v === 'expert') return 'expert';
  return 'intermediate';
}

function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function promptKey(p) {
  return String(p || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Wording similarity for duplicate detection. Frame words that only say what
// kind of question it is do not count.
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

function similarPrompts(a, b) {
  const A = new Set(contentTokens(a));
  const B = new Set(contentTokens(b));
  if (A.size < 3 || B.size < 3) return false;
  let common = 0;
  for (const w of A) if (B.has(w)) common += 1;
  const union = A.size + B.size - common;
  return common / union >= 0.72;
}

function conceptKey(concept) {
  return promptKey(concept);
}

function pickDistractors(kb, target, sentence, n = 3, topic = -1) {
  const all = kb.terms || [];
  const candidates = all.filter((t) => t.key !== target.key && !mentions(sentence, t.term));
  const sameTopic = candidates.filter((t) => t.topic === target.topic);
  const pool = sameTopic.length >= n ? [...sameTopic, ...candidates.filter((t) => t.topic !== target.topic)] : candidates;
  const byLen = pool.slice().sort((a, b) => Math.abs(a.term.length - target.term.length) - Math.abs(b.term.length - target.term.length));
  const near = byLen.slice(0, 16);
  const out = [];
  for (const t of shuffled(near)) {
    if (out.length >= n) break;
    if (out.some((x) => x.toLowerCase() === t.term.toLowerCase())) continue;
    out.push(t.term);
  }
  return out;
}

function keywordsFrom(text, term, n = 4) {
  const counts = new Map();
  for (const w of String(text || '').match(/[A-Za-z][A-Za-z'-]{3,}/g) || []) {
    const lw = w.toLowerCase().replace(/'s$/, '');
    if (STOP.has(lw) || NON_TERM.has(lw) || lw.length < 4) continue;
    if (term && term.toLowerCase().includes(lw)) continue;
    counts.set(lw, (counts.get(lw) || 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length);
  return sorted.slice(0, n).map(([w]) => w);
}

function supportForTerm(kb, term) {
  const related = kb.sentences
    .filter((s) => mentions(s, term.term))
    .sort((a, b) => {
      const score = (s) => (s.match(/[A-Za-z]+/g) || []).reduce((n, w) => n + (kb.freq?.get?.(w.toLowerCase()) || 1), 0) + (s.length < 220 ? 5 : 0);
      return score(b) - score(a);
    });
  const picked = [];
  for (const s of related) {
    if (picked.length >= 4) break;
    if (!picked.includes(s)) picked.push(s);
  }
  if (picked.length) return picked;
  const topic = kb.topics[term.topic] || kb.topics[0];
  return (topic ? topic.sentences.slice(0, 2) : []).concat(kb.ranked?.slice(0, 1).map((r) => r.s) || []);
}

function topicTitle(kb, topicIndex) {
  const t = kb.topics.find((x) => x.index === topicIndex) || kb.topics[0];
  return t ? t.title : 'this topic';
}

function relatedTerms(kb, term, n = 3) {
  const support = kb.sentences.filter((s) => mentions(s, term.term));
  const counts = new Map();
  for (const t of kb.terms) {
    if (t.key === term.key) continue;
    let hits = 0;
    for (const s of support.slice(0, 12)) if (mentions(s, t.term)) hits += 1;
    if (t.topic === term.topic) hits += 0.4;
    if (hits > 0) counts.set(t.key, { t, hits });
  }
  return [...counts.values()].sort((a, b) => b.hits - a.hits).slice(0, n).map((x) => x.t);
}

// ---------- Question-domain helpers ----------

const CIVIL_WORDS = ['beam', 'stress', 'strain', 'load', 'concrete', 'steel', 'survey', 'levelling', 'traverse', 'soil', 'foundation', 'shear', 'bending', 'column', 'slab', 'reinforcement', 'cement', 'aggregate', 'structural', 'geotechnical', 'hydraulics', 'tensile', 'compression', 'moment', 'elastic', 'modulus'];

function fieldOf(kb) {
  const hay = `${kb.subject} ${kb.topics.map((t) => t.text).join(' ').slice(0, 4000)}`.toLowerCase();
  const civil = CIVIL_WORDS.filter((w) => hay.includes(w)).length;
  if (kb.subject === 'Engineering' && civil >= 2) return { field: 'civil engineering', civil: true, hay };
  if (kb.subject && kb.subject !== 'general academic subject') return { field: kb.subject.toLowerCase(), civil: false, hay };
  return { field: 'this subject', civil: false, hay };
}

function scenarioContext(kb, field, term, index = 0) {
  if (field.civil) {
    // Match the scenario to the term and its own sentences, not only to the subject.
    const own = kb.sentences.filter((s) => mentions(s, term.term)).slice(0, 3).join(' ').toLowerCase();
    const t = String(term.term || '').toLowerCase();
    if (/\b(backsight|foresight|traverse|levelling|level instrument|benchmark|datum|staff|reduced level)\b/.test(`${t} ${own}`)) {
      return `A survey team is reducing field readings from a level traverse, and the result depends on "${term.term}"`;
    }
    if (/\b(concrete|cement|aggregate|cube|water-cement|curing|workability|mix design)\b/.test(`${t} ${own}`)) {
      return `A materials technician is testing a concrete sample in the laboratory, and the result depends on "${term.term}"`;
    }
    if (/\b(beam|steel|stress|strain|modulus|load|spring|density|pressure|force)\b/.test(`${t} ${own}`)) {
      return `A structural engineer is checking a steel member under load, and the result depends on "${term.term}"`;
    }
    if (/\b(soil|foundation|geotechnical|shear)\b/.test(`${t} ${own}`)) {
      return `A geotechnical engineer is assessing a soil sample before foundation design, and the result depends on "${term.term}"`;
    }
  }
  const generic = [
    `A final-year student is preparing a laboratory report on "${term.term}" and must explain the evidence`,
    `A project team must apply "${term.term}" to a real task, but the first result was not as expected`,
    `A supervisor asks you to check a design or procedure that depends on "${term.term}"`,
    `A classmate claims that "${term.term}" is not important in practice, and asks you for evidence`
  ];
  return generic[index % generic.length];
}

// ---------- Multiple-choice questions ----------

function buildClozeMcq(kb, level) {
  const { terms, definitions } = kb;
  const mcq = [];
  const used = new Set();
  const ordered = shuffled(kb.sentences);
  const levelIdx = LEVEL_INDEX[level];
  const defs = definitions.filter((d) => d.term.length >= 4 && d.sentence.length >= 30);

  const pushQ = (q) => {
    if (mcq.length >= MAX_POOL) return;
    const key = promptKey(q.prompt);
    if (!key || used.has(key)) return;
    used.add(key);
    mcq.push(q);
  };

  // Definition MCQs (mainly for easy and intermediate levels).
  if (levelIdx <= 1 && defs.length >= 4) {
    for (const def of shuffled(defs)) {
      if (mcq.length >= MAX_POOL) break;
      const correct = shorten(def.sentence, 190);
      const others = [...new Set(defs.filter((d) => d.key !== def.key && !mentions(def.sentence, d.term)).map((d) => shorten(d.sentence, 190)))].filter(
        (s) => s !== correct
      );
      const wrong = shuffled(others).slice(0, 3);
      if (wrong.length < 3) continue;
      pushQ({
        type: 'mcq',
        prompt: `Which of the following best describes "${def.term}"?`,
        options: shuffled([correct, ...wrong]),
        answer: correct,
        explanation: `**Correct answer:** ${correct}\n**Why it is correct:** This is the definition your material gives for "${def.term}".\n**Key concept to remember:** Learn the precise wording of key definitions; examiners look for the exact technical term and its meaning.`,
        concept: `${def.term} definition`,
        points: POINTS.mcq,
        tolerance: 0,
        source: def.sentence,
        __difficulty: level,
        __topic: kb.sentenceTopic?.[def.sentence] ?? 0,
        __term: def.term
      });
    }
  }

  // Sentence-completion MCQs that test meaning, process and application.
  const explanatory = (s) => knowledge.EXPLAIN_RE.test(s);
  for (let pass = 0; pass < 3 && mcq.length < MAX_POOL; pass++) {
    for (const s of ordered) {
      if (mcq.length >= MAX_POOL) break;
      if (s.length < 35 || s.length > 320) continue;
      const isExplain = explanatory(s);
      if (level === 'easy' && (s.length > 180 || isExplain)) continue;
      if (level === 'intermediate' && s.length > 260) continue;
      if (level === 'difficult' && (!isExplain || s.length < 60)) continue;
      if (level === 'expert' && (!isExplain || s.length < 70)) continue;
      if (pass === 1 && s.length < 60) continue;
      for (const target of sentenceTerms(s, terms).slice(0, pass === 0 ? 1 : 2)) {
        if (target.term.length < 4) continue;
        if (level !== 'easy' && target.term.length < 5 && pass === 0) continue;
        const blanked = blankTerm(s, target.term);
        if (!blanked.includes('_____')) continue;
        const distractors = pickDistractors(kb, target, s, 3);
        if (distractors.length < 3) continue;
        const options = shuffled([target.term, ...distractors]);
        const answer = target.term;
        pushQ({
          type: 'mcq',
          prompt:
            level === 'easy'
              ? `Choose the best word or phrase to complete the sentence from your material:\n\n"${blanked}"`
              : `Read the statement from your material. Which term correctly completes it?\n\n"${blanked}"`,
          options,
          answer,
          explanation: `**Correct answer:** ${answer}\n**Why it is correct:** The complete statement from your material reads: "${s}"\n**Key concept to remember:** ${answer} is a key term in this topic.`,
          concept: `${target.term} ${level} concept`,
          points: POINTS.mcq,
          tolerance: 0,
          source: s,
          __difficulty: level,
          __topic: kb.sentenceTopic?.[s] ?? target.topic ?? 0,
          __term: target.term
        });
      }
    }
  }
  return mcq;
}

function buildMcqPool(kb, level) {
  const pool = buildClozeMcq(kb, level);
  // Analytical MCQ: choose the correct relationship for a calculation.
  if ((level === 'difficult' || level === 'expert') && kb.formulas.length >= 4) {
    const used = new Set();
    for (const f of kb.formulas) {
      if (pool.length >= MAX_POOL) break;
      const others = kb.formulas.filter((g) => g.raw !== f.raw).map((g) => g.raw);
      const wrong = shuffled([...new Set(others)]).slice(0, 3);
      if (wrong.length < 3) continue;
      const conflict = kb.formulas.find((g) => g !== f && g.lhsVar === f.lhsVar && g.raw !== f.raw);
      if (conflict) continue;
      const given = f.inputs.map((v) => knowledge.SYMBOL_LABEL?.[v] || v);
      const subject = knowledge.SYMBOL_LABEL?.[f.lhsVar] || f.lhsVar;
      const prompt = `A student must determine ${subject} from the quantities ${given.join(', ')}. Which relationship from your material should the student apply?`;
      const key = promptKey(prompt);
      if (used.has(key)) continue;
      used.add(key);
      pool.push({
        type: 'mcq',
        prompt,
        options: shuffled([f.raw, ...wrong]),
        answer: f.raw,
        explanation: `**Correct answer:** ${f.raw}\n**Why it is correct:** The material gives the relation ${f.raw} (${f.name}). It links the given quantities to ${subject}; rearrange it if you need another subject.\n**Key concept to remember:** Choose the relation that contains all the given quantities and the unknown.`,
        concept: `formula selection ${f.id}`,
        points: POINTS.mcq,
        tolerance: 0,
        source: f.source,
        __difficulty: level,
        __topic: f.topic ?? 0,
        __term: f.name
      });
    }
  }
  // Calculation MCQ: turn checked numerical problems into 4-option questions.
  if (LEVEL_INDEX[level] >= 1) {
    const nums = knowledge.numericProblems(kb, level).filter((n) => n.type === 'numerical');
    for (const n of nums.slice(0, 24)) {
      if (pool.length >= MAX_POOL) break;
      const value = Number(n.answer);
      if (!Number.isFinite(value) || value === 0) continue;
      const cands = [value * 2, value / 2, value * 1.5, value * 0.75, value * 10, value / 10, value + Math.abs(value) * 0.1];
      const opts = [];
      for (const c of shuffled(cands)) {
        const r = knowledge.roundSig(c, 4);
        if (!Number.isFinite(r) || r === 0) continue;
        const s = String(r);
        if (s === String(knowledge.roundSig(value, 4)) || opts.includes(s)) continue;
        opts.push(s);
        if (opts.length >= 3) break;
      }
      if (opts.length < 3) continue;
      const correct = String(knowledge.roundSig(value, 4));
      const basePrompt = String(n.prompt)
        .replace(/Show (?:your working|all steps|each step)[^.]*\.?/gi, '')
        .replace(/Give your answer[^.]*\.?/gi, '')
        .trim();
      const prompt = `${basePrompt} Select the correct value.`;
      pool.push({
        type: 'mcq',
        prompt,
        options: shuffled([correct, ...opts]),
        answer: correct,
        explanation: n.explanation.replace(/\*\*Correct answer:\*\*[^\n]*\n?/i, ''),
        concept: `mcq-${n.concept}`,
        points: POINTS.mcq,
        tolerance: 0,
        source: n.source,
        __difficulty: level,
        __topic: n.__topic ?? 0,
        __term: n.__formula || n.concept
      });
    }
  }
  return pool;
}

// ---------- True / false questions ----------

const ANTONYMS = [
  ['increases', 'decreases'],
  ['decrease', 'increase'],
  ['directly proportional', 'inversely proportional'],
  ['always', 'never'],
  ['positive', 'negative'],
  ['higher', 'lower'],
  ['greater', 'smaller'],
  ['maximum', 'minimum'],
  ['before', 'after'],
  ['absorbs', 'releases']
];

function buildTrueFalsePool(kb, level) {
  const pool = [];
  const used = new Set();
  const defs = kb.definitions.filter((d) => d.term.length >= 4 && d.sentence.length >= 30);
  const isExplain = (s) => knowledge.EXPLAIN_RE.test(s);
  const add = (prompt, answer, why, concept, source, topic, term) => {
    const key = promptKey(prompt);
    if (!key || used.has(key) || pool.length >= MAX_POOL) return;
    used.add(key);
    pool.push({
      type: 'truefalse',
      prompt,
      options: ['True', 'False'],
      answer,
      explanation: `**Correct answer:** ${answer}\n**Why it is correct:** ${why}\n**Key concept to remember:** Check each statement against the exact wording and meaning of your material.`,
      concept,
      points: POINTS.truefalse,
      tolerance: 0,
      source,
      __difficulty: level,
      __topic: topic ?? 0,
      __term: term || ''
    });
  };

  // Definition-based true and false statements.
  if (LEVEL_INDEX[level] <= 2) {
    for (const def of shuffled(defs)) {
      if (pool.length >= MAX_POOL) break;
      const src = def.sentence;
      const topic = kb.sentenceTopic?.[src] ?? 0;
      add(`True or false: ${src}`, 'True', `Your material states: "${src}"`, `${def.term} definition`, src, topic, def.term);
      // Only swap the subject of simple noun definitions ("X is a/the ...").
      // Formula or process statements ("X is written as ...", "X is calculated from ...")
      // become nonsense when their subject is swapped.
      const isSimpleDef = (d) =>
        new RegExp(`^\\s*(?:the\\s+|a\\s+|an\\s+)?${escapeRegExp(d.term)}\\s+(?:is|are)\\s+(?:a|an|the)\\s+`, 'i').test(d.sentence);
      const simpleDef = isSimpleDef(def);
      const other = simpleDef
        ? defs.find((d) => d.key !== def.key && !mentions(src, d.term) && d.term.length >= 4 && isSimpleDef(d))
        : null;
      if (other) {
        const swapped = src.replace(new RegExp(`\\b${escapeRegExp(def.term)}\\b`, 'i'), other.term);
        if (swapped !== src) {
          add(
            `True or false: ${swapped}`,
            'False',
            `The statement is false. Your material says: "${src}"`,
            `${def.term} definition`,
            src,
            topic,
            def.term
          );
        }
      }
    }
  }

  // Sentences from across the material: true versions plus checked false versions.
  const ordered = shuffled(kb.sentences);
  for (const s of ordered) {
    if (pool.length >= MAX_POOL) break;
    if (s.length < 45 || s.length > 260) continue;
    if (/^(figure|table|slide|example)\b/i.test(s)) continue;
    if (/\?$/.test(s)) continue;
    if (level === 'easy' && (s.length > 170 || isExplain(s))) continue;
    if (level === 'expert' && s.length < 60) continue;
    // For higher levels, explanatory sentences come first; other statements
    // from the material still add true/false variety when the text is short.
    void isExplain;
    const topic = kb.sentenceTopic?.[s] ?? 0;
    const termsIn = sentenceTerms(s, kb.terms);
    const term = termsIn[0]?.term || '';

    // True statement, straight from the material.
    if (Math.random() < 0.6 || !termsIn.length) {
      add(`True or false: ${s}`, 'True', `Your material states: "${s}"`, `${term || 'material'} statement`, s, topic, term);
    }

    // Term swaps are done only for definition subjects above. Swapping a term
    // inside an arbitrary sentence can produce nonsense phrases such as
    // "axial foresight" or "Hooke's law cube".

    // False by reversing a relationship word.
    for (const [a, b] of ANTONYMS) {
      const re = new RegExp(`\\b${escapeRegExp(a)}\\b`, 'i');
      if (!re.test(s)) continue;
      const changed = s.replace(re, (m) => (m[0] === m[0].toUpperCase() ? b[0].toUpperCase() + b.slice(1) : b));
      add(`True or false: ${changed}`, 'False', `The statement is false. Your material says: "${s}"`, `${term || 'relationship'} statement`, s, topic, term);
      break;
    }

    // False by changing one number in the statement (for quantitative material).
    const numM = s.match(/(?<![\w.])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?![A-Za-z])/);
    if (numM && !/\b(19|20)\d{2}\b/.test(numM[1]) && s.length < 200) {
      const before = s.slice(Math.max(0, numM.index - 14), numM.index);
      if (!/\b(figure|table|slide|chapter|section|step|part|no|page|equation|fig)\s*\.?\s*$/i.test(before)) {
        const raw = numM[1];
        const num = Number(raw.replace(/,/g, ''));
        if (Number.isFinite(num) && num > 0) {
          const changedNum = Number.isInteger(num) ? num * 2 : knowledge.roundSig(num * 2, 3);
          const changed = s.slice(0, numM.index) + String(changedNum) + s.slice(numM.index + raw.length);
          add(
            `True or false: ${changed}`,
            'False',
            `The statement is false. Your material gives the value ${raw}: "${s}"`,
            `${term || 'value'} statement`,
            s,
            topic,
            term
          );
        }
      }
    }
  }
  return shuffled(pool);
}

// ---------- Fill-in-the-blank questions ----------

function buildFillPool(kb, level) {
  const pool = [];
  const used = new Set();
  const isExplain = (s) => knowledge.EXPLAIN_RE.test(s);
  for (const s of shuffled(kb.sentences)) {
    if (pool.length >= MAX_POOL) break;
    if (s.length < 35 || s.length > 280) continue;
    if (level === 'easy' && (s.length > 170 || isExplain(s))) continue;
    if (level === 'expert' && s.length < 60) continue;
    if (level === 'intermediate' && s.length > 230) continue;
    for (const target of sentenceTerms(s, kb.terms).slice(0, level === 'easy' ? 1 : 2)) {
      if (target.term.length < 4) continue;
      if (level !== 'easy' && target.term.length < 5) continue;
      const blanked = blankTerm(s, target.term);
      if (!blanked.includes('_____')) continue;
      const prompt = `Complete the missing key term in this statement from your material:\n\n"${blanked}"`;
      const key = promptKey(prompt);
      if (!key || used.has(key)) continue;
      used.add(key);
      pool.push({
        type: 'fill',
        prompt: cleanQuestionText(prompt),
        answer: target.term,
        explanation: `**Correct answer:** ${target.term}\n**Why it is correct:** The complete statement from your material reads: "${s}"\n**Key concept to remember:** ${target.term} is a key term in this topic.`,
        concept: `${target.term} missing term`,
        points: POINTS.fill,
        tolerance: 0,
        source: s,
        __difficulty: level,
        __topic: kb.sentenceTopic?.[s] ?? target.topic ?? 0,
        __term: target.term
      });
    }
  }
  return pool;
}

// ---------- Written questions (theory and case study) ----------

function splitMarks(total, parts) {
  // parts: array of weights (numbers). Return marks that sum exactly to total.
  const sum = parts.reduce((a, b) => a + b, 0);
  const out = parts.map((p) => Math.round(((total * p) / sum) * 2) / 2);
  let diff = Math.round((total - out.reduce((a, b) => a + b, 0)) * 2) / 2;
  let i = 0;
  while (diff > 0) {
    out[i % out.length] += 0.5;
    diff -= 0.5;
    i++;
  }
  while (diff < 0) {
    const idx = out.findIndex((x) => x > 0.5);
    if (idx < 0) break;
    out[idx] -= 0.5;
    diff += 0.5;
  }
  return out;
}

function buildScheme(term, support, criteria, totalPoints) {
  const marks = splitMarks(totalPoints, criteria.map((c) => c.weight));
  const points = criteria.map((c, i) => {
    const src = support[Math.min(i, Math.max(0, support.length - 1))] || '';
    const kws = keywordsFrom(src, term.term, 4);
    const keyList = [...new Set([term.term.toLowerCase(), ...kws])].slice(0, 5);
    return {
      point: `${c.label}${keyList.length ? `: ${keyList.join(', ')}` : ''}`,
      marks: marks[i]
    };
  });
  return points;
}

function buildTheoryPool(kb, level, practical) {
  const field = fieldOf(kb);
  const pool = [];
  const used = new Set();
  const total = POINTS.theory;

  const add = (q) => {
    if (pool.length >= MAX_POOL) return;
    const key = promptKey(q.prompt);
    if (!key || used.has(key)) return;
    used.add(key);
    pool.push({ ...q, __difficulty: level, type: 'theory', points: total, tolerance: 0 });
  };

  const modelExplanation = (term, support, scheme, approach) =>
    [
      `**Correct answer (model):** ${support.join(' ')}`,
      `**Why it earns full marks:** It states what ${term.term} is, explains the process or principle with evidence from the material, applies it correctly, and ends with a justified conclusion.`,
      `**Step-by-step approach:**\n1. Define or state ${term.term} accurately.\n2. Explain how it works, using the process and evidence from your material.\n3. Apply it to the question or scenario with correct values or reasons.\n4. Finish with a clear conclusion linked to the evidence.`,
      `**Marking scheme:**\n${scheme.map((s, i) => `${i + 1}. ${s.marks} mark${s.marks === 1 ? '' : 's'} — ${s.point}`).join('\n')}`,
      `**Key concepts:** ${term.term}${approach ? `, ${approach}` : ''}`
    ].join('\n');

  const criteriaFor = (variant) => {
    if (level === 'easy')
      return [
        { label: 'Correct definition or statement', weight: 1 },
        { label: 'Key fact or process detail', weight: 1.5 },
        { label: 'Second fact or example from the material', weight: 1.5 },
        { label: 'Clear and complete answer', weight: 1 }
      ];
    if (level === 'intermediate')
      return [
        { label: 'Accurate explanation of the concept', weight: 1.5 },
        { label: 'Process, mechanism or relationship explained', weight: 1.5 },
        { label: 'Correct example or application', weight: 1 },
        { label: 'Clear and precise wording', weight: 1 }
      ];
    if (level === 'difficult')
      return [
        { label: 'Relevant principle or concept identified', weight: 1.5 },
        { label: 'Analysis or working with sound reasoning', weight: 1.5 },
        { label: 'Application to the scenario with correct values or reasons', weight: 1 },
        { label: 'Justified conclusion', weight: 1 }
      ];
    return [
      { label: 'Accurate core concept and evidence', weight: 1 },
      { label: 'Critical analysis of factors or limitations', weight: 1.5 },
      { label: 'Supported argument or evaluation', weight: 1.5 },
      { label: 'Justified conclusion with implication', weight: 1 }
    ];
  };

  const addTermQuestion = (term, prompt, approachLabel, extraSupport = [], extraTerms = []) => {
    if (term.term.length < 4) return;
    const support = [];
    const seenSupport = new Set();
    for (const s of [...supportForTerm(kb, term), ...extraSupport]) {
      if (!s) continue;
      const key = String(s).trim().toLowerCase();
      if (seenSupport.has(key)) continue;
      seenSupport.add(key);
      support.push(s);
      if (support.length >= 4) break;
    }
    if (!support.length) return;
    // Higher-level written questions need at least two evidence points from the
    // material so the marking scheme can test more than one idea.
    if (LEVEL_INDEX[level] >= 2 && support.length < 2) return;
    const scheme = buildScheme(term, support, criteriaFor(), total);
    const model = [];
    const seenModel = new Set();
    for (const s of support) {
      const key = String(s).trim().toLowerCase();
      if (seenModel.has(key)) continue;
      seenModel.add(key);
      model.push(s);
    }
    if (extraTerms.length) {
      for (const t of extraTerms) {
        const s = supportForTerm(kb, t)[0] || '';
        if (!s) continue;
        const key = String(s).trim().toLowerCase();
        if (seenModel.has(key)) continue;
        seenModel.add(key);
        model.push(s);
      }
    }
    add({
      prompt,
      answer: model.join(' '),
      explanation: modelExplanation(term, model, scheme, approachLabel),
      scheme,
      concept: `${term.term} ${approachLabel}`,
      source: support[0],
      __topic: term.topic ?? 0,
      __term: term.term
    });
  };

  const terms = kb.terms.filter((t) => t.term.length >= 4).slice(0, 120);

  // Terms placed round-robin across topics so every topic gets questions.
  const byTopic = new Map();
  for (const t of shuffled(terms)) {
    const k = t.topic ?? 0;
    if (!byTopic.has(k)) byTopic.set(k, []);
    byTopic.get(k).push(t);
  }
  const orderedTerms = [];
  for (let round = 0; round < 12; round++) {
    for (const list of byTopic.values()) {
      if (list[round]) orderedTerms.push(list[round]);
    }
  }

  for (const term of orderedTerms) {
    if (pool.length >= MAX_POOL) break;
    const topicName = topicTitle(kb, term.topic ?? 0);
    const support = supportForTerm(kb, term);
    if (!support.length) continue;
    const related = relatedTerms(kb, term, 2);
    const rel = related[0];

    if (level === 'easy') {
      addTermQuestion(term, `Define "${term.term}" and state one key fact about it from your material.`, 'definition');
      const fact = support[1] || support[0];
      addTermQuestion(
        term,
        `State the main role of "${term.term}" in ${topicName}. Give one fact from your material to support your answer.`,
        'role',
        [fact]
      );
      if (rel)
        addTermQuestion(
          term,
          `Explain "${term.term}" in one or two sentences. Then name one other idea from ${topicName} that is linked to it.`,
          'explanation',
          [supportForTerm(kb, rel)[0] || ''],
          [rel]
        );
    } else if (level === 'intermediate') {
      addTermQuestion(
        term,
        `Explain "${term.term}" in your own words. Describe how it works or what it involves, and give one example from your material.`,
        'explanation',
        [support[1] || '']
      );
      if (rel)
        addTermQuestion(
          term,
          `Compare "${term.term}" and "${rel.term}". State one similarity and one key difference, and support each point with evidence from your material.`,
          'comparison',
          [supportForTerm(kb, rel)[0] || ''],
          [rel]
        );
      addTermQuestion(
        term,
        `Describe the process or relationship linked to "${term.term}" in ${topicName} step by step. Explain the purpose of each main step.`,
        'process',
        [support[1] || '']
      );
      addTermQuestion(
        term,
        `Explain how "${term.term}" is applied in one practical example from your material. State what the example shows.`,
        'application',
        [support[1] || '']
      );
    } else if (level === 'difficult') {
      addTermQuestion(
        term,
        `Analyse the role of "${term.term}" in ${topicName}. Explain the underlying process, the factors that affect it, and why it matters in practice.`,
        'analysis',
        [support[1] || '']
      );
      const scenario = scenarioContext(kb, field, term, term.freq || 0);
      addTermQuestion(
        term,
        `${scenario}. Using your material, explain how "${term.term}" applies to this situation. State the reasoning or values you would use, and the expected result.`,
        'application',
        [support[1] || '']
      );
      if (rel)
        addTermQuestion(
          term,
          `Using your material, determine how a change in "${rel.term}" would affect "${term.term}". Justify your answer with at least two reasons from the material.`,
          'reasoning',
          [supportForTerm(kb, rel)[0] || ''],
          [rel]
        );
      if (practical)
        addTermQuestion(
          term,
          `Practical task: Your supervisor asks you to use "${term.term}" in a real task. Describe the steps you would take, what you would check, and why each step matters. Use your material.`,
          'practical procedure',
          [support[1] || '']
        );
    } else {
      addTermQuestion(
        term,
        `Evaluate the importance and limitations of "${term.term}" in ${field.field}. Construct a reasoned argument supported by evidence from your material, and suggest one implication for practice or further study.`,
        'evaluation',
        [support[1] || '']
      );
      const quote = shorten(support[0], 160);
      addTermQuestion(
        term,
        `Critically discuss this statement from your material: "${quote}" In your answer, analyse the evidence, evaluate its limitations or assumptions, and reach a justified conclusion.`,
        'critical discussion',
        [support[1] || '']
      );
      const scenario = scenarioContext(kb, field, term, (term.freq || 0) + 1);
      addTermQuestion(
        term,
        `${scenario}. (a) Explain the principle behind "${term.term}". (b) Analyse the factors that control the result. (c) Evaluate the limitations of your approach and justify your conclusion with evidence from your material.`,
        'multi-part evaluation',
        [support[1] || '']
      );
      if (rel)
        addTermQuestion(
          term,
          `Compare and evaluate the roles of "${term.term}" and "${rel.term}" in ${topicName}. Assess their strengths, limitations and suitability for a real ${field.field} scenario.`,
          'compare and evaluate',
          [supportForTerm(kb, rel)[0] || ''],
          [rel]
        );
    }
  }

  // Formula-based written questions: rearrange, derive, interpret.
  if (LEVEL_INDEX[level] >= 2) {
    for (const f of kb.formulas) {
      if (pool.length >= MAX_POOL) break;
      const target = f.inputs[0];
      if (!target) continue;
      const pseudoTerm = { term: f.name, topic: f.topic ?? 0, key: f.id };
      const support = [f.source, ...kb.sentences.filter((s) => mentions(s, f.name.split(' ')[0]))].filter(Boolean).slice(0, 3);
      const scheme = buildScheme(pseudoTerm, support.length ? support : [f.raw], criteriaFor(), total);
      const prompt =
        level === 'expert'
          ? `The relation ${f.raw} is used in your material. (a) Rearrange the relation to make ${target} the subject and explain each step. (b) Describe how the result would change if ${f.lhsVar} were doubled. (c) State one assumption or limitation of the relation.`
          : `The relation ${f.raw} is given in your material. Rearrange it to make ${target} the subject. Explain each step and state what the equation tells you about the relationship between the quantities.`;
      add({
        prompt,
        answer: `Starting from ${f.raw}, rearrange the equation to isolate ${target}. ${f.source || ''} ${f.name} shows the relationship between ${f.vars.map((v) => knowledge.SYMBOL_LABEL?.[v] || v).join(', ')}.`,
        explanation: `**Correct answer (model):** ${f.raw} is rearranged to make ${target} the subject, and the relation is stated in ${f.name}.\n**Why it earns full marks:** It shows each algebraic step, keeps the equation balanced, and explains what the variables mean.\n**Step-by-step approach:**\n1. Write the original relation: ${f.raw}.\n2. Undo each operation on ${target} in reverse order, doing the same to both sides.\n3. Check the result by substituting values.\n4. State the meaning of the rearranged relation in words.\n**Marking scheme:**\n${scheme.map((s, i) => `${i + 1}. ${s.marks} mark${s.marks === 1 ? '' : 's'} — ${s.point}`).join('\n')}\n**Key concepts:** ${f.name}, rearrangement, units`,
        scheme,
        concept: `formula ${f.id} rearrangement`,
        source: f.source,
        __topic: f.topic ?? 0,
        __term: f.name
      });
    }
  }

  // If the material is very small, add one broad question.
  if (!pool.length && kb.sentences.length) {
    const s = kb.sentences[0];
    const term = { term: kb.topics[0]?.title || 'the material', topic: 0 };
    const scheme = splitMarks(total, [1, 1.5, 1.5, 1]).map((marks, i) => ({
      point: `${['State the main idea', 'Explain the supporting detail', 'Apply the idea to an example', 'Give a clear conclusion'][i]}: ${keywordsFrom(s, '', 3).join(', ')}`,
      marks
    }));
    pool.push({
      type: 'theory',
      prompt: `Explain the main idea of your material and support your answer with details from the text.`,
      answer: s,
      explanation: `**Correct answer (model):** ${s}\n**Why it earns full marks:** It states the main idea clearly and supports it with evidence from the material.\n**Marking scheme:**\n${scheme.map((x, i) => `${i + 1}. ${x.marks} marks — ${x.point}`).join('\n')}`,
      scheme,
      concept: 'main idea explanation',
      points: total,
      tolerance: 0,
      source: s,
      __difficulty: level,
      __topic: 0,
      __term: term.term
    });
  }
  return pool;
}

function buildCasePool(kb, level, practical) {
  const field = fieldOf(kb);
  const pool = [];
  const used = new Set();
  const total = POINTS.case;
  const add = (q) => {
    if (pool.length >= MAX_POOL) return;
    const key = promptKey(q.prompt);
    if (!key || used.has(key)) return;
    used.add(key);
    pool.push({ ...q, __difficulty: level, type: 'case', points: total, tolerance: 0 });
  };
  const weights = level === 'easy' ? [1.2, 1.4, 1.4, 1] : level === 'intermediate' ? [1.2, 1.5, 1.5, 1] : level === 'difficult' ? [1, 1.6, 1.7, 1.2] : [1, 1.8, 1.8, 1.4];

  const criteriaFor = () => {
    if (level === 'easy')
      return [
        { label: '(a) Correctly explain the term or idea', weight: weights[0] },
        { label: '(b) Key fact or process from the material', weight: weights[1] },
        { label: '(c) Correct link to the situation', weight: weights[2] },
        { label: '(d) Clear answer with a reason', weight: weights[3] }
      ];
    if (level === 'intermediate')
      return [
        { label: '(a) Accurate explanation of the concept', weight: weights[0] },
        { label: '(b) Process or relationship explained with evidence', weight: weights[1] },
        { label: '(c) Correct application to the situation', weight: weights[2] },
        { label: '(d) Supported conclusion or example', weight: weights[3] }
      ];
    if (level === 'difficult')
      return [
        { label: '(a) Correct principle identified', weight: weights[0] },
        { label: '(b) Sound analysis of the cause or factors', weight: weights[1] },
        { label: '(c) Correct working, values or application', weight: weights[2] },
        { label: '(d) Justified recommendation or conclusion', weight: weights[3] }
      ];
    return [
      { label: '(a) Accurate core concept and evidence', weight: weights[0] },
      { label: '(b) Critical analysis of factors, assumptions or trade-offs', weight: weights[1] },
      { label: '(c) Supported evaluation or calculation', weight: weights[2] },
      { label: '(d) Justified conclusion and practical implication', weight: weights[3] }
    ];
  };

  const terms = shuffled(kb.terms.filter((t) => t.term.length >= 4)).slice(0, 100);
  // Spread across topics.
  const byTopic = new Map();
  for (const t of terms) {
    const k = t.topic ?? 0;
    if (!byTopic.has(k)) byTopic.set(k, []);
    byTopic.get(k).push(t);
  }
  const ordered = [];
  for (let r = 0; r < 14; r++) for (const list of byTopic.values()) if (list[r]) ordered.push(list[r]);

  for (const term of ordered) {
    if (pool.length >= MAX_POOL) break;
    const support = supportForTerm(kb, term);
    if (!support.length) continue;
    if (LEVEL_INDEX[level] >= 2 && support.length < 2) continue;
    const topicName = topicTitle(kb, term.topic ?? 0);
    const related = relatedTerms(kb, term, 1)[0];
    const scheme = buildScheme(term, support, criteriaFor(), total);
    let scenario;
    let parts;
    if (level === 'easy') {
      scenario = `A student is preparing a short practical report on "${term.term}" in ${topicName}. A classmate asks how it works and why it matters in practice.`;
      parts = `Using your material, answer: (a) explain ${term.term} correctly, (b) give one key fact or process that shows how it works, (c) state one practical example from your material, and (d) say why this knowledge is useful.`;
    } else if (level === 'intermediate') {
      scenario = `A group must complete a practical task that depends on "${term.term}". The task did not give the expected result on the first attempt.`;
      parts = `Using your material, answer: (a) explain ${term.term} accurately, (b) describe the process or relationship involved, (c) apply it to the task and state what should happen, and (d) give one example from your material to support your answer.`;
    } else if (level === 'difficult') {
      scenario = `${scenarioContext(kb, field, term, term.freq || 0)}. The team must find out why the result is not meeting the expected value and decide what to do next.`;
      parts = `Using your material, answer: (a) identify the principle linked to ${term.term}, (b) analyse the factors that could cause the result${related ? `, including the role of ${related.term}` : ''}, (c) show the reasoning or calculation needed to check the result, and (d) recommend the next action with a reason.`;
    } else {
      scenario = `${scenarioContext(kb, field, term, (term.freq || 0) + 2)}. The decision has cost, safety and performance effects, and the available data are limited.`;
      parts = `Using your material, answer: (a) explain the underlying principle of ${term.term} with evidence, (b) critically analyse the factors, assumptions and limitations${related ? `, and compare the role of ${related.term}` : ''}, (c) evaluate the available options with correct reasoning or values, and (d) justify your final recommendation and state one practical implication.`;
    }
    const prompt = `Case study: ${scenario}\n\n${parts}`;
    const model = support.join(' ');
    add({
      prompt,
      answer: model,
      explanation: [
        `**Correct answer (model):** ${model}`,
        `**Why it earns full marks:** It explains ${term.term} accurately, uses evidence from the material, applies the idea to the scenario with correct reasoning${level === 'difficult' || level === 'expert' ? ', analyses causes and limitations,' : ','} and ends with a justified conclusion.`,
        `**Step-by-step approach:**\n(a) State the concept accurately.\n(b) Explain the process or factors using evidence from your material.\n(c) Apply the idea to the scenario with correct values or reasons.\n(d) Finish with a clear, justified recommendation or conclusion.`,
        `**Marking scheme:**\n${scheme.map((s, i) => `${i + 1}. ${s.marks} mark${s.marks === 1 ? '' : 's'} — ${s.point}`).join('\n')}`,
        `**Key concepts:** ${term.term}${related ? `, ${related.term}` : ''}, ${topicName}`
      ].join('\n'),
      scheme,
      concept: `${term.term} case ${level}`,
      source: support[0],
      __topic: term.topic ?? 0,
      __term: term.term
    });
  }

  // When formulas exist, add a calculation-based case study.
  if (LEVEL_INDEX[level] >= 2) {
    for (const f of kb.formulas) {
      if (pool.length >= MAX_POOL) break;
      const term = { term: f.name, topic: f.topic ?? 0 };
      const support = [f.source, ...kb.sentences.filter((s) => mentions(s, f.raw.split('=')[0].trim()))].filter(Boolean).slice(0, 3);
      if (!support.length) continue;
      const scheme = buildScheme(term, support, criteriaFor(), total);
      const scenario = field.civil
        ? `A site engineer must check a design using ${f.name} (${f.raw}). The field measurements were recorded by different team members, so the units may not match.`
        : `A project team must use ${f.name} (${f.raw}) to check a result. The given measurements use different units.`;
      const prompt = `Case study: ${scenario}\n\nUsing your material, answer: (a) explain the relation ${f.raw} and define each quantity, (b) describe how to rearrange it to find any unknown, (c) explain how you would check the units and the reasonableness of the result, and (d) state one assumption or limitation of the relation.`;
      add({
        prompt,
        answer: f.source || f.raw,
        explanation: `**Correct answer (model):** ${f.raw}. ${support.join(' ')}\n**Why it earns full marks:** It defines each symbol, rearranges correctly, checks units and quotes the value with its unit, and states an assumption.\n**Step-by-step approach:**\n(a) Identify the relation and each quantity.\n(b) Rearrange for the unknown.\n(c) Substitute with consistent units and calculate.\n(d) Check the size of the answer and state one assumption.\n**Marking scheme:**\n${scheme.map((s, i) => `${i + 1}. ${s.marks} mark${s.marks === 1 ? '' : 's'} — ${s.point}`).join('\n')}\n**Key concepts:** ${f.name}, units, assumptions`,
        scheme,
        concept: `${f.name} case calculation`,
        source: f.source,
        __topic: f.topic ?? 0,
        __term: f.name
      });
    }
  }

  if (!pool.length && kb.sentences.length) {
    const s = kb.topics[0]?.sentences?.[0] || kb.sentences[0];
    const scheme = splitMarks(total, [2, 3, 3, 2]).map((marks, i) => ({
      point: `${['Explain the main idea', 'Analyse the supporting evidence', 'Apply the idea to the scenario', 'Give a justified conclusion'][i]}: ${keywordsFrom(s, '', 3).join(', ')}`,
      marks
    }));
    pool.push({
      type: 'case',
      prompt: `Case study: A new student must apply the main idea of your material to a practical task. Explain the idea, apply it, and justify your answer using the material.`,
      answer: s,
      explanation: `**Correct answer (model):** ${s}\n**Why it earns full marks:** It states the main idea, applies it to the task and justifies the answer with evidence.\n**Marking scheme:**\n${scheme.map((x, i) => `${i + 1}. ${x.marks} marks — ${x.point}`).join('\n')}`,
      scheme,
      concept: 'main idea case',
      points: total,
      tolerance: 0,
      source: s,
      __difficulty: level,
      __topic: 0,
      __term: 'main idea'
    });
  }
  return pool;
}

// ---------- Practical mode wording ----------

function toPracticalQuestion(q) {
  if (q.type === 'mcq') return { ...q, prompt: `Practical task: ${q.prompt}` };
  if (q.type === 'fill')
    return {
      ...q,
      prompt: q.prompt.replace(/^Complete the missing key term in this statement from your material:\s*/i, 'Practical task: Complete the missing term or step from this procedure:\n\n')
    };
  if (q.type === 'numerical') return { ...q, prompt: `Practical task: ${q.prompt}` };
  return q;
}

// ---------- Main quiz builder ----------

function parseAvoidList(options, kb) {
  const items = [];
  const push = (prompt, concept) => {
    if (!prompt) return;
    items.push({ prompt: String(prompt), concept: String(concept || '') });
  };
  for (const a of options.avoid || []) {
    if (typeof a === 'string') push(a, '');
    else if (a && a.prompt) push(a.prompt, a.concept || '');
  }
  // Cross-quiz history keeps the engine from asking the same concept again.
  if (kb.materialId) {
    for (const h of knowledge.getHistory(kb.materialId, kb.userId)) push(h.prompt, h.concept || '');
  }
  return items;
}

function interleaveByTopic(list) {
  const groups = new Map();
  for (const q of shuffled(list)) {
    const topic = q.__topic ?? 0;
    if (!groups.has(topic)) groups.set(topic, []);
    groups.get(topic).push(q);
  }
  const keys = shuffled([...groups.keys()]);
  const out = [];
  let added = true;
  let round = 0;
  while (added) {
    added = false;
    for (const k of keys) {
      const g = groups.get(k);
      if (g && g[round]) {
        out.push(g[round]);
        added = true;
      }
    }
    round++;
  }
  return out;
}

function generateLocalQuiz(text, counts = {}, difficulty = 'intermediate', mode = 'standard', options = {}) {
  const level = normalizeLevel(difficulty);
  const materialInfo = options.materialInfo || {};
  let kb = options.knowledge || materialInfo.knowledge;
  if (!kb) kb = knowledge.buildKnowledge(text, { materialId: options.materialId || null });
  if (options.userId && !kb.userId) kb.userId = options.userId;
  if (!kb.ranked) {
    // Small safety for callers that pass an older analysis object.
    const a = knowledge.analyzeText(text);
    kb = { ...kb, sentences: kb.sentences || a.sentences, terms: kb.terms || a.terms, ranked: a.ranked, definitions: kb.definitions || knowledge.findDefinitions(a.sentences) };
  }
  if (!kb.sentences || kb.sentences.length < 3) {
    const err = new Error(
      'This material does not have enough readable text to build questions. Upload a text-based PDF, DOCX, PPTX or TXT file, or use a document with more text.'
    );
    err.status = 400;
    err.code = 'NOT_ENOUGH_TEXT';
    throw err;
  }

  const types = ['mcq', 'truefalse', 'fill', 'numerical', 'theory', 'case'];
  const wanted = {};
  for (const t of types) wanted[t] = Math.max(0, Math.min(MAX_POOL, Math.round(Number(counts[t]) || 0)));
  const total = types.reduce((n, t) => n + wanted[t], 0);
  if (total < 1) throw Object.assign(new Error('Choose at least one question to generate.'), { status: 400 });

  const practical = mode === 'practical';
  const avoidItems = parseAvoidList(options, kb);
  const avoidPromptKeys = new Set(avoidItems.map((a) => promptKey(a.prompt)).filter(Boolean));
  const avoidConceptKeys = new Set(avoidItems.map((a) => (a.concept ? conceptKey(a.concept) : '')).filter(Boolean));
  const avoidUnlabelledPrompts = avoidItems.filter((a) => !a.concept).map((a) => a.prompt).slice(0, 80);

  const pools = {
    mcq: buildMcqPool(kb, level),
    truefalse: buildTrueFalsePool(kb, level),
    fill: buildFillPool(kb, level),
    numerical: knowledge.numericProblems(kb, level).filter((q) => q.__difficulty === level),
    theory: buildTheoryPool(kb, level, practical),
    case: buildCasePool(kb, level, practical)
  };
  for (const t of types) {
    for (const q of pools[t]) {
      const key = promptKey(q.prompt);
      const ck = q.concept ? conceptKey(q.concept) : '';
      // True/false concept labels are coarse (for example "rate statement"), so
      // avoid repeats by prompt and let selection pick a different statement.
      q.__repeat = avoidPromptKeys.has(key) || (q.type !== 'truefalse' && ck && avoidConceptKeys.has(ck));
      q.__similar = !q.__repeat && avoidUnlabelledPrompts.some((p) => similarPrompts(q.prompt, p));
      q.__type = q.type;
      // Do not ask two percentage questions on the same value in one quiz.
      if (ck.startsWith('percent:')) q.__group = ck.split(':').slice(0, 2).join(':');
    }
  }

  const picked = [];
  const seenPrompt = new Set();
  const seenConcept = new Set();
  const termUses = new Map();
  const groupUses = new Map();
  const termCap = Math.max(2, Math.ceil(total / 6));
  const canTake = (q, allowRepeat) => {
    const key = promptKey(q.prompt);
    if (!key || seenPrompt.has(key)) return false;
    if (!allowRepeat && (q.__repeat || q.__similar)) return false;
    const ck = q.concept ? conceptKey(q.concept) : '';
    if (!allowRepeat && ck && seenConcept.has(ck)) return false;
    if (ck && seenConcept.has(ck)) return false;
    const term = promptKey(q.__term || '');
    if (term && (termUses.get(term) || 0) >= termCap) return false;
    if (q.__group && groupUses.has(q.__group)) return false;
    return true;
  };
  const take = (type, n, allowRepeat) => {
    let taken = 0;
    const pool = interleaveByTopic(pools[type] || []);
    for (const q of pool) {
      if (taken >= n) break;
      if (q.__used) continue;
      if (!canTake(q, allowRepeat)) continue;
      q.__used = true;
      seenPrompt.add(promptKey(q.prompt));
      const ck = q.concept ? conceptKey(q.concept) : '';
      if (ck) seenConcept.add(ck);
      const term = promptKey(q.__term || '');
      if (term) termUses.set(term, (termUses.get(term) || 0) + 1);
      if (q.__group) groupUses.set(q.__group, true);
      picked.push(q);
      taken++;
    }
    return taken;
  };
  // Use fresh questions first. Reuse old ones only if the material runs out.
  for (const allowRepeat of [false, true]) {
    for (const t of types) {
      const have = picked.filter((p) => p.type === t).length;
      const need = Math.max(0, wanted[t] - have);
      if (need) take(t, need, allowRepeat);
    }
  }

  function capOption(s) {
    const str = String(s || '').trim();
    if (!str) return str;
    return str.charAt(0).toUpperCase() + str.slice(1);
  }
  const questions = shuffled(picked).map((raw) => {
    const q = {};
    for (const [k, v] of Object.entries(raw)) {
      if (k.startsWith('__') || k === 'used') continue;
      q[k] = v;
    }
    if (q.type === 'mcq' && Array.isArray(q.options)) {
      const isTermOption = (s) => {
        const t = String(s || '').trim();
        return t && !t.includes('=') && !/^[\d.,eE+\-]+$/.test(t);
      };
      if (q.options.every(isTermOption)) {
        q.options = q.options.map(capOption);
        q.answer = capOption(q.answer);
      }
    }
    if (practical && q.type !== 'case') return toPracticalQuestion(q);
    if (q.type === 'mcq' && Array.isArray(q.options)) {
      const idx = q.options.findIndex((o) => String(o) === String(q.answer));
      q.answer_key = idx >= 0 ? String.fromCharCode(65 + idx) : '';
    }
    if (q.type === 'truefalse') q.answer_key = String(q.answer).toLowerCase() === 'true' ? 'A' : 'B';
    return q;
  });

  if (!questions.length) {
    const err = new Error('The built-in engine could not create questions from this material. Try a longer document or add an AI key for richer questions.');
    err.status = 422;
    throw err;
  }
  if (kb.materialId) knowledge.recordBank(kb.materialId, questions, level);
  return { questions, engine: 'builtin' };
}

// ---------- Study Hub answers (built-in) ----------

function topicFromQuestion(question) {
  const words = String(question || '')
    .replace(/[^\w\s'-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
  // Drop stop words but keep a trailing phrase of meaningful words.
  const kept = words.filter((w) => !QUESTION_WORDS.has(w.toLowerCase()) && w.length > 1);
  return kept.slice(0, 6).join(' ');
}

function relevantSentences(analysis, topic, n = 4) {
  const keys = topic
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !QUESTION_WORDS.has(w));
  if (!keys.length) return analysis.ranked.slice(0, n).map((r) => r.s);
  const scored = analysis.ranked
    .map((r) => {
      const lower = r.s.toLowerCase();
      let hits = 0;
      for (const k of keys) {
        if (lower.includes(k)) hits += 1;
        else if (k.length > 5 && lower.includes(k.slice(0, Math.max(5, k.length - 2)))) hits += 0.4;
      }
      return { ...r, hits, total: hits * 10 + r.score };
    })
    .filter((r) => r.hits > 0)
    .sort((a, b) => b.total - a.total);
  if (!scored.length) return analysis.ranked.slice(0, n).map((r) => r.s);
  return scored.slice(0, n).map((r) => r.s);
}

function bullets(items) {
  return items.map((s) => `- ${s}`).join('\n');
}

function summarizeLocal(text, title) {
  const analysis = analyze(text);
  if (analysis.sentences.length < 2) {
    return 'This material has very little readable text. If it is a scanned PDF, its text may not be readable. Upload a text-based file or type the notes you want to summarise.';
  }
  const n = Math.min(7, Math.max(3, Math.round(analysis.sentences.length / 6)));
  const main = topSentences(analysis.sentences, n);
  const termsLine = analysis.terms.slice(0, 8).map((t) => t.term).join(', ');
  return [
    `### Summary of "${title}"`,
    '',
    bullets(main),
    termsLine ? `\n**Key terms in this material:** ${termsLine}` : '',
    `\n_${analysis.sentences.length} readable statements were found in this document._`
  ]
    .filter((x) => x !== '')
    .join('\n');
}

function explainLocal(text, question, title, mode) {
  const analysis = analyze(text);
  if (analysis.sentences.length < 2) {
    return 'This material has very little readable text. If it is a scanned PDF, its text may not be readable. Upload a text-based file, then ask again.';
  }
  const topic = topicFromQuestion(question) || title;
  const relevant = relevantSentences(analysis, topic, mode === 'steps' ? 6 : 4);
  const main = topSentences(analysis.sentences, 5);
  const defs = findDefinitions(analysis.sentences).filter((d) => {
    const k = topic.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
    return k.some((w) => d.term.toLowerCase().includes(w));
  });

  if (mode === 'steps') {
    const steps = relevant.length >= 2 ? relevant : main;
    const lines = [`### Step by step: ${topic}`, '', 'Here is the order your material gives:', ''];
    steps.forEach((s, i) => lines.push(`**Step ${i + 1}.** ${s}`, ''));
    lines.push('**Remember this order.** Try to explain each step aloud in your own words before you move to the next one.');
    return lines.join('\n');
  }

  const lines = [`### ${topic}`, ''];
  if (defs.length) {
    lines.push(`**Definition from your material:** ${defs[0].sentence}`, '');
  }
  lines.push('**What your material says:**', '', bullets(relevant), '');
  if (topic && topic.toLowerCase() !== (title || '').toLowerCase()) {
    lines.push('**To remember it:**', `1. Say what "${topic}" is in one sentence.`, '2. Name its main parts or features from the points above.', '3. Give one example from your lecture notes.', '');
  }
  const others = main.filter((s) => !relevant.includes(s)).slice(0, 3);
  if (others.length) {
    lines.push('**Related points from the same material:**', '', bullets(others), '');
  }
  lines.push('**Test yourself:** Close this answer and write down the main idea in two sentences. Then open it again and compare.');
  return lines.join('\n');
}

function practiceLocal(text, question, title) {
  const topic = topicFromQuestion(question);
  let quiz;
  try {
    quiz = generateLocalQuiz(text, { mcq: 2, fill: 1, numerical: 1, theory: 1 }, 'intermediate');
  } catch (err) {
    return err.message;
  }
  const lines = [`### Practice questions${topic ? ` on ${topic}` : ''}`, ''];
  quiz.questions.slice(0, 5).forEach((q, i) => {
    const label = { mcq: 'Multiple choice', truefalse: 'True or false', fill: 'Fill in the blank', numerical: 'Numerical', theory: 'Theory', case: 'Case study' }[q.type] || q.type;
    lines.push(`**${i + 1}. ${label}** — ${q.prompt}`, '');
    if (q.options) lines.push(...q.options.map((o) => `- ${o}`), '');
    lines.push(`**Answer:** ${q.answer}`, '');
    if (q.explanation) lines.push(`**Why:** ${q.explanation}`, '');
  });
  return lines.join('\n');
}

function localStudyAnswer({ mode, message, title, text }) {
  if (mode === 'summarize' || (!String(message || '').trim() && mode !== 'practice')) {
    if (!text) return 'Select one of your uploaded materials first. Then I can summarise it for you.';
    return summarizeLocal(text, title || 'your material');
  }
  if (mode === 'practice') {
    if (!text) return 'Select one of your uploaded materials first. Then I can make practice questions for you.';
    return practiceLocal(text, message, title);
  }
  if (!text) {
    return [
      '### I need your lecture material',
      '',
      'The built-in study engine answers from your uploaded materials only.',
      '',
      '- Open **Materials** and upload the lecture slides, PDF or notes on this topic.',
      '- Pick that material at the top of the Study Hub, then ask your question again.',
      '',
      'To get AI answers even without materials, add a free API key in **Profile → Study engine** (OpenRouter free model works well).',
      '- Ask me to **explain**, give **step-by-step** help, **summarise** your notes or make **practice questions** once you have material.'
    ].join('\n');
  }
  return explainLocal(text, message, title, mode);
}

module.exports = {
  STOP,
  QUESTION_WORDS,
  splitSentences,
  analyze,
  topSentences,
  findDefinitions,
  buildTrueFalsePool,
  generateLocalQuiz,
  localStudyAnswer,
  summarizeLocal,
  explainLocal,
  practiceLocal,
  escapeRegExp
};
