const path = require('node:path');
const fs = require('node:fs');

function loadEnvFile() {
  const p = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    if (process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
loadEnvFile();

const express = require('express');
const compression = require('compression');
const cookieParser = require('cookie-parser');
require('./db');
const { HttpError } = require('./util');
const { providerInfo } = require('./ai');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.get('/api/health', (req, res) => res.json({ ok: true, name: 'Study Mate', ai: providerInfo() }));

app.use('/api/auth', require('./routes/auth'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/materials', require('./routes/materials'));
app.use('/api/analytics', require('./routes/analytics'));
app.use('/api', require('./routes/academics'));
app.use('/api', require('./routes/study'));
app.use('/api', require('./routes/attempts'));
app.use('/api', require('./routes/review'));

app.use('/api', (req, res, next) => next(new HttpError(404, 'Not found.')));

const PUBLIC_DIR = path.join(__dirname, 'public');
app.use(
  express.static(PUBLIC_DIR, {
    index: false,
    setHeaders(res, filePath) {
      if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else res.setHeader('Cache-Control', 'no-cache');
    }
  })
);
app.get('*', (req, res) => {
  const indexFile = path.join(PUBLIC_DIR, 'index.html');
  if (!fs.existsSync(indexFile)) return res.status(503).send('Study Mate is starting. Please refresh in a moment.');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(indexFile);
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request data.' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large.' });
  console.error('[error]', err);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, '0.0.0.0', () => {
  const ai = providerInfo();
  console.log(`Study Mate is running on port ${PORT}. AI: ${ai.available ? `${ai.provider} (${ai.model})` : 'built-in study engine (no AI key set)'}`);
});
