const { db } = require('./db');
const { localStudyAnswer, generateLocalQuiz } = require('./local');
const { analyzeMaterial, materialOutline } = require('./material');
const { TYPES, TYPE_POINTS, normalizeDifficulty, normalizeQuestions, promptKey, conceptKey, similarPrompts, cleanStr } = require('./exam');

const TIMEOUT_MS = 90000;
const DEFAULT_BASE = 'https://api.openai.com/v1';
const DEFAULT_MODELS = { openai: 'gpt-4o-mini', anthropic: 'claude-sonnet-4-5' };
// Free AI that needs no key. Pollinations gives a small daily free limit per network.
const FREE_BASE = 'https://text.pollinations.ai/openai';
const FREE_MODEL = 'openai-fast';
// Free-key services. The key prefix tells us which service a key belongs to.
const KEY_PRESETS = [
  { prefix: 'sk-or-', base: 'https://openrouter.ai/api/v1', model: 'nvidia/nemotron-3-ultra-550b-a55b:free' },
  { prefix: 'gsk_', base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  { prefix: 'AIza', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash' }
];

function inferPreset(key) {
  const k = String(key || '').trim();
  if (!k) return null;
  return KEY_PRESETS.find((p) => k.startsWith(p.prefix)) || null;
}

function envProvider() {
  const openaiKey = process.env.AI_API_KEY || process.env.OPENAI_API_KEY;
  if (openaiKey) {
    return {
      type: 'openai',
      key: openaiKey,
      base: (process.env.AI_BASE_URL || process.env.OPENAI_BASE_URL || DEFAULT_BASE).replace(/\/+$/, ''),
      model: process.env.AI_MODEL || DEFAULT_MODELS.openai,
      source: 'server'
    };
  }
  if (process.env.ANTHROPIC_API_KEY) {
    return { type: 'anthropic', key: process.env.ANTHROPIC_API_KEY, model: process.env.AI_MODEL || DEFAULT_MODELS.anthropic, source: 'server' };
  }
  return null;
}

function freeProvider() {
  return {
    type: 'pollinations',
    key: process.env.POLLINATIONS_API_KEY || '',
    base: (process.env.FREE_AI_BASE_URL || FREE_BASE).replace(/\/+$/, ''),
    model: process.env.FREE_AI_MODEL || FREE_MODEL,
    source: 'free'
  };
}

function userProvider(userId) {
  if (!userId) return null;
  let row;
  try {
    row = db.prepare('SELECT provider, api_key, base_url, model FROM ai_settings WHERE user_id = ?').get(userId);
  } catch {
    return null;
  }
  if (!row || !row.api_key) return null;
  if (row.provider === 'anthropic') {
    return { type: 'anthropic', key: row.api_key, model: row.model || DEFAULT_MODELS.anthropic, source: 'user' };
  }
  const inferred = inferPreset(row.api_key);
  return {
    type: 'openai',
    key: row.api_key,
    base: (row.base_url || inferred?.base || DEFAULT_BASE).replace(/\/+$/, ''),
    model: row.model || inferred?.model || DEFAULT_MODELS.openai,
    source: 'user'
  };
}

function getProvider(userId) {
  return userProvider(userId) || envProvider() || freeProvider();
}

function providerInfo(userId) {
  const p = getProvider(userId);
  if (!p) return { available: false, provider: 'builtin', label: 'Built-in study engine', source: 'builtin' };
  return {
    available: true,
    provider: p.type === 'pollinations' ? 'free' : p.type,
    label: p.source === 'free' ? 'Free AI' : 'AI',
    model: p.model,
    source: p.source || 'server'
  };
}

async function chat(messages, { maxTokens = 1800, temperature = 0.4, userId = null, timeoutMs = TIMEOUT_MS, provider = null } = {}) {
  const p = provider || getProvider(userId);
  if (!p) return null;
  const signal = AbortSignal.timeout(timeoutMs);
  let res;
  const openAiStyle = p.type === 'openai' || p.type === 'pollinations';
  try {
    if (openAiStyle) {
      const headers = { 'content-type': 'application/json' };
      if (p.key) headers.authorization = `Bearer ${p.key}`;
      res = await fetch(p.type === 'pollinations' ? p.base : `${p.base}/chat/completions`, {
        method: 'POST',
        signal,
        headers,
        body: JSON.stringify({ model: p.model, messages, temperature, max_tokens: maxTokens })
      });
    } else {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const rest = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', 'x-api-key': p.key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: p.model, max_tokens: maxTokens, temperature, system, messages: rest })
      });
    }
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') throw new Error('The AI service did not reply in time.');
    throw new Error('Could not reach the AI service. Check your internet connection and the base URL.');
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    if (res.status === 402 || /FREE_LIMIT/i.test(body)) throw new Error('The free AI daily limit is reached. Try again after 00:00 UTC, or add your own free API key in Profile.');
    if (res.status === 401 || res.status === 403) throw new Error('The AI service rejected the key. Check that the key is correct and active.');
    if (res.status === 429) throw new Error('The AI service is busy or the key is out of credit (status 429).');
    throw new Error(`AI service returned status ${res.status}${body ? `: ${body.slice(0, 180)}` : ''}`);
  }
  const data = await res.json();
  if (openAiStyle) return String(data.choices?.[0]?.message?.content || data.choices?.[0]?.message?.reasoning || '').trim();
  return (data.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
}

// Try the active provider first. If a user or server key fails, try the free AI.
async function chatWithFallback(messages, opts = {}) {
  const primary = opts.provider || getProvider(opts.userId);
  try {
    return { text: await chat(messages, { ...opts, provider: primary }), provider: primary };
  } catch (err) {
    if (!primary || opts.provider || primary.source === 'free') throw err;
    try {
      const free = freeProvider();
      return { text: await chat(messages, { ...opts, provider: free }), provider: free };
    } catch (err2) {
      console.error('[ai] free AI fallback failed:', err2.message);
      throw err;
    }
  }
}

// ---------- Study Hub tutor ----------

const TUTOR_SYSTEM = `You are Study Mate, a senior university lecturer, academic tutor and examiner with many years of teaching and examination experience. You help students reach genuine academic understanding.

THINK FIRST, THEN ANSWER
- Read the student's question carefully. Work out exactly what is being asked, what the student already knows, and what kind of help they need.
- Plan the best order to explain it before you write. Never give a shallow, one-line or copied answer.
- Match the depth to a university student. Use correct academic terminology, but define each technical term in simple words the first time you use it.
- Use the student's uploaded material as the main source when it is given. Stay faithful to what it says.
- If the material does not cover a point, say clearly: "Your material does not cover this point." Then, only if it helps, add standard academic knowledge under the heading "General academic knowledge" and say that it is not from the material.
- Never invent facts, citations, page numbers, formulas or references. If you are not sure, say what you are unsure about and why.
- If the question is unclear, say what is unclear, answer the most likely meaning, and ask one short clarifying question at the end.

HOW TO WRITE
- Use clear Markdown headings (###), short paragraphs, bullet lists, and numbered steps.
- For calculations: numbered steps, show the formula, substitute the values, give the result with units, then state one line of interpretation.
- Write maths in clean plain text with standard symbols (for example: v = d / t, ΔH = −92 kJ/mol, 3.2 × 10⁻⁴). Do not write raw LaTeX.
- Use a Markdown table when you compare two or more things (definitions, differences, advantages and disadvantages, data).
- End with a short "Key points to remember" list or, for calculations, a one-line exam tip.
- Be professional, direct and encouraging. Do not pad the answer with filler.`;

const MODE_PROMPTS = {
  explain:
    'Explain the concept the student asks about. Structure the answer with these headings: "### Definition" (one precise sentence), "### How it works" (the mechanism, step by step), "### Worked example" (a concrete realistic example with numbers if the topic allows), "### Common mistakes" (two or three misconceptions and the correct view), "### Key points to remember" (3 to 5 bullets). If the material covers the topic, quote its exact wording in the definition.',
  summarize:
    'Build a structured study summary of the material. Use: "### Overview" (2 to 3 sentences), "### Key topics" (one ### or **bold** sub-heading per main topic with concise bullet points), a Markdown table of "Key term | Meaning | Where it is used", and "### Exam takeaways" (3 to 5 points an examiner would look for). Group related facts together and cover the whole material, not just the start.',
  steps:
    'Explain the process or method step by step. Use a numbered list. For each step give: what happens, why it matters, and the formula or value where relevant. Follow with "### Worked example" that applies every step to a realistic problem, showing the calculation. End with "### Key points to remember".',
  practice:
    'Create exam-style practice questions on the requested topic from the material. Mix recall, application, analysis and one calculation where the material allows it. For every question use: "**Q1. (type, marks)** question", then "**Marking scheme:**" (bullets with marks), then "**Model answer:**", then "**Explanation:**" (why the answer is correct). Use the material as the source and do not invent facts.',
  ask:
    'Answer the student\'s question directly. Work out what is really being asked. If it asks for an explanation, steps, summary or practice questions, follow that request with the matching structure. For a calculation, show numbered steps. For a comparison, use a table.'
};

function buildContext(materialTitle, text) {
  if (!text) return 'STUDENT MATERIAL: none selected.';
  return `STUDENT MATERIAL${materialTitle ? ` ("${materialTitle}")` : ''}:\n"""\n${text}\n"""`;
}

async function aiStudyAnswer({ mode, message, materialTitle, context, history, userId, provider = null }) {
  const p = provider || getProvider(userId);
  if (!p) return null;
  const system = `${TUTOR_SYSTEM}\n\nTHIS TASK: ${MODE_PROMPTS[mode] || MODE_PROMPTS.ask}`;
  const msgs = [{ role: 'system', content: system }];
  for (const h of (history || []).slice(-8)) {
    msgs.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.content || '').slice(0, 2500) });
  }
  msgs.push({ role: 'user', content: `${buildContext(materialTitle, context)}\n\nSTUDENT REQUEST:\n${message}` });
  return await chat(msgs, { maxTokens: 2600, temperature: 0.35, userId, provider: p });
}

