// Live check: upload a 55-slide lecture deck with images and diagrams.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const BASE = 'https://study-mate-production-c24c1f4a.up.railway.app';
const RAILWAY = '/tmp/rwcli/node_modules/.bin/railway';
const DECK = path.join(__dirname, 'fixtures', 'big-lecture.pptx');
const SLIDES = 55;

function sshNode(code) {
  const b64 = Buffer.from(code, 'utf8').toString('base64');
  const env = { ...process.env };
  delete env.RAILWAY_API_TOKEN;
  delete env.RAILWAY_TOKEN;
  const r = spawnSync(RAILWAY, ['ssh', '-s', 'study-mate', `echo ${b64} | base64 -d | node`], {
    env,
    encoding: 'utf8',
    timeout: 90000,
    maxBuffer: 5 * 1024 * 1024
  });
  const lines = String(r.stdout || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('{') || l.startsWith('['));
  if (r.status !== 0 || !lines.length) throw new Error(`ssh failed (${r.status}): ${(r.stderr || r.stdout || '').slice(0, 600)}`);
  return JSON.parse(lines[lines.length - 1]);
}

(async () => {
  const stamp = Date.now();
  const email = `livebigdeck${stamp}@example.com`;
  let uid = null;
  let cookie = null;
  let baseline = null;
  let cleanupDone = null;
  try {
    baseline = sshNode(`const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('/data/studymate.db',{readOnly:true});console.log(JSON.stringify({users:db.prepare('SELECT COUNT(*) n FROM users').get().n,materials:db.prepare('SELECT COUNT(*) n FROM materials').get().n,quizzes:db.prepare('SELECT COUNT(*) n FROM quizzes').get().n,attempts:db.prepare('SELECT COUNT(*) n FROM attempts').get().n,review:db.prepare('SELECT COUNT(*) n FROM review_items').get().n,andy:!!db.prepare('SELECT id FROM users WHERE id=1').get()}));`);

    const reg = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Big Deck Test', email, password: 'BigDeckPass123!', university: 'Test University', programme: 'Civil Engineering', level: 'Year 2' })
    });
    const regData = await reg.json();
    if (reg.status !== 201) throw new Error(`register failed ${reg.status}: ${JSON.stringify(regData).slice(0, 200)}`);
    uid = regData.user.id;
    if (uid === 1) throw new Error('refusing to use user id 1');
    const cookies = reg.headers.getSetCookie ? reg.headers.getSetCookie() : [reg.headers.get('set-cookie')];
    cookie = cookies.map((c) => String(c).split(';')[0]).filter(Boolean).join('; ');

    const buffer = fs.readFileSync(DECK);
    const form = new FormData();
    form.append('title', 'Big lecture deck test');
    form.append('file', new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }), 'big-lecture.pptx');

    const t0 = Date.now();
    const res = await fetch(`${BASE}/api/materials`, { method: 'POST', headers: { cookie }, body: form, signal: AbortSignal.timeout(300000) });
    const elapsedMs = Date.now() - t0;
    const data = await res.json();
    console.log(`UPLOAD status=${res.status} elapsed_s=${(elapsedMs / 1000).toFixed(1)}`);
    if (res.status !== 201) throw new Error(`upload failed ${res.status}: ${JSON.stringify(data).slice(0, 400)}`);
    const materialId = data.material.id;
    console.log('UPLOAD response:', JSON.stringify({ id: materialId, char_count: data.material.char_count, warning: data.warning, size: data.material.size }));

    const stored = sshNode(`const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('/data/studymate.db',{readOnly:true});const row=db.prepare('SELECT text, char_count FROM materials WHERE id=?').get(${materialId});console.log(JSON.stringify(row));`);
    const text = stored.text || '';
    const blocks = text.split(/\n\n+/);
    const slideBlocks = new Map();
    for (const b of blocks) {
      const m = b.match(/^Slide (\d+)(?::\s*(.*))?$/m);
      if (m) slideBlocks.set(Number(m[1]), b);
    }
    const nums = [...slideBlocks.keys()].sort((a, b) => a - b);
    const expectedNums = Array.from({ length: SLIDES }, (_, i) => i + 1);
    const missingNumbers = expectedNums.filter((n) => !slideBlocks.has(n));
    const emptySlides = [];
    const wrongTitles = [];
    let ocrSlides = 0;
    let notesSlides = 0;
    for (let n = 1; n <= SLIDES; n++) {
      const b = slideBlocks.get(n);
      if (!b) continue;
      const lines = b.split('\n');
      const title = lines[0] || '';
      if (!title.startsWith(`Slide ${n}: Lecture ${n}:`) && !title.startsWith(`Slide ${n}:`)) wrongTitles.push(`${n}:${title}`);
      const content = lines.slice(1).join('').trim();
      if (!content) emptySlides.push(n);
      if (/\(OCR\):/.test(b)) ocrSlides++;
      if (/Speaker notes:/.test(b)) notesSlides++;
    }
    const ocrLabels = ['Yield Point', 'Fracture Point', 'Stress Strain Curve', 'Water Cement Ratio', 'Compressive Strength', 'Workability'].filter((w) => text.includes(w));
    const tableCount = (text.match(/^Table:/gm) || []).length;
    const summary = {
      slideCount: stored.char_count,
      textChars: text.length,
      slidesFound: nums.length,
      first: nums[0],
      last: nums[nums.length - 1],
      missingNumbers,
      emptySlides,
      wrongTitles: wrongTitles.slice(0, 5),
      ocrSlides,
      notesSlides,
      tableCount,
      ocrLabels
    };
    console.log('CHECK', JSON.stringify(summary));

    const ok = res.status === 201 && data.warning === null && nums.length === SLIDES && missingNumbers.length === 0 && emptySlides.length === 0 && wrongTitles.length === 0 && ocrSlides >= 30 && notesSlides >= 10 && tableCount >= 10 && ocrLabels.length >= 3;
    console.log(ok ? 'PASS - every slide of the 55-slide deck was read' : 'FAIL - deck reading check did not pass');
    if (!ok) process.exitCode = 1;
  } finally {
    if (uid && uid !== 1) {
      cleanupDone = sshNode(`const {DatabaseSync}=require('node:sqlite');const fs=require('node:fs');const db=new DatabaseSync('/data/studymate.db');db.exec('PRAGMA foreign_keys = ON;');const u=db.prepare('SELECT id,email FROM users WHERE id=?').get(${uid});if(u&&/^livebigdeck\\d+@example\\.com$/.test(u.email)){db.prepare('DELETE FROM users WHERE id=?').run(${uid});}try{fs.rmSync('/data/uploads/${uid}',{recursive:true,force:true});}catch{}console.log(JSON.stringify({removed:u?u.email:null,users:db.prepare('SELECT COUNT(*) n FROM users').get().n,materials:db.prepare('SELECT COUNT(*) n FROM materials').get().n,quizzes:db.prepare('SELECT COUNT(*) n FROM quizzes').get().n,attempts:db.prepare('SELECT COUNT(*) n FROM attempts').get().n,review:db.prepare('SELECT COUNT(*) n FROM review_items').get().n,andy:!!db.prepare('SELECT id FROM users WHERE id=1').get()}));`);
      console.log('CLEANUP', JSON.stringify(cleanupDone), 'BASELINE', JSON.stringify(baseline));
      if (baseline && JSON.stringify(cleanupDone) !== JSON.stringify({ removed: email, ...baseline })) {
        console.log('FAIL - cleanup did not return data to the baseline');
        process.exitCode = 1;
      }
    }
  }
})().catch((err) => {
  console.error('LIVE BIG DECK CHECK FAILED:', err.message);
  process.exit(1);
});
