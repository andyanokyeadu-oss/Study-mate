const { db } = require('./db');
const { localStudyAnswer, generateLocalQuiz } = require('./local');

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

const TUTOR_SYSTEM = `You are Study Mate, a friendly and rigorous university-level academic tutor.
Rules:
- Reply in clear Markdown: short paragraphs, headings (###), bullet points and numbered steps where useful.
- Use the student's uploaded material as the main source when it is given. Stay faithful to it.
- If the material does not cover a point, say so in one short sentence, then help with standard academic knowledge.
- Define technical terms in simple words. Use an example or analogy for difficult ideas.
- Never invent citations, page numbers or references.
- Be accurate. If you are not sure, say what you are unsure about.`;

const MODE_PROMPTS = {
  explain: 'Explain the concept the student asks about. Start with one simple sentence that defines it, then explain it in more depth with an example or analogy, then list 3 to 5 key points to remember.',
  summarize: 'Summarise the student\'s material into a clear, organised study summary: a short overview, key points grouped by topic, important terms with short definitions, and 3 exam-style takeaways. If the student asks about one part, focus on that part.',
  steps: 'Explain the topic step by step as a numbered list. For each step say what happens and why it matters. End with a short worked example or a memory tip.',
  practice: 'Create practice questions on the requested topic from the material. Use a mix of short-answer and calculation questions where the material allows it. For every question give the answer and a short explanation. Format each question as "**Q1.** ..." then "**Answer:** ..." then "**Explanation:** ...".',
  ask: 'Answer the student\'s question directly and clearly. If they ask for a summary, explanation, steps or practice questions, do that.'
};

function buildContext(materialTitle, text) {
  if (!text) return 'STUDENT MATERIAL: none selected.';
  return `STUDENT MATERIAL${materialTitle ? ` ("${materialTitle}")` : ''}:\n"""\n${text}\n"""`;
}

async function aiStudyAnswer({ mode, message, materialTitle, context, history, userId, provider = null }) {
  const p = provider || getProvider(userId);
  if (!p) return null;
  const system = `${TUTOR_SYSTEM}\n\nThis task: ${MODE_PROMPTS[mode] || MODE_PROMPTS.ask}`;
  const msgs = [{ role: 'system', content: system }];
  for (const h of (history || []).slice(-6)) {
    msgs.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.content || '').slice(0, 2500) });
  }
  msgs.push({ role: 'user', content: `${buildContext(materialTitle, context)}\n\nSTUDENT REQUEST:\n${message}` });
  return await chat(msgs, { maxTokens: 1800, temperature: 0.4, userId, provider: p });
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

function cleanStr(v, max = 2000) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/\u0000/g, '').trim().slice(0, max);
}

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

function normalizeQuestions(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.questions) ? raw.questions : [];
  const out = [];
  for (const q of list) {
    if (!q || typeof q !== 'object') continue;
    let type = cleanStr(q.type, 20).toLowerCase();
    if (type === 'multiple choice' || type === 'multiple-choice' || type === 'mcq') type = 'mcq';
    if (type === 'fill in the blank' || type === 'fill-in-the-blank' || type === 'fill_blank' || type === 'fill in the blanks') type = 'fill';
    if (type === 'calculation' || type === 'numeric' || type === 'numerical problem') type = 'numerical';
    if (type === 'theory question' || type === 'essay' || type === 'short answer') type = 'theory';
    if (!['mcq', 'fill', 'numerical', 'theory'].includes(type)) continue;
    const prompt = cleanStr(q.prompt ?? q.question ?? q.stem, 2500);
    if (!prompt) continue;
    const explanation = cleanStr(q.explanation ?? q.rationale ?? q.why, 2500);

    if (type === 'mcq') {
      let options = Array.isArray(q.options) ? q.options.map((o) => cleanStr(o, 500)).filter(Boolean) : [];
      options = [...new Set(options)];
      if (options.length < 2) continue;
      options = options.slice(0, 5);
      let answer = cleanStr(q.answer ?? q.correct_answer ?? q.correctAnswer, 500);
      const exact = options.find((o) => o.toLowerCase() === answer.toLowerCase());
      if (exact) {
        answer = exact;
      } else {
        const idx = Number(q.answer_index ?? q.correct_index);
        const letter = /^[a-e]$/i.test(answer) ? answer.toUpperCase().charCodeAt(0) - 65 : -1;
        if (Number.isInteger(idx) && options[idx] !== undefined) answer = options[idx];
        else if (letter >= 0 && options[letter] !== undefined) answer = options[letter];
        else {
          const partial = options.find((o) => answer.length > 2 && o.toLowerCase().includes(answer.toLowerCase()));
          if (partial) answer = partial;
          else continue;
        }
      }
      out.push({ type, prompt, options, answer, explanation, points: 1, tolerance: 0 });
    } else if (type === 'fill') {
      const answer = cleanStr(q.answer ?? q.correct_answer, 250);
      if (!answer) continue;
      out.push({ type, prompt, options: null, answer, explanation, points: 1, tolerance: 0 });
    } else if (type === 'numerical') {
      const rawAns = cleanStr(q.answer ?? q.numeric_answer, 120).replace(/,/g, '');
      const num = Number(rawAns);
      if (!Number.isFinite(num)) continue;
      let tol = Number(q.tolerance);
      tol = Number.isFinite(tol) && tol >= 0 ? Math.min(tol, Math.abs(num) * 0.05 + 0.5) : Math.abs(num) * 0.001;
      out.push({ type, prompt, options: null, answer: String(num), explanation, points: 2, tolerance: tol });
    } else {
      const answer = cleanStr(q.answer ?? q.model_answer ?? q.sample_answer, 4000);
      if (!answer) continue;
      out.push({ type, prompt, options: null, answer, explanation, points: 5, tolerance: 0 });
    }
  }
  return out;
}