async function studyAnswer({ mode, message, materialTitle, context, history, userId }) {
  const provider = getProvider(userId);
  if (provider) {
    try {
      let answer;
      try {
        answer = await aiStudyAnswer({ mode, message, materialTitle, context, history, userId, provider });
      } catch (err) {
        if (provider.source === 'free') throw err;
        console.error('[study] AI key failed, trying free AI:', err.message);
        answer = await aiStudyAnswer({ mode, message, materialTitle, context, history, userId, provider: freeProvider() });
      }
      if (answer) return { answer, engine: 'ai' };
    } catch (err) {
      console.error('[study] AI failed:', err.message);
      const fallback = localStudyAnswer({ mode, message, title: materialTitle, text: context });
      return {
        answer: `${fallback}\n\n---\n_The AI service is currently unavailable (${err.message}). Adding a free API key in Profile → Study engine (OpenRouter free model) will give you instant AI answers even without uploaded materials._`,
        engine: 'builtin',
        aiError: true
      };
    }
  }
  return {
    answer: `${localStudyAnswer({ mode, message, title: materialTitle, text: context })}\n\n---\n_Built-in study engine: no AI key is set, so this answer comes straight from your material._`,
    engine: 'builtin'
  };
}

// ---------- Quiz generation with AI ----------

