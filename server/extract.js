// Document text reader for Study Mate.
// PDF, Word, text and PowerPoint files all go through extractDocument().
// PowerPoint slides are read in full (shapes, tables, notes, charts, diagrams)
// and OCR runs automatically on slide images when text is missing or a slide
// has pictures, diagrams, charts or screenshots.

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const {
  extractPptxStructure,
  composeDeck,
  composeSlide,
  slideTypedText,
  makePdfSlides,
  extractLegacyPptTextFallback
} = require('./slides');
const { ocrFile } = require('./ocr');

function decodeXml(s) {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function clean(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/-\n(?=[a-z])/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

function kindFromName(name) {
  const ext = path.extname(name || '').toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (ext === '.pptx' || ext === '.ppt') return 'slides';
  if (ext === '.docx' || ext === '.doc') return 'doc';
  if (ext === '.txt' || ext === '.md' || ext === '.rtf' || ext === '.csv') return 'text';
  return 'other';
}

const MAX_TEXT = 400000;
const OCR_TIME_BUDGET_MS = Number(process.env.OCR_TIME_BUDGET_MS || 120000);
const OCR_MAX_SLIDES = Number(process.env.OCR_MAX_SLIDES || 60);
const OCR_CONCURRENCY = Number(process.env.OCR_CONCURRENCY || 2);
const OCR_PER_IMAGE_MS = Number(process.env.OCR_PER_IMAGE_MS || 30000);

// ---- External tools -------------------------------------------------------

const cmdCache = new Map();
function hasCommand(cmd) {
  if (cmdCache.has(cmd)) return cmdCache.get(cmd);
  let ok = false;
  try {
    const r = spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8', timeout: 5000 });
    ok = r.status === 0 && !!String(r.stdout || '').trim();
  } catch {
    ok = false;
  }
  cmdCache.set(cmd, ok);
  return ok;
}

let sofficeChecked = false;
let sofficePath = '';
function getSoffice() {
  if (!sofficeChecked) {
    sofficeChecked = true;
    if (hasCommand('soffice')) sofficePath = 'soffice';
    else if (hasCommand('libreoffice')) sofficePath = 'libreoffice';
  }
  return sofficePath;
}

function runProcess(cmd, args, options = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, {
        cwd: options.cwd,
        env: options.env || process.env,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: err.message });
      return;
    }
    let stdout = '';
    let stderr = '';
    let done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    };
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
      finish(-1);
    }, Math.max(5000, options.timeoutMs || 60000));
    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
      if (stdout.length > 4000000) stdout = stdout.slice(0, 4000000);
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
      if (stderr.length > 20000) stderr = stderr.slice(0, 20000);
    });
    child.on('error', (err) => {
      stderr += err.message;
      finish(-1);
    });
    child.on('close', (code) => finish(code));
  });
}

async function runPool(items, limit, worker) {
  let index = 0;
  const size = Math.max(1, Math.min(limit || 1, items.length));
  const runners = [];
  for (let i = 0; i < size; i++) {
    runners.push(
      (async () => {
        while (index < items.length) {
          const item = items[index++];
          try {
            await worker(item);
          } catch (err) {
            console.error('[extract] OCR job failed:', err.message);
          }
        }
      })()
    );
  }
  await Promise.all(runners);
}

// ---- LibreOffice and PDF tools -------------------------------------------

async function convertToPdf(buffer, ext, workDir) {
  const soffice = getSoffice();
  if (!soffice) return '';
  const input = path.join(workDir, `source${ext}`);
  fs.writeFileSync(input, buffer);
  const profile = path.join(workDir, 'lo-profile');
  fs.mkdirSync(profile, { recursive: true });
  const r = await runProcess(
    soffice,
    [
      '--headless',
      '--norestore',
      '--invisible',
      '--nologo',
      '--nodefault',
      `-env:UserInstallation=file://${profile}`,
      '--convert-to',
      'pdf',
      '--outdir',
      workDir,
      input
    ],
    { timeoutMs: 120000, env: { ...process.env, HOME: workDir } }
  );
  const pdf = path.join(workDir, 'source.pdf');
  if (fs.existsSync(pdf) && fs.statSync(pdf).size > 0) return pdf;
  console.error('[extract] LibreOffice conversion failed:', String(r.stderr || '').slice(0, 300));
  return '';
}

