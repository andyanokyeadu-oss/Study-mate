// Live check for PowerPoint/PDF uploads on the deployed Study Mate site.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const BASE = 'https://study-mate-production-c24c1f4a.up.railway.app';
const RAILWAY = '/tmp/rwcli/node_modules/.bin/railway';
const FIX = path.join(__dirname, 'fixtures');

function sshNode(code) {
  const b64 = Buffer.from(code, 'utf8').toString('base64');
  const env = { ...process.env };
  delete env.RAILWAY_API_TOKEN;
  delete env.RAILWAY_TOKEN;
  const r = spawnSync(RAILWAY, ['ssh', '-s', 'study-mate', `echo ${b64} | base64 -d | node`], {
    env,
    encoding: 'utf8',
    timeout: 90000,
    maxBuffer: 20 * 1024 * 1024
  });
  const lines = String(r.stdout || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('{') || l.startsWith('['));
  if (r.status !== 0 || !lines.length) {
    throw new Error(`ssh failed (${r.status}): ${(r.stderr || r.stdout || '').slice(0, 800)}`);
  }
  return JSON.parse(lines[lines.length - 1]);
}

async function api(method, url, body, cookie, timeoutMs = 180000) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + url, { method, headers, body: payload, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, res };
}

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS - ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err: err.message });
    console.log(`FAIL - ${name}: ${err.message}`);
  }
}