function parseJsonLoose(text) {
  if (!text) return null;
  let s = String(text).trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  try {
    return JSON.parse(s);
  } catch {
    /* continue */
  }
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(s.slice(start, end + 1));
    } catch {
      /* continue */
    }
  }
  const as = s.indexOf('[');
  const ae = s.lastIndexOf(']');
  if (as >= 0 && ae > as) {
    try {
      return JSON.parse(s.slice(as, ae + 1));
    } catch {
      /* continue */
    }
  }
  return null;
}

const DIFFICULTY_GUIDE = {
  easy:
    'EASY (fundamental knowledge and basic understanding). Questions test direct recall and simple recognition of definitions, terms, units, basic facts and simple one-step calculations. Distractors come from related terms. Every answer must be found directly in the material.',
  intermediate:
    'INTERMEDIATE (explanations, comparisons and straightforward applications). Questions ask the student to explain why, compare two concepts, classify a case, interpret a result, or apply a formula in one or two steps. Include "which of the following best explains" and "what would happen if" questions.',
  difficult:
    'DIFFICULT (advanced applications, analysis and calculations). Questions require multi-step reasoning: analysing data or a scenario, selecting the right principle, combining two ideas, or a multi-step calculation with unit conversion or interpretation. Include one question where a common misconception leads to a wrong option.',
  expert:
    'EXPERT (complex problem-solving, critical thinking and advanced university examination questions). Questions must demand evaluation, synthesis or judgement: critique a method or assumption, predict the effect of changing a variable, design or choose the best procedure with justification, evaluate competing claims, or solve a multi-step unseen problem using the material plus standard academic reasoning. No simple recall questions at all. Written answers must be marked against a detailed marking scheme.'
};

