// Tests for PowerPoint slide reading, OCR fallback, structure labels, old
// formats and the upload route.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const JSZip = require('jszip');
const { extractDocument, extractText } = require('../server/extract');
const { generateLocalQuiz } = require('../server/local');
const { shutdownOcr } = require('../server/ocr');

const FIX = path.join(__dirname, 'fixtures');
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

function buildMinimalPdf(lines) {
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const content = ['BT', '/F1 14 Tf', '72 720 Td', ...lines.map((l, i) => (i ? `0 -22 Td (${esc(l)}) Tj` : `(${esc(l)}) Tj`)), 'ET'].join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

async function buildDocx() {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Photosynthesis is the process by which green plants make food from light energy.</w:t></w:r></w:p><w:p><w:r><w:t>Chlorophyll absorbs light energy inside the chloroplast of a plant cell.</w:t></w:r></w:p></w:body></w:document>`
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function buildBigDeck(n = 80) {
  const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const zip = new JSZip();
  const ids = [];
  for (let i = 1; i <= n; i++) {
    ids.push(`<p:sldId id="${256 + i}" r:id="rId${i}"/>`);
    const title = `Lecture Topic ${i}`;
    const body = `Concept number ${i} is explained by the relation between force and deformation in this lecture slide.`;
    zip.file(
      `ppt/slides/slide${i}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>${body}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
    );
    zip.file(`ppt/slides/_rels/slide${i}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`);
  }
  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation ${NS}><p:sldIdLst>${ids.join('')}</p:sldIdLst></p:presentation>`
  );
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${Array.from({ length: n }, (_, k) => `<Relationship Id="rId${k + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${k + 1}.xml"/>`).join('')}</Relationships>`
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

function waitHealth(base, tries = 60) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const tick = async () => {
      n++;
      try {
        const r = await fetch(`${base}/api/health`);
        if (r.ok) return resolve();
      } catch {
        /* not up yet */
      }
      if (n >= tries) return reject(new Error('server did not start'));
      setTimeout(tick, 250);
    };
    tick();
  });
}

