// Builds PowerPoint test files for the slide reader tests.
const fs = require('node:fs');
const path = require('node:path');
const JSZip = require('jszip');

const OUT = __dirname;
const IMAGE = path.join(OUT, 'stress-strain.png');

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

function slideXml(shapes) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld ${NS}><p:cSld><p:spTree>
<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
<p:grpSpPr/>
${shapes}
</p:spTree></p:cSld></p:sld>`;
}

function shape(id, name, ph, paragraphs = [], extra = '') {
  const phXml = ph ? `<p:nvPr><p:ph type="${ph}"/></p:nvPr>` : '<p:nvPr/>';
  const paras = paragraphs
    .map((p) => {
      const text = typeof p === 'string' ? p : p.text;
      const bullet = typeof p === 'object' && p.bullet;
      return `<a:p><a:pPr${bullet ? '><a:buChar char="•"/></a:pPr' : '/>'}<a:r><a:t>${escapeXml(text)}</a:t></a:r></a:p>`;
    })
    .join('');
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/>${phXml}</p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm></p:spPr>${extra}<p:txBody><a:bodyPr/>${paras}</p:txBody></p:sp>`;
}

function picture(id, name, descr, rId) {
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}" descr="${descr}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rId}"/></p:blipFill><p:spPr/></p:pic>`;
}

function table(id, rows) {
  const tr = rows
    .map((r) => `<a:tr>${r.map((c) => `<a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>${escapeXml(c)}</a:t></a:r></a:p></a:txBody></a:tc>`).join('')}</a:tr>`)
    .join('');
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl>${tr}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function rels(list) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map((r) => `<Relationship Id="${r.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${r.type}" Target="${r.target}"/>`)
    .join('')}</Relationships>`;
}

function notesSlide(text) {
  return slideXml(shape(2, 'Notes', null, [text]));
}

// Build a full deck. slides: [{name, xml, rels:[{id,type,target}], notes}] in file order;
// order: array of slide numbers (1-based file numbers) for presentation order.
async function buildDeck(file, slides, order) {
  const zip = new JSZip();
  const orderList = order || slides.map((_, i) => i + 1);
  const sldIds = orderList
    .map((fileNo, i) => `<p:sldId id="${256 + i}" r:id="rId${fileNo}"/>`)
    .join('');
  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation ${NS}><p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>`
  );
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    rels(orderList.map((fileNo) => ({ id: `rId${fileNo}`, type: 'slide', target: `slides/slide${fileNo}.xml` })))
  );
  slides.forEach((slide, i) => {
    const no = i + 1;
    zip.file(`ppt/slides/slide${no}.xml`, slide.xml);
    if (slide.rels && slide.rels.length) zip.file(`ppt/slides/_rels/slide${no}.xml.rels`, rels(slide.rels));
    if (slide.notes) {
      zip.file(`ppt/notesSlides/notesSlide${no}.xml`, notesSlide(slide.notes));
      const relsPath = `ppt/slides/_rels/slide${no}.xml.rels`;
      let existing = zip.file(relsPath);
      const extra = `<Relationship Id="rIdNotes${no}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${no}.xml"/>`;
      if (existing) {
        const old = existing._data || '';
        // Simpler: rebuild the rels string with an extra entry in the generator below.
      }
      slide.__notesRel = { id: `rIdNotes${no}`, type: 'notesSlide', target: `../notesSlides/notesSlide${no}.xml` };
    }
  });
  // Re-write slide rels with notes relationships included.
  slides.forEach((slide, i) => {
    const no = i + 1;
    const list = (slide.rels || []).slice();
    if (slide.__notesRel) list.push(slide.__notesRel);
    if (list.length) zip.file(`ppt/slides/_rels/slide${no}.xml.rels`, rels(list));
  });
  const img = fs.readFileSync(IMAGE);
  zip.file('ppt/media/image1.png', img);
  if (slides.some((s) => s.chart)) {
    zip.file(
      'ppt/charts/chart1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>Axial Load versus Extension</a:t></a:r></a:p></c:rich></c:tx></c:title></c:chart></c:chartSpace>`
    );
  }
  if (slides.some((s) => s.diagram)) {
    zip.file(
      'ppt/diagrams/data1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:ptLst><dgm:pt><dgm:t><a:p><a:r><a:t>Elastic Region</a:t></a:r></a:p><a:p><a:r><a:t>Plastic Region</a:t></a:r></a:p></dgm:t></dgm:pt></dgm:ptLst></dgm:dataModel>`
    );
  }
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(path.join(OUT, file), buf);
  return buf;
}