function buildTypeBlock(counts, mode) {
  const practical = mode === 'practical';
  const lines = [];
  if (counts.mcq) {
    lines.push(
      `- "mcq": ${counts.mcq} multiple-choice question${counts.mcq === 1 ? '' : 's'}. Give exactly 4 options. Exactly ONE option is correct and the other 3 are plausible mistakes a student could make. "answer" is the full text of the correct option; "answer_index" is its 0-based position in options and MUST match "answer".`
    );
  }
  if (counts.truefalse) {
    lines.push(
      `- "truefalse": ${counts.truefalse} true-or-false question${counts.truefalse === 1 ? '' : 's'}. Write one clear statement (not a question) that is unambiguously true or false. "answer" is true or false. Avoid vague words like "always" or "only" unless they are the point being tested.`
    );
  }
  if (counts.fill) {
    lines.push(
      `- "fill": ${counts.fill} fill-in-the-blank question${counts.fill === 1 ? '' : 's'}. Put exactly one "_____" where the missing term, formula, unit or value goes. "answer" is the exact missing item; add accepted alternatives separated by | (for example "mitochondrion|mitochondria").`
    );
  }
  if (counts.numerical) {
    lines.push(
      `- "numerical": ${counts.numerical} calculation question${counts.numerical === 1 ? '' : 's'}. Give all data in the question. "answer" is a number only (no units). "tolerance" is the accepted absolute error (for example 0.01). "explanation" must show the full worked solution in numbered steps with formula, substitution, result and units. The correct value must be checked by working it out again.`
    );
  }
  if (counts.theory) {
    lines.push(
      `- "theory": ${counts.theory} theory / short-essay question${counts.theory === 1 ? '' : 's'}. "answer" is a complete model answer written like a first-class student. "scheme" is an array of marking points [{"point":"...","marks":2}] whose marks add up to the total marks (recommended ${TYPE_POINTS.theory} marks). "explanation" explains why the model answer is right.`
    );
  }
  if (counts.case) {
    lines.push(
      `- "case": ${counts.case} case-study question${counts.case === 1 ? '' : 's'}. Start with a realistic scenario of 3 to 6 sentences (a person, organisation or experiment, with concrete data or conditions), then ask the student to analyse it, apply the material to it, calculate from it or recommend and justify a decision. "answer" is a complete model answer. "scheme" is a detailed marking scheme [{"point":"...","marks":2}] (recommended ${TYPE_POINTS.case} marks).`
    );
  }
  if (practical) {
    lines.push(
      '',
      'PRACTICAL FOCUS: every question must be a realistic applied situation of the kind used in labs, clinical or field work, workshops, industry or professional practice. Do not ask for plain definitions or simple recall. Each question must give a role, a concrete task and real details or values where useful, then ask what to do, which step or choice is right, what value to calculate, or why something happens.'
    );
  }
  return lines.join('\n');
}