async function pdfToImages(pdfPath, outDir, dpi = 150) {
  if (!hasCommand('pdftoppm')) return [];
  fs.mkdirSync(outDir, { recursive: true });
  const prefix = path.join(outDir, 'page');
  const r = await runProcess('pdftoppm', ['-r', String(dpi), '-png', pdfPath, prefix], { timeoutMs: 120000 });
  if (r.code !== 0) {
    console.error('[extract] pdftoppm failed:', String(r.stderr || '').slice(0, 200));
  }
  try {
    return fs
      .readdirSync(outDir)
      .filter((f) => /^page-?\d+\.png$/i.test(f))
      .sort((a, b) => Number((a.match(/(\d+)\.png$/i) || [])[1] || 0) - Number((b.match(/(\d+)\.png$/i) || [])[1] || 0))
      .map((f) => path.join(outDir, f));
  } catch {
    return [];
  }
}

async function pdfPageTexts(pdfPath) {
  if (!hasCommand('pdftotext')) return [];
  // -raw keeps text boxes in their reading order, which is better for slides.
  const r = await runProcess('pdftotext', ['-raw', '-enc', 'UTF-8', pdfPath, '-'], { timeoutMs: 60000 });
  if (r.code !== 0 || !r.stdout) return [];
  const pages = r.stdout.split('\f');
  while (pages.length && !pages[pages.length - 1].trim()) pages.pop();
  return pages;
}

// ---- OCR planning ---------------------------------------------------------

function typedLength(slide) {
  return slideTypedText(slide).replace(/\s+/g, ' ').trim().length;
}

// Full-page OCR for rendered slides. Every text-light slide and every slide
// with pictures, charts or diagrams is read. For large decks the slides that
// need OCR most go first, inside a time and count budget.
async function ocrRenderedSlides(slides, images, workDir) {
  const ocrBySlide = new Map();
  const candidates = [];
  slides.forEach((slide, i) => {
    const image = images[i];
    if (!image) return;
    const len = typedLength(slide);
    const picture = !!slide.hasPicture;
    if (!picture && len >= 180) return;
    const priority = len < 20 ? 0 : picture && len < 120 ? 1 : picture ? 2 : 3;
    candidates.push({ slide, image, priority, len });
  });
  candidates.sort((a, b) => a.priority - b.priority || a.slide.number - b.slide.number);
  const chosen = candidates.slice(0, OCR_MAX_SLIDES);
  const deadline = Date.now() + OCR_TIME_BUDGET_MS;
  await runPool(chosen, OCR_CONCURRENCY, async (job) => {
    if (Date.now() > deadline) return;
    const remaining = Math.max(3000, Math.min(OCR_PER_IMAGE_MS, deadline - Date.now()));
    const text = await ocrFile(job.image, { timeoutMs: remaining });
    if (text && text.trim()) {
      ocrBySlide.set(job.slide.number, { source: 'full', lines: text.split('\n') });
    }
  });
  return ocrBySlide;
}

