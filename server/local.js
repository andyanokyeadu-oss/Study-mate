// Built-in study engine. Works with no external AI key: it reads the student's
// material and builds summaries, explanations, practice questions and quizzes.

const STOP = new Set(
  `a about above after again against all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours yourself yourselves`.split(
    /\s+/
  )
);

// Common verbs and filler nouns are not study terms. They should never become a
// quiz answer or the topic of a question.
const NON_TERM = new Set(
  `place takes take occur occurs produce produces increase increases decrease allow allows absorbs absorb reflects reflect fixes fix converts convert formed form called called used uses use shown show given give known made make means mean found find following include includes process processes following`.split(
    /\s+/
  )
);

const QUESTION_WORDS = new Set(
  `explain summarise summarize summary describe discuss define definition what how why steps step clearly simple words difference between concept concepts example examples please about tell give provide show help understand topic topics practice questions question generate with and the a an of in on for to is are do does can you me my i it this that these those from into by as at or be been being there their them then than also some any more most much many few little own same so such only just very too up out off over under again further once here when where which who whom whose what why how all each every both either neither no nor not main material materials lecture lectures slide slides notes note document documents file files`.split(
    /\s+/
  )
);

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitSentences(text) {
  const raw = String(text || '')
    .replace(/\r/g, '\n')
    .split(/\n+/)
    .flatMap((line) => {
      const l = line.replace(/[ \t]+/g, ' ').trim();
      if (!l || l.length < 25) return [];
      if (/^(slide|speaker notes|slide \d+)\s*:?$/i.test(l)) return [];
      return l.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/);
    });
  const out = [];
  const seen = new Set();
  for (let s of raw) {
    s = s.replace(/^[•▪◦*\-–—]\s+/, '').replace(/\s+/g, ' ').trim();
    const words = s.split(' ').filter(Boolean);
    if (words.length < 4 || s.length < 25 || s.length > 480) continue;
    const letters = (s.match(/[A-Za-z]/g) || []).length;
    if (letters / s.length < 0.55) continue;
    const key = s.toLowerCase().replace(/[^a-z0-9 ]/g, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

function analyze(text) {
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
  // Named phrases such as "Calvin cycle" or "light-dependent reactions" must
  // stay whole. Find a lower-case word that always follows a capitalised word.
  const followers = new Map();
  for (const s of sentences) {
    for (const m of s.matchAll(/\b([A-Z][A-Za-z'-]{2,})\s+([a-z][a-z'-]{2,})\b/g)) {
      const first = m[1].toLowerCase();
      const second = m[2].toLowerCase();
      if (STOP.has(first) || STOP.has(second) || NON_TERM.has(second)) continue;
      // A capitalised word in the middle of a sentence usually starts a proper
      // name ("the Calvin cycle"). Join it to the noun that follows.
      if (!s.slice(0, m.index).trim() || /[.!?]\s*$/.test(s.slice(0, m.index))) continue;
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

function topSentences(sentences, n) {
  const a = analyze(sentences.join('\n'));
  return a.ranked.slice(0, n).sort((x, y) => x.i - y.i).map((r) => r.s);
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
  return s.replace(/\s+/g, ' ').trim();
}

const MAX_POOL = 150;
const POINTS = { mcq: 1, truefalse: 1, fill: 1, numerical: 2, theory: 5, case: 10 };

function pickDistractors(terms, target, sentence, n = 3) {
  const candidates = terms.filter((t) => t.key !== target.key && !mentions(sentence, t.term));
  const byLen = candidates.slice().sort((a, b) => Math.abs(a.term.length - target.term.length) - Math.abs(b.term.length - target.term.length));
  const near = byLen.slice(0, 12);
  const out = [];
  for (const t of shuffled(near)) {
    if (out.length >= n) break;
    out.push(t.term);
  }
  return out;
}

// Build MCQ and fill pools together so the same sentence and term is never
// asked twice in one quiz. Each sentence gives one blank first, then more
// blanks only if the material is short. Sentence order is shuffled so new
// quizzes draw from more of the material.
function buildClozePools(analysis) {
  const { terms, ranked } = analysis;
  const mcq = [];
  const fill = [];
  const used = new Set();
  const termUses = new Map();
  const sentenceUsedBy = new Map();
  const MAX_TERM_USES = 6;
  const ordered = shuffled(ranked);

  const claim = (target, sentence) => {
    if (target.term.length < 4) return null;
    if ((termUses.get(target.key) || 0) >= MAX_TERM_USES) return null;
    const blanked = blankTerm(sentence, target.term);
    if (!blanked.includes('_____')) return null;
    const key = `${sentence.toLowerCase()}|${target.key}`;
    if (used.has(key)) return null;
    return { key, blanked };
  };
  const mark = (key, target, sentence, type) => {
    used.add(key);
    termUses.set(target.key, (termUses.get(target.key) || 0) + 1);
    sentenceUsedBy.set(sentence, type);
  };

  // Cloze MCQs: pick the best word to complete the sentence.
  for (let pass = 0; pass < 3 && mcq.length < MAX_POOL; pass++) {
    for (const r of ordered) {
      if (mcq.length >= MAX_POOL) break;
      if (pass === 0 && sentenceUsedBy.has(r.s)) continue;
      for (const target of sentenceTerms(r.s, terms)) {
        const slot = claim(target, r.s);
        if (!slot) continue;
        const distractors = pickDistractors(terms, target, r.s);
        if (distractors.length < 3) continue;
        const prompt = `Choose the best word or phrase to complete the sentence from your material:\n\n"${slot.blanked}"`;
        mcq.push({
          type: 'mcq',
          prompt: cleanQuestionText(prompt),
          options: shuffled([target.term, ...distractors]),
          answer: target.term,
          explanation: `**Correct answer:** ${target.term}\n**Why it is correct:** The statement from your material reads: "${r.s}"\n**Key concept to remember:** ${target.term} is a key term in this topic.`,
          concept: target.term,
          points: POINTS.mcq,
          tolerance: 0
        });
        mark(slot.key, target, r.s, 'mcq');
        break;
      }
    }
  }

  // Definition MCQs: which statement best describes this term?
  const defs = findDefinitions(analysis.sentences);
  if (defs.length >= 4) {
    const asked = new Set();
    for (const def of shuffled(defs)) {
      if (mcq.length >= MAX_POOL) break;
      const prompt = `Which of the following best describes "${def.term}"?`;
      if (asked.has(prompt)) continue;
      const correct = shorten(def.sentence);
      const others = [...new Set(defs.filter((d) => d.key !== def.key).map((d) => shorten(d.sentence)))].filter((s) => s !== correct);
      const wrong = shuffled(others).slice(0, 3);
      if (wrong.length < 3) continue;
      asked.add(prompt);
      mcq.push({
        type: 'mcq',
        prompt,
        options: shuffled([correct, ...wrong]),
        answer: correct,
        explanation: `**Correct answer:** ${correct}\n**Why it is correct:** This is the definition your material gives for "${def.term}".\n**Key concept to remember:** Learn the precise wording of key definitions; examiners look for the exact technical term and its meaning.`,
        concept: `${def.term} definition`,
        points: POINTS.mcq,
        tolerance: 0
      });
    }
  }

  // Fill questions: prefer sentences that the MCQ cloze questions did not use.
  for (let pass = 0; pass < 3 && fill.length < MAX_POOL; pass++) {
    for (const r of ordered) {
      if (fill.length >= MAX_POOL) break;
      if (pass === 0 && sentenceUsedBy.has(r.s)) continue;
      if (pass === 1 && sentenceUsedBy.get(r.s) === 'fill') continue;
      for (const target of sentenceTerms(r.s, terms)) {
        const slot = claim(target, r.s);
        if (!slot) continue;
        const prompt = `Complete the missing key term in this statement from your material:\n\n"${slot.blanked}"`;
        fill.push({
          type: 'fill',
          prompt: cleanQuestionText(prompt),
          answer: target.term,
          explanation: `**Correct answer:** ${target.term}\n**Why it is correct:** The complete statement from your material reads: "${r.s}"\n**Key concept to remember:** ${target.term} is a key term in this topic.`,
          concept: `${target.term} missing term`,
          points: POINTS.fill,
          tolerance: 0
        });
        mark(slot.key, target, r.s, 'fill');
        break;
      }
    }
  }

  return { mcq: shuffled(mcq), fill: shuffled(fill) };
}

function buildNumericalPool(analysis) {
  const { sentences } = analysis;
  const pool = [];
  const used = new Set();
  const skipBefore = /\b(figure|fig|table|chapter|unit|slide|page|section|equation|eq|model|week|part|no|level|year|grade)\s*\.?\s*$/i;
  for (const sentence of sentences) {
    if (pool.length >= MAX_POOL) break;
    if (/^(slide|week|chapter)\b/i.test(sentence)) continue;
    const re = /(?<![\w.])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(\s*%|\s*percent)?/g;
    let m;
    while ((m = re.exec(sentence))) {
      const before = sentence.slice(0, m.index);
      if (skipBefore.test(before)) continue;
      if (/\b(19|20)\d{2}\b/.test(m[1]) && /(in|since|from|year|by)\s*$/i.test(before)) continue;
      const raw = m[1];
      const unit = (m[2] || '').trim();
      const numeric = raw.replace(/,/g, '');
      const blanked = sentence.slice(0, m.index) + '_____' + (unit && !raw.includes('%') ? ' ' + unit : '') + sentence.slice(m.index + m[0].length);
      const prompt = `Find the missing value from your material:\n\n"${blanked}"`;
      if (used.has(prompt) || /_____\s*_____/.test(blanked)) continue;
      used.add(prompt);
      pool.push({
        type: 'numerical',
        prompt: cleanQuestionText(prompt),
        answer: numeric,
        explanation: `**Correct answer:** ${numeric}${unit && !raw.includes('%') ? ` ${unit}` : raw.includes('%') ? '%' : ''}\n**Why it is correct:** This is the value your material gives in the statement: "${sentence}"\n**Step-by-step:** 1) Read the statement from your material. 2) Find the quantity asked for. 3) State the value with its unit.\n**Key concept to remember:** Always give a number with its unit and check that the value makes sense.`,
        concept: `value: ${shorten(sentence, 40)}`,
        points: POINTS.numerical,
        tolerance: numeric.includes('.') ? 0.01 : 0
      });
    }
  }
  return shuffled(pool);
}

function toPracticalQuestion(q) {
  if (q.type === 'mcq') return { ...q, prompt: `Practical task: ${q.prompt}` };
  if (q.type === 'fill') return { ...q, prompt: q.prompt.replace(/^Complete the missing key term in this statement from your material:\s*/i, 'Practical task: Complete the missing term or step from this procedure: ') };
  if (q.type === 'numerical') return { ...q, prompt: q.prompt.replace(/^Find the missing value from your material:\s*/i, 'Practical task: You must find the missing value to finish this procedure. Work it out from your material: ') };
  return q;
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

// True / false pool: true statements come straight from the material. False
// statements swap a defined term for another defined term, so they are clearly
// false and the material shows why.
function buildTrueFalsePool(analysis) {
  const pool = [];
  const used = new Set();
  const defs = findDefinitions(analysis.sentences).filter((d) => d.term.length >= 4 && d.sentence.length >= 30);
  const add = (prompt, answer, why, concept) => {
    const key = prompt.toLowerCase();
    if (used.has(key) || pool.length >= MAX_POOL) return;
    used.add(key);
    pool.push({
      type: 'truefalse',
      prompt,
      options: ['True', 'False'],
      answer,
      explanation: `**Correct answer:** ${answer}\n**Why it is correct:** ${why}\n**Key concept to remember:** Check each statement against the exact wording of your material.`,
      concept,
      points: POINTS.truefalse,
      tolerance: 0
    });
  };
  for (const def of shuffled(defs)) {
    if (pool.length >= MAX_POOL) break;
    add(`True or false: ${def.sentence}`, 'True', `Your material states: "${def.sentence}"`, `${def.term} statement`);
    const other = defs.find((d) => d.key !== def.key && mentions(def.sentence, d.term) === false);
    if (other) {
      const swapped = def.sentence.replace(new RegExp(`\\b${escapeRegExp(def.term)}\\b`, 'i'), other.term);
      if (swapped !== def.sentence) {
        add(`True or false: ${swapped}`, 'False', `The statement is false. Your material says: "${def.sentence}"`, `${def.term} statement`);
      }
    }
  }
  if (pool.length < 20) {
    for (const r of shuffled(analysis.ranked).slice(0, 40)) {
      if (pool.length >= MAX_POOL) break;
      if (r.s.length < 40 || r.s.length > 240) continue;
      add(`True or false: ${r.s}`, 'True', `Your material states: "${r.s}"`, shorten(r.s, 50));
    }
  }
  return shuffled(pool);
}

function splitMarks(total, n) {
  const out = [];
  let left = total;
  for (let i = 0; i < n; i++) {
    const marks = i === n - 1 ? left : Math.max(0.5, Math.round((total / n) * 2) / 2);
    out.push(Math.min(left, marks));
    left = Math.max(0, left - out[i]);
  }
  return out;
}

function supportForTerm(analysis, term) {
  const { sentences, freq } = analysis;
  const related = sentences
    .filter((s) => mentions(s, term.term))
    .sort((a, b) => {
      const score = (s) => (s.match(/[A-Za-z]+/g) || []).reduce((n, w) => n + (freq.get(w.toLowerCase()) || 0), 0);
      return score(b) - score(a);
    })
    .slice(0, 4);
  return related.length ? related : analysis.ranked.slice(0, 2).map((r) => r.s);
}

const LEVEL_NAMES = { easy: 'easy', intermediate: 'intermediate', difficult: 'difficult', expert: 'expert', medium: 'intermediate', hard: 'difficult' };

// Written questions (theory and case study) with a marking scheme built from
// the supporting sentences of the material. The level changes what the
// examiner asks the student to do.
function buildWrittenPool(analysis, difficulty, kind, practical) {
  const level = LEVEL_NAMES[difficulty] || 'intermediate';
  const pool = [];
  const used = new Set();
  const isCase = kind === 'case';
  const totalPoints = isCase ? POINTS.case : POINTS.theory;
  for (const t of analysis.terms) {
    if (pool.length >= MAX_POOL) break;
    if (t.term.length < 4) continue;
    const support = supportForTerm(analysis, t.term);
    const marks = splitMarks(totalPoints, Math.min(4, Math.max(2, support.length)));
    const scheme = marks.map((m, i) => ({
      point: shorten(
        support[i] || (i === marks.length - 1 ? 'A clear concluding statement linked to the material' : `A correct explanation point about "${t.term}"`),
        160
      ),
      marks: m
    }));
    let prompt;
    if (isCase) {
      const scenario =
        level === 'easy' || level === 'intermediate'
          ? `A student is preparing a short practical report on "${t.term}". A classmate asks how it works and why it matters in practice.`
          : level === 'difficult'
          ? `A project team must apply "${t.term}" to a real task. The current plan uses it, but the expected result has not been met.`
          : `A lecturer asks a student to evaluate "${t.term}" in an assignment. The student must judge its importance, analyse its limits, and support the judgement with evidence.`;
      prompt = `Case study: ${scenario}\n\nUsing your material, answer: (a) explain ${t.term} correctly, (b) apply it to this situation with reasons or values, and (c) state one conclusion or limitation.`;
    } else if (practical) {
      prompt =
        level === 'easy'
          ? `Practical case: During a practical session, your partner is not sure what "${t.term}" means. Explain it, and say why it matters in the procedure. Use your material.`
          : `Practical case: Your supervisor asks you to use "${t.term}" in a real task. Describe the steps you would take, what you would check, and why each step matters. Use your material.`;
    } else if (level === 'easy') {
      prompt = `Define "${t.term}" and state one key fact about it from your material.`;
    } else if (level === 'intermediate') {
      prompt = `Explain "${t.term}" in your own words. Describe how it works or what it involves, and give one example from your material.`;
    } else if (level === 'difficult') {
      prompt = `"${t.term}" — analyse its role in this topic. Explain the underlying process, why it matters, and apply it to an example from your material.`;
    } else {
      prompt = `Evaluate the importance and limitations of "${t.term}" in this subject. Construct a reasoned argument supported by evidence from your material, and suggest one implication for practice or further study.`;
    }
    const key = prompt.toLowerCase();
    if (used.has(key)) continue;
    used.add(key);
    const explanation = `**Correct answer (model):** ${support.join(' ')}\n**Why it earns full marks:** It states what ${t.term} is, explains the process in the material, and supports the answer with the evidence above.\n**Marking scheme:** ${scheme.map((s, i) => `${i + 1}) ${s.marks} mark${s.marks === 1 ? '' : 's'} — ${shorten(s.point, 90)}`).join(' ')}`;
    pool.push({
      type: isCase ? 'case' : 'theory',
      prompt,
      answer: support.join(' '),
      explanation,
      scheme,
      concept: `${t.term} ${isCase ? 'case analysis' : level}`,
      points: totalPoints,
      tolerance: 0
    });
  }
  if (!pool.length && analysis.ranked.length) {
    const s = analysis.ranked[0].s;
    const marks = splitMarks(totalPoints, 2);
    const scheme = [{ point: shorten(s, 160), marks: marks[0] }, { point: 'A clear concluding statement linked to the material', marks: marks[1] }];
    pool.push({
      type: isCase ? 'case' : 'theory',
      prompt: isCase
        ? 'Case study: A new student must apply the main idea of your material to a practical task. Explain the idea, apply it, and justify your answer using the material.'
        : 'Summarise the main idea of the material in your own words and support it with details from the material.',
      answer: s,
      explanation: `**Correct answer (model):** ${s}\n**Why it earns full marks:** It states the main idea clearly and supports it with evidence from the material.`,
      scheme,
      concept: 'main idea',
      points: totalPoints,
      tolerance: 0
    });
  }
  return shuffled(pool);
}

function generateLocalQuiz(text, counts = {}, difficulty = 'medium', mode = 'standard', options = {}) {
  const avoid = new Set((options.avoid || []).map(promptKey).filter(Boolean));
  const analysis = analyze(text);
  if (analysis.sentences.length < 3) {
    const err = new Error(
      'This material does not have enough readable text to build questions. Upload a text-based PDF, DOCX, PPTX or TXT file, or use a document with more text.'
    );
    err.status = 400;
    err.code = 'NOT_ENOUGH_TEXT';
    throw err;
  }
  const types = ['mcq', 'truefalse', 'fill', 'numerical', 'theory', 'case'];
  const wanted = {};
  for (const t of types) wanted[t] = Math.max(0, Math.min(MAX_POOL, Number(counts[t]) || 0));
  const total = types.reduce((n, t) => n + wanted[t], 0);
  if (total < 1) throw Object.assign(new Error('Choose at least one question to generate.'), { status: 400 });

  const practical = mode === 'practical';
  const level = LEVEL_NAMES[difficulty] || 'intermediate';
  const cloze = buildClozePools(analysis);
  const pools = {
    mcq: cloze.mcq,
    truefalse: buildTrueFalsePool(analysis),
    fill: cloze.fill,
    numerical: buildNumericalPool(analysis),
    theory: buildWrittenPool(analysis, level, 'theory', practical),
    case: buildWrittenPool(analysis, level, 'case', practical)
  };
  const order = ['mcq', 'truefalse', 'fill', 'numerical', 'theory', 'case'];
  for (const t of order) {
    for (const item of pools[t]) item.__repeat = avoid.has(promptKey(item.prompt));
  }
  const picked = [];
  const seen = new Set();
  const seenConcepts = new Set();
  const take = (type, n, allowRepeat) => {
    let taken = 0;
    const pool = pools[type];
    for (let i = 0; i < pool.length && taken < n; i++) {
      const item = pool[i];
      if (item.used) continue;
      if (!allowRepeat && item.__repeat) continue;
      const key = promptKey(item.prompt);
      if (!key || seen.has(key)) continue;
      const ck = promptKey(item.concept || '');
      if (ck && seenConcepts.has(ck)) continue;
      seen.add(key);
      if (ck) seenConcepts.add(ck);
      item.used = true;
      picked.push(item);
      taken++;
    }
    return taken;
  };
  // Use new questions first. Reuse old questions only if the material runs out.
  for (const allowRepeat of [false, true]) {
    for (const t of order) {
      const need = Math.max(0, wanted[t] - picked.filter((p) => p.type === t).length);
      if (need) take(t, need, allowRepeat);
    }
  }
  const questions = shuffled(picked).map(({ used, __repeat, ...q }) => (practical && q.type !== 'case' ? toPracticalQuestion(q) : q));
  if (!questions.length) {
    const err = new Error('The built-in engine could not create questions from this material. Try a longer document or add an AI key for richer questions.');
    err.status = 422;
    throw err;
  }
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
    return 'This material has very little readable text. If it is a scanned PDF, the text may not be readable. Upload a text-based file, then ask again.';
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
    quiz = generateLocalQuiz(text, { mcq: 2, fill: 1, numerical: 1, theory: 1 }, 'medium');
  } catch (err) {
    return err.message;
  }
  const lines = [`### Practice questions${topic ? ` on ${topic}` : ''}`, ''];
  quiz.questions.slice(0, 5).forEach((q, i) => {
    const label = { mcq: 'Multiple choice', fill: 'Fill in the blank', numerical: 'Numerical', theory: 'Theory' }[q.type];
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
      '- Ask me to **explain**, give **step-by-step** help, **summarise** your notes or make **practice questions** once you have material.',
    ].join('\n');
  }
  return explainLocal(text, message, title, mode);
}

module.exports = { STOP, QUESTION_WORDS, splitSentences, analyze, topSentences, findDefinitions, generateLocalQuiz, localStudyAnswer, summarizeLocal, explainLocal, practiceLocal, escapeRegExp };
