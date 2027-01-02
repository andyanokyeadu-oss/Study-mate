// OCR support. Uses the system tesseract program when it is installed, and
// falls back to the WebAssembly build in the tesseract.js package when it is
// not. The rest of the app only calls ocrFile/ocrBuffer.

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { spawn, spawnSync } = require('node:child_process');

let systemChecked = false;
let systemTesseract = false;

function hasSystemTesseract() {
  if (!systemChecked) {
    systemChecked = true;
    try {
      const r = spawnSync('tesseract', ['--version'], { encoding: 'utf8', timeout: 8000 });
      systemTesseract = r.status === 0;
    } catch {
      systemTesseract = false;
    }
  }
  return systemTesseract;
}

function cleanOcrText(raw) {
  const lines = String(raw || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((l) => {
      if (l.length < 2) return false;
      if (!/[A-Za-z]{2,}/.test(l)) return false;
      // Single letters separated by spaces are usually noise from borders.
      if (l.length < 4 && !/[A-Za-z]{3,}/.test(l)) return false;
      return true;
    });
  // Drop lines that repeat the line just before them (common with slide headers).
  const out = [];
  for (const l of lines) {
    if (out.length && out[out.length - 1].toLowerCase() === l.toLowerCase()) continue;
    out.push(l);
  }
  return out.join('\n');
}

function runSystemTesseract(file, timeoutMs) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('tesseract', [file, 'stdout', '--psm', '3', '-l', 'eng'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, OMP_THREAD_LIMIT: '1' }
      });
    } catch {
      resolve('');
      return;
    }
    let out = '';
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
      finish(out.trim() || '');
    }, Math.max(5000, timeoutMs || 45000));
    child.stdout.on('data', (d) => {
      out += d.toString('utf8');
    });
    child.on('error', () => finish(''));
    child.on('close', (code) => finish(code === 0 || out.trim() ? out.trim() : ''));
  });
}

let jsWorkerPromise = null;
let jsChain = Promise.resolve();

async function getJsWorker() {
  if (!jsWorkerPromise) {
    jsWorkerPromise = (async () => {
      const { createWorker } = require('tesseract.js');
      const cachePath = path.join(os.tmpdir(), 'study-mate-ocr-cache');
      fs.mkdirSync(cachePath, { recursive: true });
      return createWorker('eng', 1, { cachePath, logger: () => {}, errorHandler: () => {} });
    })().catch((err) => {
      jsWorkerPromise = null;
      throw err;
    });
  }
  return jsWorkerPromise;
}

function runJsTesseract(file, timeoutMs) {
  // tesseract.js is slower and uses one worker, so calls run one at a time.
  const run = jsChain.then(async () => {
    const worker = await getJsWorker();
    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), Math.max(8000, timeoutMs || 45000)));
    const result = await Promise.race([worker.recognize(file), timeout]);
    return result && result.data && result.data.text ? result.data.text : '';
  });
  jsChain = run.catch(() => {});
  return run.catch((err) => {
    console.error('[ocr] tesseract.js failed:', err.message);
    return '';
  });
}

async function ocrFile(file, options = {}) {
  const timeoutMs = options.timeoutMs || 45000;
  if (!file || !fs.existsSync(file)) return '';
  if (hasSystemTesseract()) {
    const text = cleanOcrText(await runSystemTesseract(file, timeoutMs));
    if (text) return text;
    // Fall through to the JavaScript engine if the system one gave nothing.
  }
  try {
    return cleanOcrText(await runJsTesseract(file, timeoutMs));
  } catch {
    return '';
  }
}

async function ocrBuffer(buffer, ext = '.png', options = {}) {
  const tmp = path.join(os.tmpdir(), `sm-ocr-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  try {
    fs.writeFileSync(tmp, buffer);
    return await ocrFile(tmp, options);
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
  }
}

async function shutdownOcr() {
  if (jsWorkerPromise) {
    try {
      const worker = await jsWorkerPromise;
      if (worker && worker.terminate) await worker.terminate();
    } catch {
      /* ignore */
    }
    jsWorkerPromise = null;
  }
}

module.exports = { ocrFile, ocrBuffer, hasSystemTesseract, cleanOcrText, shutdownOcr };