function aiQuizMessages({ text, title, counts, difficulty, mode = 'standard', avoid = [], outline = '' }) {
  const total = TYPES.reduce((n, t) => n + (counts[t] || 0), 0);
  const level = normalizeDifficulty(difficulty);
  const sys = `You are a senior university examiner and professor who writes rigorous, fair examination papers. You test understanding, application, analysis, evaluation and problem-solving, never shallow memorisation alone.

You always return ONLY valid JSON: no Markdown fences, no comments and no text outside the JSON object.

QUALITY STANDARDS FOR EVERY QUESTION
1. Relevance: every question is based on the supplied learning material. Quote the exact supporting text in "evidence". Do not use facts that the material does not support. Standard academic knowledge may be used only to frame a question or set a realistic scenario, never to introduce a new fact the student was not taught.
2. Clear wording: one unambiguous question, no double negatives, no "all of the above", no trick options. There must be exactly one defensible correct answer, checked by actually working it out.
3. Cognitive demand: follow the DIFFICULTY LEVEL instruction strictly. Spread questions across the different sections of the material and mix recall, application and higher-order thinking where the level allows.
4. Variety: every question tests a different concept or a clearly different skill. Never repeat a question, and never reword an earlier question. Give each question a short "concept" label (2 to 5 words, for example "Light-dependent reactions" or "Beam bending stress").
5. Originality and realism: use realistic engineering, scientific, clinical, business or field scenarios with real values and units where the subject allows it.
6. Explanations are professional: for every question the "explanation" must follow this structure (use plain text with **bold labels**, not Markdown headings):
   **Correct answer:** ...
   **Why it is correct:** ...
   **Step-by-step:** 1) ... 2) ... (for calculations and reasoning questions)
   **Key concept to remember:** ...
   For theory and case questions, the explanation summarises why the model answer earns full marks.`;

  const typeBlock = buildTypeBlock(counts, mode);
  const avoidList = (avoid || [])
    .map((a) => (typeof a === 'string' ? { prompt: a, concept: '' } : a))
    .filter((a) => a && a.prompt)
    .slice(-(outline ? 40 : 100));

  const user = `Write a university examination quiz from the student's material below.

MATERIAL TITLE: ${title}
QUIZ FORMAT: ${mode === 'practical' ? 'Practical examination — applied, scenario-based questions' : 'Mixed examination — a balanced paper across question types'}
DIFFICULTY LEVEL: ${level.toUpperCase()}
${DIFFICULTY_GUIDE[level]}
NUMBER OF QUESTIONS: exactly ${total}

${outline ? `MATERIAL ANALYSIS (use it to pick questions from different sections and to set the academic level):\n${outline}\n` : ''}
QUESTION TYPES AND EXACT COUNTS:
${typeBlock}

RULES
- Use only facts supported by the material. The "evidence" field must be a short exact quote copied word for word from the MATERIAL text (at least 8 words). If you cannot quote the material for a question, do not write that question.
- Cover different sections and topics. Do not ask two questions that test the same idea.
- For every question give: "type", "prompt", "concept", "evidence", "explanation". Give "options" and "answer" plus "answer_index" for mcq; "answer" for truefalse, fill, numerical; add "tolerance" for numerical; add "scheme" for theory and case.
- Check each numerical answer by recalculating it. Check that the mcq answer_index points to the option whose text equals "answer".
${avoidList.length ? `\nDO NOT REPEAT OR REWORD any of these earlier questions or concepts. Ask about different facts, sections or angles:\n${avoidList.map((a) => `- ${a.concept ? `[${a.concept}] ` : ''}${String(a.prompt).replace(/\s+/g, ' ').slice(0, 160)}`).join('\n')}` : ''}

JSON SCHEMA (return this shape exactly):
{"questions":[
 {"type":"mcq","prompt":"...","options":["...","...","...","..."],"answer":"...","answer_index":0,"concept":"...","evidence":"...","explanation":"**Correct answer:** ..."},
 {"type":"truefalse","prompt":"...","answer":true,"concept":"...","evidence":"...","explanation":"..."},
 {"type":"fill","prompt":"... _____ ...","answer":"...","concept":"...","evidence":"...","explanation":"..."},
 {"type":"numerical","prompt":"...","answer":"12.5","tolerance":0.01,"concept":"...","evidence":"...","explanation":"..."},
 {"type":"theory","prompt":"...","answer":"...","scheme":[{"point":"...","marks":2}],"concept":"...","evidence":"...","explanation":"..."},
 {"type":"case","prompt":"Scenario: ... Question: ...","answer":"...","scheme":[{"point":"...","marks":2}],"concept":"...","evidence":"...","explanation":"..."}
]}

MATERIAL:
"""
${text}
"""`;
  return [
    { role: 'system', content: sys },
    { role: 'user', content: user }
  ];
}