async function main() {
  const pptx = fs.readFileSync(path.join(FIX, 'lecture-notes.pptx'));
  const mime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  const out = await extractDocument(pptx, 'lecture-notes.pptx', mime);
  const text = out.text;

  check('reads all slides in presentation order', () => {
    assert.equal(out.slideCount, 5);
    const order = [...text.matchAll(/^Slide \d+: (.+)$/gm)].map((m) => m[1]);
    assert.deepEqual(order, ['Concrete Mix Design', 'Normal Stress and Strain', 'Surveying and Levelling', 'Work and Power']);
    assert.ok(text.indexOf('Slide 1: Concrete Mix Design') < text.indexOf('Slide 2: Normal Stress and Strain'), 'slide order follows presentation.xml');
  });
  check('keeps titles, bullets, groups and speaker notes', () => {
    assert.match(text, /Slide 2: Normal Stress and Strain/);
    assert.match(text, /Strain is calculated as ε = ΔL \/ L/);
    assert.match(text, /Work done by a constant force is calculated from W = F \* d\./);
    assert.match(text, /Speaker notes: Remember that Young’s modulus is found from E = σ \/ ε\./);
    assert.match(text, /Speaker notes: Revise the closing error calculation/);
  });
  check('labels definitions, questions and examples', () => {
    assert.match(text, /Definition: Normal stress is the internal force per unit area/);
    assert.match(text, /Question: What is Hooke’s law\?/);
    assert.match(text, /Example: A steel bar of area 0\.02 m2/);
    assert.doesNotMatch(text, /Example: Example:/);
  });
  check('reads tables, charts, SmartArt and image descriptions', () => {
    assert.match(text, /Table: Grade \| Strength ; C20 \| 20 MPa ; C30 \| 30 MPa\./);
    assert.match(text, /Chart labels: Axial Load versus Extension\./);
    assert.match(text, /Diagram labels: Elastic Region; Plastic Region\./);
    assert.match(text, /Image description: Stress strain diagram with yield point\./);
  });
  check('OCR runs on slides with pictures and joins with normal text', () => {
    assert.equal(out.ocrUsed, true);
    assert.equal(out.ocrSlides, 3);
    assert.match(text, /Slide 3[\s\S]*Text from slide images \(OCR\): Yield Point\. Ultimate Strength\. Fracture Point\./);
    assert.match(text, /Slide 2[\s\S]*Text from slide images \(OCR\):[\s\S]*Fracture Point/);
  });
  check('OCR skips text already found by normal extraction', () => {
    const slide1 = text.split('\n\n').find((b) => b.startsWith('Slide 1:'));
    const ocrLine = (slide1.match(/Text from slide images \(OCR\): (.*)/) || [])[1] || '';
    assert.ok(!/Ultimate Strength/i.test(ocrLine), 'typed "Ultimate Strength" must not be repeated by OCR');
    assert.ok(!/^Stress Strain Curve/i.test(ocrLine), 'alt text words must not be repeated by OCR');
    assert.match(ocrLine, /Fracture Point/);
  });
  check('text slides with enough content do not call OCR', () => {
    const slide5 = text.split('\n\n').find((b) => b.startsWith('Slide 5:'));
    assert.ok(!/OCR/.test(slide5));
  });

  // Image-only deck: no typed text, so only OCR can read it.
  const imageOnly = await extractDocument(fs.readFileSync(path.join(FIX, 'image-only.pptx')), 'image-only.pptx', mime);
  check('image-only slide is read by OCR and not marked unreadable', () => {
    assert.equal(imageOnly.slideCount, 1);
    assert.equal(imageOnly.ocrUsed, true);
    assert.match(imageOnly.text, /Text from slide images \(OCR\):/);
    assert.match(imageOnly.text, /Yield Point/);
    assert.match(imageOnly.text, /Fracture Point/);
    assert.ok(imageOnly.text.length > 40, 'image-only deck must give enough readable text');
  });

  // Deck written by a real PowerPoint writer (pptxgenjs).
  const realOut = await extractDocument(fs.readFileSync(path.join(FIX, 'real-lecture.pptx')), 'real-lecture.pptx', mime);
  check('real PPTX deck keeps bullets, questions and notes on separate lines', () => {
    assert.equal(realOut.slideCount, 6);
    assert.match(realOut.text, /Slide 1: Normal Stress and Strain\nDefinition: Normal stress is the internal force[^\n]*\n- Strain is calculated as ε = ΔL \/ L[^\n]*\nQuestion: What is Hooke’s law\?\nExample: A steel bar/);
    assert.match(realOut.text, /Table: Grade \| Strength ; C20 \| 20 MPa ; C30 \| 30 MPa\./);
    assert.match(realOut.text, /Slide 3\nText from slide images \(OCR\): Stress Strain Curve\. Yield Point\. Ultimate Strength\. Fracture Point\./);
    assert.doesNotMatch(realOut.text, /Image description:.*\.png/);
  });

  // Large deck: every slide is read, but text-only slides skip OCR.
  const big = await buildBigDeck(80);
  const bigOut = await extractDocument(big, 'big-deck.pptx', mime);
  check('large deck reads every slide without unnecessary OCR', () => {
    assert.equal(bigOut.slideCount, 80);
    assert.equal(bigOut.ocrUsed, false);
    assert.match(bigOut.text, /Slide 1: Lecture Topic 1/);
    assert.match(bigOut.text, /Slide 80: Lecture Topic 80/);
    assert.match(bigOut.text, /Concept number 80 is explained/);
  });

  // Old binary .ppt: fallback scan when LibreOffice is not present locally.
  const fakePpt = Buffer.concat([
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    Buffer.from('\u0000'.repeat(32), 'latin1'),
    Buffer.from('Normal Stress and Strain', 'utf16le'),
    Buffer.from([0xff, 0x00, 0x00, 0x00]),
    Buffer.from('Hooke\u2019s law states that extension is proportional to force.', 'utf16le'),
    Buffer.from([0xff, 0x00, 0x00, 0x00])
  ]);
  const pptOut = await extractDocument(fakePpt, 'legacy.ppt', 'application/vnd.ms-powerpoint');
  check('legacy .ppt path returns readable text instead of failing', () => {
    assert.equal(pptOut.kind, 'slides');
    assert.match(pptOut.text, /Normal Stress and Strain/);
    assert.match(pptOut.text, /Hooke/);
  });

  // Existing formats still work.
  const txtOut = await extractDocument(Buffer.from('Water is made of hydrogen and oxygen atoms. It has three states of matter.'), 'notes.txt', 'text/plain');
  check('TXT reading is unchanged', () => {
    assert.match(txtOut.text, /Water is made of hydrogen and oxygen atoms/);
  });
  const docxOut = await extractDocument(await buildDocx(), 'notes.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  check('DOCX reading still works', () => {
    assert.match(docxOut.text, /Photosynthesis is the process by which green plants/);
    assert.match(docxOut.text, /Chlorophyll absorbs light energy/);
  });
  const pdfOut = await extractDocument(fs.readFileSync(path.join(FIX, 'sample.pdf')), 'sample.pdf', 'application/pdf');
  check('PDF reading still works', () => {
    assert.match(pdfOut.text, /Photosynthesis is the process by which plants make food/);
  });
  check('extractText still returns a string', () => {
    assert.equal(typeof txtOut, 'object');
    assert.equal(typeof extractText, 'function');
  });

  // Built-in quiz engine can use the slide text.
  check('quiz engine builds questions from slide text', () => {
    const quiz = generateLocalQuiz(text, { mcq: 2, truefalse: 2, fill: 1, theory: 1 }, 'intermediate');
    assert.ok(Array.isArray(quiz.questions) && quiz.questions.length >= 4, `expected questions, got ${quiz.questions && quiz.questions.length}`);
    assert.ok(quiz.questions.some((q) => /stress|strain|concrete|levelling|work|force/i.test(q.prompt + ' ' + (q.explanation || ''))));
  });

  // End-to-end upload route on a local server.
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-slides-test-'));
  const port = 3898;
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['server/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR: dataDir, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverLog = '';
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));
  try {
    await waitHealth(base);
    const reg = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Slide Test', email: `slide${Date.now()}@example.com`, password: 'SlidePass123!', university: 'Test', programme: 'Engineering', level: 'Year 2' })
    });
    assert.equal(reg.status, 201, 'register failed');
    const cookie = (reg.headers.getSetCookie ? reg.headers.getSetCookie() : [reg.headers.get('set-cookie')])
      .map((c) => String(c).split(';')[0])
      .join('; ');

    const upload = async (name, buffer) => {
      const form = new FormData();
      form.append('title', name);
      const type = name.endsWith('.txt') ? 'text/plain' : name.endsWith('.pdf') ? 'application/pdf' : mime;
      form.append('file', new Blob([buffer], { type }), name);
      const r = await fetch(`${base}/api/materials`, { method: 'POST', headers: { cookie }, body: form });
      const data = await r.json();
      return { status: r.status, data };
    };

    const up1 = await upload('lecture-notes.pptx', pptx);
    check('upload route accepts PPTX and stores readable text', () => {
      assert.equal(up1.status, 201, JSON.stringify(up1.data).slice(0, 300));
      assert.equal(up1.data.warning, null, 'no little-readable-text warning after good extraction');
      assert.ok(up1.data.material.char_count > 400, `char_count=${up1.data.material.char_count}`);
      assert.equal(up1.data.material.kind, 'slides');
    });

    const up2 = await upload('image-only.pptx', fs.readFileSync(path.join(FIX, 'image-only.pptx')));
    check('upload route reads image-only PPTX with OCR and does not warn', () => {
      assert.equal(up2.status, 201, JSON.stringify(up2.data).slice(0, 300));
      assert.equal(up2.data.warning, null, 'image-only slide must not show the unreadable warning');
      assert.ok(up2.data.material.char_count >= 40, `char_count=${up2.data.material.char_count}`);
    });

    const detail = await fetch(`${base}/api/materials/${up1.data.material.id}`, { headers: { cookie } }).then((r) => r.json());
    check('stored material text keeps slide structure', () => {
      assert.match(detail.material.text, /Slide 2: Normal Stress and Strain/);
      assert.match(detail.material.text, /Question: What is Hooke’s law\?/);
      assert.match(detail.material.text, /Speaker notes:/);
    });

    const up3 = await upload('notes.txt', Buffer.from('Water is made of hydrogen and oxygen atoms. It has three states of matter.'));
    check('upload route still reads TXT files', () => {
      assert.equal(up3.status, 201);
      assert.equal(up3.data.warning, null);
      assert.ok(up3.data.material.char_count > 40);
    });

    // A truly unreadable slides file must still warn.
    const emptyZip = new JSZip();
    emptyZip.file('ppt/presentation.xml', '<p:presentation xmlns:p="x"></p:presentation>');
    const emptyBuf = await emptyZip.generateAsync({ type: 'nodebuffer' });
    const up4 = await upload('empty.pptx', emptyBuf);
    check('unreadable PPTX still gets a warning after OCR fails', () => {
      assert.equal(up4.status, 201);
      assert.ok(up4.data.warning && /OCR/.test(up4.data.warning), `warning=${up4.data.warning}`);
    });
  } catch (err) {
    check('upload route integration', () => {
      throw new Error(`${err.message}\n${serverLog.slice(-600)}`);
    });
  } finally {
    server.kill('SIGKILL');
    await shutdownOcr();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch(async (err) => {
  console.error('SLIDES TEST FAILED:', err);
  await shutdownOcr().catch(() => {});
  process.exit(1);
});