function aiQuizMessages({ text, title, counts, difficulty, mode = 'standard', avoid = [] }) {
  const total = counts.mcq + counts.fill + counts.numerical + counts.theory;
  const practical = mode === 'practical';
  const sys = `You are an experienced university examiner who writes accurate, fair assessment questions.
You always return ONLY valid JSON (no Markdown fences, no extra text).`;
  const typeBlock = practical
    ? `This is a PRACTICAL quiz. Every question must be a realistic applied scenario of the kind used in labs, clinical or field work, workshops, industry and case studies. Do not ask for plain definitions or simple recall.
Each question must:
- Start with a short realistic situation (2 to 4 sentences) with a role, a concrete task and real details or values where useful (for example: a technician, a nurse, a student in a lab, a farm officer, a manager).
- Then ask what to do, which step or choice is right, what value to calculate, or why something happens.
- Show the reasoning in the answer, not only the final result.

Question types and exact counts:
- "mcq": ${counts.mcq} scenario-based multiple-choice questions. Give exactly 4 options. "answer" is the full text of the one best option. Wrong options must be realistic mistakes.
- "fill": ${counts.fill} practical completion exam questions. Each must test a key step, term, value or safety rule from a real procedure in the material. Put "_____" where the missing item goes. "answer" is the exact item (accepted alternatives separated by |).
- "numerical": ${counts.numerical} practical calculation questions. Give the data in the scenario. "answer" is a number only (no units). "tolerance" is the accepted absolute error.
- "theory": ${counts.theory} practical case questions that need a written answer (what would you do, how, and why). "answer" is a complete model answer with clear steps. "explanation" lists the marking points.`
    : `Question types and exact counts:
- "mcq": ${counts.mcq} multiple-choice questions. Give exactly 4 options. The "answer" must be the full text of the one correct option. Wrong options must be plausible.
- "fill": ${counts.fill} fill-in-the-blank exam questions. Each must test a key concept, definition, formula, unit or procedure from the material (not a random word). Put "_____" where the missing term goes. "answer" is the exact term (accepted alternatives separated by |).
- "numerical": ${counts.numerical} numerical questions that need a calculation or a value from the material. "answer" is a number only (no units). "tolerance" is the accepted absolute error.
- "theory": ${counts.theory} theory / short-essay questions. "answer" is a complete model answer. "explanation" lists the marking points.`;
  const user = `Create a ${practical ? 'practical ' : ''}quiz from the student's material below.

MATERIAL TITLE: ${title}
QUIZ MODE: ${practical ? 'Practical — real-life applied scenario questions' : 'Standard — mix of recall and understanding'}
DIFFICULTY: ${difficulty} (easy = recall; medium = understanding and application; hard = challenging university exam level, including multi-step numerical problems, analysis and "why/how" questions)
NUMBER OF QUESTIONS: exactly ${total}

${typeBlock}

Rules:
- Base every question on the material. Do not ask about things the material does not contain.
- Do not repeat the same idea in two questions.
- Use different facts, terms and sections of the material for each question.
- Every question needs a short "explanation" that says why the answer is correct.${avoid.length ? `\n\nDo NOT repeat or reword these questions that were already asked. Ask about different facts or angles:\n${avoid.map((p) => `- ${p}`).join('\n')}` : ''}
- JSON schema:
{"questions":[
 {"type":"mcq","prompt":"...","options":["...","...","...","..."],"answer":"...","explanation":"..."},
 {"type":"fill","prompt":"... _____ ...","answer":"...","explanation":"..."},
 {"type":"numerical","prompt":"...","answer":"12.5","tolerance":0.01,"explanation":"..."},
 {"type":"theory","prompt":"...","answer":"...","explanation":"..."}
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

async function aiGenerateQuiz({ text, title, counts, difficulty, userId, provider = null, mode = 'standard', avoid = [] }) {
  if (!provider && !getProvider(userId)) return null;
  const messages = aiQuizMessages({ text, title, counts, difficulty, mode, avoid });
  let lastReply = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const msgs =
      attempt === 0
        ? messages
        : [...messages, { role: 'assistant', content: lastReply || '{}' }, { role: 'user', content: 'Return only valid JSON that follows the schema. No other text.' }];
    const reply = await chat(msgs, { maxTokens: 8000, temperature: attempt === 0 ? 0.5 : 0.2, userId, provider });
    lastReply = reply || '';
    const questions = normalizeQuestions(parseJsonLoose(reply));
    if (questions.length) return { questions: questions, engine: 'ai' };
  }
  return null;
}

function promptKey(p) {
  return String(p || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Walk through the whole material across batches instead of always reading the start.
function materialSlice(text, size, index) {
  if (text.length <= size) return text;
  const chunks = Math.ceil(text.length / size);
  const start = (index % chunks) * size;
  return text.slice(start, start + size);
}

async function generateQuiz({ text, title, counts, difficulty, userId, mode = 'standard', avoid = [] }) {
  let questions = [];
  let engine = 'builtin';
  let aiNote = '';
  const provider = getProvider(userId);
  const oldPrompts = new Set(avoid.map(promptKey).filter(Boolean));
  const seenPrompts = new Set();
  const dedupe = (qs, skipOld) =>
    qs.filter((q) => {
      const key = promptKey(q.prompt);
      if (!key || seenPrompts.has(key)) return false;
      if (skipOld && oldPrompts.has(key)) return false;
      seenPrompts.add(key);
      return true;
    });
  if (provider) {
    const remaining = { mcq: counts.mcq || 0, fill: counts.fill || 0, numerical: counts.numerical || 0, theory: counts.theory || 0 };
    let currentProvider = provider;
    let triedFree = false;
    let batches = 0;
    let progress = true;
    const BATCH = 8;
    const startChunk = Math.floor(Math.random() * 1000);
    while (batches < 40 && progress && (remaining.mcq + remaining.fill + remaining.numerical + remaining.theory) > 0) {
      batches++;
      progress = false;
      const batchCounts = {
        mcq: Math.min(BATCH, remaining.mcq),
        fill: Math.min(BATCH, remaining.fill),
        numerical: Math.min(BATCH, remaining.numerical),
        theory: Math.min(BATCH, remaining.theory)
      };
      let ai = null;
      try {
        const pollinations = currentProvider?.type === 'pollinations';
        const sliced = materialSlice(text, pollinations ? 8000 : 14000, startChunk + batches);
        const recent = [...avoid, ...questions.map((q) => q.prompt)];
        const avoidForPrompt = recent
          .slice(-(pollinations ? 10 : 40))
          .map((p) => String(p).replace(/\s+/g, ' ').slice(0, pollinations ? 90 : 180));
        ai = await aiGenerateQuiz({ text: sliced, title, counts: batchCounts, difficulty, userId, provider: currentProvider, mode, avoid: avoidForPrompt });
      } catch (err) {
        console.error('[quiz] AI generation failed:', err.message);
        if (currentProvider.source !== 'free' && !triedFree) {
          triedFree = true;
          currentProvider = freeProvider();
          batches--;
          progress = true;
          continue;
        }
        if (!questions.length) aiNote = `AI service is currently unavailable (${err.message}). The built-in engine made the questions. Add a free API key in Profile → Study engine for AI questions.`;
        break;
      }
      if (ai && ai.questions.length) {
        const trimmed = [];
        for (const q of dedupe(ai.questions, true)) {
          if (remaining[q.type] > 0) {
            trimmed.push(q);
            remaining[q.type] -= 1;
          }
        }
        if (trimmed.length) {
          questions = questions.concat(trimmed);
          engine = 'ai';
          progress = true;
        }
      } else {
        break;
      }
    }
  }
  // Fill missing counts with the built-in engine.
  const have = { mcq: 0, fill: 0, numerical: 0, theory: 0 };
  for (const q of questions) have[q.type] += 1;
  const missing = {
    mcq: Math.max(0, (counts.mcq || 0) - have.mcq),
    fill: Math.max(0, (counts.fill || 0) - have.fill),
    numerical: Math.max(0, (counts.numerical || 0) - have.numerical),
    theory: Math.max(0, (counts.theory || 0) - have.theory)
  };
  const builtinAvoid = [...avoid, ...questions.map((q) => q.prompt)];
  if (have.mcq + have.fill + have.numerical + have.theory === 0) {
    const local = generateLocalQuiz(text, counts, difficulty, mode, { avoid: builtinAvoid });
    return { questions: local.questions, engine: 'builtin', aiNote };
  }
  if (missing.mcq + missing.fill + missing.numerical + missing.theory > 0) {
    try {
      const extra = generateLocalQuiz(text, missing, difficulty, mode, { avoid: builtinAvoid });
      questions = questions.concat(dedupe(extra.questions, false));
      if (engine === 'ai') engine = 'ai+builtin';
    } catch {
      /* keep what AI gave */
    }
  }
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
  FREE_MODEL
};