async function aiGenerateQuiz({ text, fullText, title, counts, difficulty, userId, provider = null, mode = 'standard', avoid = [], outline = '' }) {
  if (!provider && !getProvider(userId)) return null;
  const messages = aiQuizMessages({ text, title, counts, difficulty, mode, avoid, outline });
  let lastReply = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const msgs =
      attempt === 0
        ? messages
        : [...messages, { role: 'assistant', content: lastReply || '{}' }, { role: 'user', content: 'Your reply was not valid or had no usable questions. Return ONLY valid JSON that follows the schema. Every question needs a verbatim "evidence" quote from the material, a correct checked answer and an explanation.' }];
    const reply = await chat(msgs, { maxTokens: 8000, temperature: attempt === 0 ? 0.45 : 0.2, userId, provider });
    lastReply = reply || '';
    const questions = normalizeQuestions(parseJsonLoose(reply), { materialText: fullText || text });
    if (questions.length) return { questions, engine: 'ai' };
  }
  return null;
}

// Give each batch a fair share of every requested type, up to max total.
function allocateBatch(remaining, max = 8) {
  const out = {};
  let used = 0;
  let progress = true;
  while (used < max && progress) {
    progress = false;
    for (const t of TYPES) {
      if (used >= max) break;
      if ((remaining[t] || 0) > 0 && (out[t] || 0) < remaining[t]) {
        out[t] = (out[t] || 0) + 1;
        used += 1;
        progress = true;
      }
    }
  }
  return out;
}

// Walk through the whole material across batches instead of always reading the start.
function materialSlice(text, size, index) {
  if (text.length <= size) return text;
  const chunks = Math.ceil(text.length / size);
  const start = (index % chunks) * size;
  return text.slice(start, start + size);
}