async function main() {
  // Full lecture deck. File order differs from presentation order on purpose:
  // presentation order is slide2, slide1, slide3, slide4, slide5.
  const slide1 = slideXml(
    shape(2, 'Title', 'title', ['Normal Stress and Strain']) +
      shape(3, 'Body', 'body', [
        { text: 'Normal stress is the internal force per unit area that resists deformation.' },
        { text: 'Strain is calculated as ε = ΔL / L and has no unit.' },
        { text: 'What is Hooke\u2019s law?' },
        { text: 'Example: A steel bar of area 0.02 m2 carries a force of 2500 N.' }
      ]) +
      picture(4, 'Diagram', 'Stress strain diagram with yield point', 'rIdImg1')
  );
  const slide2 = slideXml(
    shape(2, 'Title', 'title', ['Concrete Mix Design']) +
      shape(3, 'Body', 'body', [
        { text: 'The water-cement ratio controls the strength and durability of concrete.' },
        { text: 'Ultimate Strength' },
        { text: 'A lower water-cement ratio increases the compressive strength of concrete.' }
      ]) +
      table(4, [
        ['Grade', 'Strength'],
        ['C20', '20 MPa'],
        ['C30', '30 MPa']
      ]) +
      picture(5, 'Chart', 'Stress strain curve picture', 'rIdImg1')
  );
  const slide3 = slideXml(picture(2, 'OnlyImage', 'Diagram of stress and strain labels', 'rIdImg1'));
  const slide4 = slideXml(
    shape(2, 'Title', 'title', ['Surveying and Levelling']) +
      shape(3, 'Body', 'body', [
        { text: 'Levelling is the procedure used to determine the difference in height between two points on the ground.' },
        { text: 'The reduced level of a point is its height above a chosen datum.' },
        { text: 'In a closed traverse, the sum of the backsight and foresight readings must agree with the known height difference between the benchmark points.' }
      ]) +
      shape(6, 'SmartArt', null, [], '') +
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="7" name="Diagram"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"/></a:graphic></p:graphicFrame>`
  );
  const slide5 = slideXml(
    shape(2, 'Title', 'title', ['Work and Power']) +
      `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="8" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
      shape(9, 'GroupText', null, ['Work done by a constant force is calculated from W = F * d.']) +
      `</p:grpSp>`
  );

  await buildDeck(
    'lecture-notes.pptx',
    [
      { xml: slide1, notes: 'Remember that Young\u2019s modulus is found from E = σ / ε.', rels: [{ id: 'rIdImg1', type: 'image', target: '../media/image1.png' }] },
      { xml: slide2, rels: [{ id: 'rIdImg1', type: 'image', target: '../media/image1.png' }, { id: 'rIdChart1', type: 'chart', target: '../charts/chart1.xml' }], chart: true },
      { xml: slide3, rels: [{ id: 'rIdImg1', type: 'image', target: '../media/image1.png' }] },
      { xml: slide4, diagram: true, rels: [{ id: 'rIdDiag1', type: 'diagramData', target: '../diagrams/data1.xml' }], notes: 'Revise the closing error calculation before the test.' },
      { xml: slide5 }
    ],
    [2, 1, 3, 4, 5]
  );

  // Image-only deck: no typed text at all. OCR must read the picture.
  const imageOnly = await buildDeck(
    'image-only.pptx',
    [{ xml: slideXml(picture(2, 'OnlyImage', '', 'rIdImg1')), rels: [{ id: 'rIdImg1', type: 'image', target: '../media/image1.png' }] }],
    [1]
  );

  console.log(JSON.stringify({ ok: true, imageOnlyBytes: imageOnly.length }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