// Fallback when LibreOffice is not installed: read the pictures that are
// embedded in the slides (diagrams, screenshots, illustrations).
async function ocrEmbeddedMedia(slides, workDir) {
  const ocrBySlide = new Map();
  const jobs = [];
  const perSlide = new Map();
  for (const slide of slides) {
    const media = (slide.media || []).slice(0, 4);
    for (let i = 0; i < media.length; i++) {
      jobs.push({ slide, item: media[i], index: i });
      if (jobs.length >= OCR_MAX_SLIDES * 2) break;
    }
    if (jobs.length >= OCR_MAX_SLIDES * 2) break;
  }
  if (!jobs.length) return ocrBySlide;
  const deadline = Date.now() + OCR_TIME_BUDGET_MS;
  await runPool(jobs, OCR_CONCURRENCY, async (job) => {
    if (Date.now() > deadline) return;
    const file = path.join(workDir, `media-${job.slide.number}-${job.index}${job.item.ext || '.png'}`);
    try {
      fs.writeFileSync(file, job.item.buffer);
      const remaining = Math.max(3000, Math.min(OCR_PER_IMAGE_MS, deadline - Date.now()));
      const text = await ocrFile(file, { timeoutMs: remaining });
      const lines = String(text || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (!lines.length) return;
      const entry = ocrBySlide.get(job.slide.number) || { source: 'media', lines: [] };
      entry.lines.push(...lines);
      ocrBySlide.set(job.slide.number, entry);
    } catch (err) {
      console.error('[extract] embedded image OCR failed:', err.message);
    } finally {
      try {
        fs.unlinkSync(file);
      } catch {
        /* ignore */
      }
    }
  });
  return ocrBySlide;
}

// ---- PowerPoint -----------------------------------------------------------

async function extractPptxDocument(buffer) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-pptx-'));
  try {
    const deck = await extractPptxStructure(buffer);
    const info = {
      kind: 'slides',
      method: 'pptx',
      slideCount: deck.slides.length,
      slidesWithText: 0,
      ocrUsed: false,
      ocrSlides: 0
    };
    let ocrBySlide = new Map();
    let rendered = false;
    if (getSoffice() || hasCommand('pdftoppm')) {
      const pdf = getSoffice() ? await convertToPdf(buffer, '.pptx', workDir) : '';
      if (pdf) {
        const images = await pdfToImages(pdf, path.join(workDir, 'pages'), 150);
        if (images.length) {
          rendered = true;
          ocrBySlide = await ocrRenderedSlides(deck.slides, images, workDir);
        }
      }
    }
    if (!rendered) {
      // No renderer (or conversion failed): OCR pictures inside each slide.
      ocrBySlide = await ocrEmbeddedMedia(deck.slides, workDir);
    }
    if (ocrBySlide.size) {
      info.ocrUsed = true;
      info.ocrSlides = ocrBySlide.size;
    }
    let text = composeDeck(deck.slides, ocrBySlide);
    // Last check: if normal reading found almost nothing and we could render,
    // OCR every slide, not only the selected ones.
    if (text.replace(/\s+/g, '').length < 40 && !rendered) {
      ocrBySlide = await ocrEmbeddedMedia(deck.slides, workDir);
      if (ocrBySlide.size) {
        info.ocrUsed = true;
        info.ocrSlides = ocrBySlide.size;
        text = composeDeck(deck.slides, ocrBySlide);
      }
    }
    info.slidesWithText = deck.slides.filter((s) => {
      const t = composeSlide(s, ocrBySlide.get(s.number));
      return t.split('\n').slice(1).join('').trim().length > 0;
    }).length;
    if (rendered) info.method = 'pptx-libreoffice';
    else if (info.ocrUsed) info.method = 'pptx-xml+ocr-images';
    return { text: clean(text).slice(0, MAX_TEXT), ...info };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

async function extractPptDocument(buffer) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-ppt-'));
  try {
    let pageTexts = [];
    let images = [];
    let converted = false;
    const pdf = getSoffice() ? await convertToPdf(buffer, '.ppt', workDir) : '';
    if (pdf) {
      converted = true;
      pageTexts = await pdfPageTexts(pdf);
      images = await pdfToImages(pdf, path.join(workDir, 'pages'), 150);
    }
    if (converted && (pageTexts.some((t) => t.trim()) || images.length)) {
      const count = Math.max(pageTexts.length, images.length);
      while (pageTexts.length < count) pageTexts.push('');
      const slides = makePdfSlides(pageTexts, images);
      let ocrBySlide = new Map();
      if (images.length) ocrBySlide = await ocrRenderedSlides(slides, images, workDir);
      let text = composeDeck(slides, ocrBySlide);
      if (!text.replace(/\s+/g, '').length) {
        const fallback = clean(extractLegacyPptTextFallback(buffer)).slice(0, MAX_TEXT);
        if (fallback) {
          return {
            text: fallback,
            kind: 'slides',
            method: 'ppt-legacy-scan',
            slideCount: count,
            slidesWithText: count,
            ocrUsed: false,
            ocrSlides: 0
          };
        }
      }
      return {
        text: clean(text).slice(0, MAX_TEXT),
        kind: 'slides',
        method: ocrBySlide.size ? 'ppt-libreoffice+ocr' : 'ppt-libreoffice',
        slideCount: count,
        slidesWithText: slides.filter((s) => s.paragraphs.length || (ocrBySlide.get(s.number) || { lines: [] }).lines.length).length,
        ocrUsed: ocrBySlide.size > 0,
        ocrSlides: ocrBySlide.size
      };
    }
    // No LibreOffice: read the text stored in the old binary file as best we can.
    const text = clean(extractLegacyPptTextFallback(buffer)).slice(0, MAX_TEXT);
    return {
      text,
      kind: 'slides',
      method: 'ppt-legacy-scan',
      slideCount: 0,
      slidesWithText: text ? 1 : 0,
      ocrUsed: false,
      ocrSlides: 0
    };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

// ---- PDF ------------------------------------------------------------------

async function extractPdfDocument(buffer) {
  const info = { kind: 'pdf', method: 'pdf-text', slideCount: 0, slidesWithText: 0, ocrUsed: false, ocrSlides: 0 };
  let text = '';
  try {
    const pdfParse = require('pdf-parse');
    // pdf.js expects a plain Uint8Array. A Node Buffer view from a shared pool can fail to parse.
    const data = await pdfParse(new Uint8Array(buffer), { max: 120 });
    text = clean(data.text);
    info.slideCount = Number(data.numpages) || 0;
  } catch (err) {
    console.error('[extract] PDF text failed:', err.message);
  }
  // Scanned or image-only PDF: try OCR on the rendered pages.
  if (text.length < 40 && hasCommand('pdftoppm')) {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-pdf-'));
    try {
      const file = path.join(workDir, 'source.pdf');
      fs.writeFileSync(file, buffer);
      const images = await pdfToImages(file, path.join(workDir, 'pages'), 150);
      const ocrParts = [];
      const deadline = Date.now() + OCR_TIME_BUDGET_MS;
      const chosen = images.slice(0, OCR_MAX_SLIDES);
      const results = new Array(chosen.length).fill('');
      await runPool(chosen, OCR_CONCURRENCY, async (img) => {
        const idx = chosen.indexOf(img);
        if (Date.now() > deadline) return;
        const remaining = Math.max(3000, Math.min(OCR_PER_IMAGE_MS, deadline - Date.now()));
        const t = await ocrFile(img, { timeoutMs: remaining });
        results[idx] = t;
      });
      chosen.forEach((img, i) => {
        if (results[i] && results[i].trim()) ocrParts.push(`Page ${i + 1}:\n${results[i]}`);
      });
      if (ocrParts.length) {
        const ocrText = clean(ocrParts.join('\n\n'));
        info.ocrUsed = true;
        info.ocrSlides = ocrParts.length;
        text = clean([text, ocrText].filter(Boolean).join('\n\n'));
      }
    } finally {
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  }
  info.slidesWithText = text ? 1 : 0;
  return { text: text.slice(0, MAX_TEXT), ...info };
}

// ---- Main reader ----------------------------------------------------------

async function extractDocument(buffer, filename, mime) {
  const ext = path.extname(filename || '').toLowerCase();
  const type = mime || '';
  const baseInfo = { kind: kindFromName(filename), method: 'text', slideCount: 0, slidesWithText: 0, ocrUsed: false, ocrSlides: 0 };
  const isPdf = ext === '.pdf';
  const isPptx = ext === '.pptx';
  const isPpt = ext === '.ppt';
  const isDocx = ext === '.docx';
  const isText = ext === '.txt' || ext === '.md' || ext === '.csv' || ext === '.rtf';
  try {
    // The file extension wins when it is known. A wrong browser MIME type on a
    // text file must not send it to the PowerPoint or Word reader.
    if (isPdf || (!ext && type === 'application/pdf')) return await extractPdfDocument(buffer);
    if (isPptx || (!ext && type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation')) {
      return await extractPptxDocument(buffer);
    }
    if (isPpt || (!ext && type === 'application/vnd.ms-powerpoint')) return await extractPptDocument(buffer);
    if (isDocx || (!ext && type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')) {
      const mammoth = require('mammoth');
      const result = await mammoth.extractRawText({ buffer });
      const text = clean(result.value).slice(0, MAX_TEXT);
      return { text, ...baseInfo, kind: 'doc', method: 'docx' };
    }
    if (isText || (!ext && type.startsWith('text/')) || type.startsWith('text/plain')) {
      return { text: clean(buffer.toString('utf8')).slice(0, MAX_TEXT), ...baseInfo, kind: 'text', method: 'text' };
    }
  } catch (err) {
    console.error('[extract] failed for', filename, '-', err.message);
    return { text: '', ...baseInfo };
  }
  return { text: '', ...baseInfo };
}

// Backwards-compatible helper that returns only the text.
async function extractText(buffer, filename, mime) {
  const result = await extractDocument(buffer, filename, mime);
  return result.text;
}

module.exports = { extractText, extractDocument, kindFromName, clean, hasCommand };