(async () => {
  const stamp = Date.now();
  const email = `liveslides${stamp}@example.com`;
  let uid = null;
  let cookie = null;
  let baseline = null;
  let cleanupDone = null;
  try {
    baseline = sshNode(`const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('/data/studymate.db',{readOnly:true});console.log(JSON.stringify({users:db.prepare('SELECT COUNT(*) n FROM users').get().n,materials:db.prepare('SELECT COUNT(*) n FROM materials').get().n,quizzes:db.prepare('SELECT COUNT(*) n FROM quizzes').get().n,attempts:db.prepare('SELECT COUNT(*) n FROM attempts').get().n,review:db.prepare('SELECT COUNT(*) n FROM review_items').get().n,andy:!!db.prepare('SELECT id FROM users WHERE id=1').get()}));`);

    const reg = await api('POST', '/api/auth/register', {
      name: 'Live Slides Test',
      email,
      password: 'LiveSlidesPass123!',
      university: 'Test University',
      programme: 'Civil Engineering',
      level: 'Year 2'
    });
    if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${JSON.stringify(reg.data).slice(0, 200)}`);
    uid = reg.data.user.id;
    if (uid === 1) throw new Error('refusing to use user id 1');
    const list = reg.res.headers.getSetCookie ? reg.res.headers.getSetCookie() : [reg.res.headers.get('set-cookie')];
    cookie = list.map((c) => String(c).split(';')[0]).filter(Boolean).join('; ');

    const upload = async (name, buffer) => {
      const form = new FormData();
      form.append('title', name);
      const type = name.endsWith('.pdf')
        ? 'application/pdf'
        : name.endsWith('.txt')
          ? 'text/plain'
          : name.endsWith('.ppt')
            ? 'application/vnd.ms-powerpoint'
            : 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
      form.append('file', new Blob([buffer], { type }), name);
      const r = await api('POST', '/api/materials', form, cookie);
      let text = '';
      if (r.status === 201) {
        const detail = await api('GET', `/api/materials/${r.data.material.id}`, undefined, cookie);
        text = detail.data.material.text || '';
      }
      return { ...r, text };
    };

    // 1. Full lecture deck (PPTX) rendered with LibreOffice and OCRed by tesseract.
    const upPptx = await upload('real-lecture.pptx', fs.readFileSync(path.join(FIX, 'real-lecture.pptx')));
    check('live PPTX upload is read with no unreadable warning', () => {
      if (upPptx.status !== 201) throw new Error(`status ${upPptx.status} ${JSON.stringify(upPptx.data).slice(0, 200)}`);
      if (upPptx.data.warning) throw new Error(`warning: ${upPptx.data.warning}`);
      if (upPptx.data.material.char_count < 800) throw new Error(`char_count=${upPptx.data.material.char_count}`);
    });
    check('live PPTX keeps slides, table, question, notes and OCR labels', () => {
      const t = upPptx.text;
      for (const want of [
        'Slide 1: Normal Stress and Strain',
        'Definition: Normal stress is the internal force per unit area',
        'Question: What is Hooke’s law?',
        'Example: A steel bar of area 0.02 m2',
        'Slide 2: Concrete Mix Design',
        'Table: Grade | Strength ; C20 | 20 MPa ; C30 | 30 MPa.',
        'Slide 4: Surveying and Levelling',
        'Slide 6: Density and Materials',
        'Speaker notes: Remember that Young’s modulus',
        'Speaker notes: Revise the closing error calculation'
      ]) {
        if (!t.includes(want)) throw new Error(`missing: ${want}\n--- text ---\n${t.slice(0, 1500)}`);
      }
    });
    check('live PPTX OCR reads image and diagram text without duplicates', () => {
      const t = upPptx.text;
      if (!/\(OCR\):/.test(t)) throw new Error(`no OCR line found\n${t.slice(0, 1200)}`);
      if (!/Yield Point/.test(t)) throw new Error('OCR did not read "Yield Point"');
      if (!/Fracture Point/.test(t)) throw new Error('OCR did not read "Fracture Point"');
      const slide1 = t.split('\n\n').find((b) => b.startsWith('Slide 1:'));
      const ocrLine = (slide1.match(/\(OCR\): (.*)/) || [])[1] || '';
      if (!ocrLine) throw new Error('slide 1 OCR line missing');
      const occurrences = (slide1.match(/Yield Point/g) || []).length;
      if (occurrences > 1) throw new Error(`duplicate OCR label on slide 1: ${ocrLine}`);
      const slide3 = t.split('\n\n').find((b) => b.startsWith('Slide 3'));
      if (!slide3 || !/\(OCR\):/.test(slide3)) throw new Error('image-only slide 3 was not OCRed');
    });

    // 2. Old binary PowerPoint (.ppt), made from the same deck by LibreOffice.
    const upPpt = await upload('real-lecture.ppt', fs.readFileSync(path.join(FIX, 'real-lecture.ppt')));
    check('live PPT upload is read with LibreOffice and OCR', () => {
      if (upPpt.status !== 201) throw new Error(`status ${upPpt.status} ${JSON.stringify(upPpt.data).slice(0, 200)}`);
      if (upPpt.data.warning) throw new Error(`warning: ${upPpt.data.warning}`);
      if (upPpt.data.material.char_count < 800) throw new Error(`char_count=${upPpt.data.material.char_count}`);
      const t = upPpt.text;
      for (const want of [
        'Slide 1: Normal Stress and Strain',
        'Definition: Normal stress is the internal force per unit area that resists deformation.',
        'Question: What is Hooke’s law?',
        'Example: A steel bar of area 0.02 m2 carries a force of 2500 N.',
        'Slide 2: Concrete Mix Design',
        'Slide 4: Surveying and Levelling',
        'Slide 5: Work and Power',
        'Slide 6: Density and Materials'
      ]) {
        if (!t.includes(want)) throw new Error(`PPT text missing: ${want}\n--- text ---\n${t.slice(0, 1800)}`);
      }
      if (!/\(OCR\):/.test(t) || !/Yield Point/.test(t)) throw new Error(`PPT OCR missing\n${t.slice(0, 1200)}`);
    });

    // 3. Image-only PPTX.
    const upImg = await upload('image-only.pptx', fs.readFileSync(path.join(FIX, 'image-only.pptx')));
    check('live image-only PPTX is read by OCR and not marked unreadable', () => {
      if (upImg.status !== 201) throw new Error(`status ${upImg.status}`);
      if (upImg.data.warning) throw new Error(`warning: ${upImg.data.warning}`);
      if (upImg.data.material.char_count < 40) throw new Error(`char_count=${upImg.data.material.char_count}`);
      for (const want of ['Yield Point', 'Fracture Point']) {
        if (!upImg.text.includes(want)) throw new Error(`missing OCR text ${want}: ${upImg.text}`);
      }
    });

    // 4. Existing PDF, scanned PDF and TXT paths.
    const upPdf = await upload('sample.pdf', fs.readFileSync(path.join(FIX, 'sample.pdf')));
    check('live text PDF reading still works', () => {
      if (upPdf.status !== 201) throw new Error(`status ${upPdf.status}`);
      if (!/Photosynthesis is the process/.test(upPdf.text)) throw new Error(`PDF text missing: ${upPdf.text.slice(0, 300)}`);
    });
    const upScan = await upload('scanned-image.pdf', fs.readFileSync(path.join(FIX, 'scanned-image.pdf')));
    check('live scanned PDF is read by OCR fallback', () => {
      if (upScan.status !== 201) throw new Error(`status ${upScan.status}`);
      if (upScan.data.warning) throw new Error(`warning: ${upScan.data.warning}`);
      if (!/Yield Point/.test(upScan.text) || !/Fracture Point/.test(upScan.text)) throw new Error(`OCR text missing: ${upScan.text.slice(0, 500)}`);
    });
    const upTxt = await upload('notes.txt', Buffer.from('Water is made of hydrogen and oxygen atoms. It has three states of matter.'));
    check('live TXT upload still works', () => {
      if (upTxt.status !== 201) throw new Error(`status ${upTxt.status}`);
      if (upTxt.data.warning) throw new Error(`warning: ${upTxt.data.warning}`);
      if (!/hydrogen and oxygen/.test(upTxt.text)) throw new Error('TXT text missing');
    });

    // 5. Quiz generation uses the extracted slide text.
    let quizCheck = null;
    try {
      const gen = await api(
        'POST',
        '/api/quizzes/generate',
        {
          materialId: upPptx.data.material.id,
          title: 'Live slide quiz check',
          difficulty: 'intermediate',
          mode: 'standard',
          counts: { mcq: 2, truefalse: 2, fill: 1, theory: 1 },
          timer_mode: 'none'
        },
        cookie,
        180000
      );
      quizCheck = gen;
    } catch (err) {
      quizCheck = { status: 0, data: { error: err.message } };
    }
    check('live quiz generation works from slide text', () => {
      if (quizCheck.status !== 201) throw new Error(`status ${quizCheck.status} ${JSON.stringify(quizCheck.data).slice(0, 300)}`);
      const q = quizCheck.data.quiz;
      if (!q || !q.question_count || q.question_count < 3) throw new Error(`quiz=${JSON.stringify(q)}`);
    });
  } finally {
    if (uid && uid !== 1) {
      cleanupDone = sshNode(`const {DatabaseSync}=require('node:sqlite');const fs=require('node:fs');const db=new DatabaseSync('/data/studymate.db');db.exec('PRAGMA foreign_keys = ON;');const u=db.prepare('SELECT id,email FROM users WHERE id=?').get(${uid});if(u&&/^liveslides\\d+@example\\.com$/.test(u.email)){db.prepare('DELETE FROM users WHERE id=?').run(${uid});}try{fs.rmSync('/data/uploads/${uid}',{recursive:true,force:true});}catch{}console.log(JSON.stringify({removed:u?u.email:null,users:db.prepare('SELECT COUNT(*) n FROM users').get().n,materials:db.prepare('SELECT COUNT(*) n FROM materials').get().n,quizzes:db.prepare('SELECT COUNT(*) n FROM quizzes').get().n,attempts:db.prepare('SELECT COUNT(*) n FROM attempts').get().n,review:db.prepare('SELECT COUNT(*) n FROM review_items').get().n,andy:!!db.prepare('SELECT id FROM users WHERE id=1').get()}));`);
      console.log('CLEANUP', JSON.stringify(cleanupDone), 'BASELINE', JSON.stringify(baseline));
    }
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} live checks passed`);
  if (failed.length || !cleanupDone || JSON.stringify(cleanupDone) !== JSON.stringify({ removed: email, ...baseline })) {
    process.exitCode = 1;
  }
})().catch((err) => {
  console.error('LIVE SLIDES CHECK FAILED:', err.message);
  process.exit(1);
});