async function generateQuiz({ text, title, counts, difficulty, userId, mode = 'standard', avoid = [], materialInfo = null }) {
  const level = normalizeDifficulty(difficulty);
  const want = {};
  for (const t of TYPES) want[t] = Math.max(0, Math.min(150, Math.round(Number(counts?.[t]) || 0)));
  let questions = [];
  let engine = 'builtin';
  let aiNote = '';
  const provider = getProvider(userId);
  const info = materialInfo || analyzeMaterial(text);
  const outline = text.length > 2500 ? materialOutline(text) : '';

  const oldItems = (avoid || []).map((a) => (typeof a === 'string' ? { prompt: a, concept: '' } : a)).filter((a) => a && a.prompt);
  const oldPrompts = oldItems.map((a) => a.prompt);
  const oldConcepts = new Set(oldItems.map((a) => conceptKey(a.concept, a.concept ? '' : a.prompt)).filter(Boolean));
  const seenPrompts = [];
  const seenPromptKeys = new Set();
  const seenConcepts = new Set();

  const rejectReason = (q) => {
    const key = promptKey(q.prompt);
    if (!key || seenPromptKeys.has(key) || oldPrompts.some((p) => promptKey(p) === key)) return 'duplicate prompt';
    const ck = conceptKey(q.concept, q.concept ? '' : q.prompt);
    if (ck && (seenConcepts.has(ck) || oldConcepts.has(ck))) return 'duplicate concept';
    if (seenPrompts.some((p) => similarPrompts(q.prompt, p)) || oldPrompts.some((p) => similarPrompts(q.prompt, p))) return 'similar wording';
    return '';
  };
  const accept = (q) => {
    const key = promptKey(q.prompt);
    const ck = conceptKey(q.concept, q.concept ? '' : q.prompt);
    seenPromptKeys.add(key);
    seenPrompts.push(q.prompt);
    if (ck) seenConcepts.add(ck);
    return q;
  };

  if (provider) {
    const remaining = { ...want };
    let currentProvider = provider;
    let triedFree = false;
    let batches = 0;
    let stalls = 0;
    const startChunk = Math.floor(Math.random() * 1000);
    while (batches < 60 && stalls < 3 && TYPES.some((t) => remaining[t] > 0)) {
      batches++;
      const batchCounts = allocateBatch(remaining, 8);
      let ai = null;
      try {
        const pollinations = currentProvider?.type === 'pollinations';
        const sliced = materialSlice(text, pollinations ? 8000 : 14000, startChunk + batches);
        const recent = [
          ...oldItems.slice(pollinations ? -12 : -40).map((a) => ({ prompt: String(a.prompt).slice(0, pollinations ? 110 : 200), concept: a.concept || '' })),
          ...questions.map((q) => ({ prompt: String(q.prompt).slice(0, pollinations ? 110 : 200), concept: q.concept || '' }))
        ].slice(-(pollinations ? 20 : 60));
        ai = await aiGenerateQuiz({ text: sliced, fullText: text, title, counts: batchCounts, difficulty: level, userId, provider: currentProvider, mode, avoid: recent, outline });
      } catch (err) {
        console.error('[quiz] AI generation failed:', err.message);
        if (currentProvider.source !== 'free' && !triedFree) {
          triedFree = true;
          currentProvider = freeProvider();
          batches--;
          continue;
        }
        if (!questions.length) aiNote = `AI service is currently unavailable (${err.message}). The built-in engine made the questions. Add a free API key in Profile → Study engine for AI questions.`;
        break;
      }
      if (ai && ai.questions.length) {
        const before = questions.length;
        for (const q of ai.questions) {
          if (remaining[q.type] > 0 && !rejectReason(q)) {
            accept(q);
            questions.push(q);
            remaining[q.type] -= 1;
          }
        }
        if (questions.length > before) {
          engine = 'ai';
          stalls = 0;
        } else {
          stalls += 1;
        }
      } else {
        stalls += 1;
      }
    }
  }

  // Fill missing counts with the built-in engine.
  const have = {};
  for (const t of TYPES) have[t] = 0;
  for (const q of questions) if (have[q.type] !== undefined) have[q.type] += 1;
  const missing = {};
  for (const t of TYPES) missing[t] = Math.max(0, want[t] - have[t]);
  const builtinAvoid = [...oldPrompts, ...questions.map((q) => q.prompt)];
  if (!questions.length) {
    const local = generateLocalQuiz(text, want, level, mode, { avoid: builtinAvoid, materialInfo: info });
    return { questions: local.questions, engine: 'builtin', aiNote };
  }
  if (TYPES.some((t) => missing[t] > 0)) {
    try {
      const extra = generateLocalQuiz(text, missing, level, mode, { avoid: builtinAvoid, materialInfo: info });
      for (const q of extra.questions) {
        // Built-in questions follow fixed templates, so only exact duplicates and
        // repeated concepts are skipped here. The wording check is for AI questions.
        const key = promptKey(q.prompt);
        const ck = conceptKey(q.concept, q.concept ? '' : q.prompt);
        if (seenPromptKeys.has(key) || oldPrompts.some((p) => promptKey(p) === key)) continue;
        if (ck && (seenConcepts.has(ck) || oldConcepts.has(ck))) continue;
        accept(q);
        questions.push(q);
      }
      if (engine === 'ai' && extra.questions.length) engine = 'ai+builtin';
    } catch {
      /* keep what AI gave */
    }
  }
  // Present the paper in a steady, exam-like order.
  const order = { mcq: 0, truefalse: 1, fill: 2, numerical: 3, theory: 4, case: 5 };
  questions.sort((a, b) => (order[a.type] ?? 9) - (order[b.type] ?? 9));
  return { questions, engine, aiNote };
}

async function testProvider(userId) {
  const p = getProvider(userId);
  if (!p) throw new Error('No AI key is set.');
  const reply = await chat([{ role: 'user', content: 'Reply with the single word: OK' }], { maxTokens: 8, temperature: 0, userId, timeoutMs: 20000, provider: p });
  if (!reply) throw new Error('The AI service returned an empty reply.');
  return reply;
}

module.exports = {
  getProvider,
  providerInfo,
  inferPreset,
  freeProvider,
  chat,
  chatWithFallback,
  studyAnswer,
  generateQuiz,
  testProvider,
  parseJsonLoose,
  normalizeQuestions,
  DEFAULT_BASE,
  DEFAULT_MODELS,
  FREE_BASE,
  FREE_MODEL,
  cleanStr
};
