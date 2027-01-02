// PowerPoint slide reader. Reads every slide in presentation order, keeps the
// educational structure (title, bullets, definitions, questions, examples,
// tables, charts, diagrams, speaker notes) and builds slide-aware study text.

const path = require('node:path');
const JSZip = require('jszip');

function decodeXml(s) {
  return String(s || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function attr(tag, name) {
  const m = String(tag || '').match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`));
  return m ? decodeXml(m[1]) : '';
}

function normTarget(baseDir, target) {
  const joined = path.posix.normalize(path.posix.join(baseDir, target.replace(/^\/+/, '')));
  return joined.replace(/^\.\//, '');
}

function parseRels(xml) {
  const map = new Map();
  String(xml || '').replace(/<Relationship\b[^>]*\/?>/g, (tag) => {
    const id = attr(tag, 'Id');
    const target = attr(tag, 'Target');
    const type = attr(tag, 'Type');
    if (id) map.set(id, { target, type });
    return '';
  });
  return map;
}

const SHAPE_TAGS = new Set(['p:sp', 'p:grpSp', 'p:graphicFrame', 'p:pic', 'p:cxnSp']);
const SKIP_PLACEHOLDERS = new Set(['sldNum', 'dt', 'ftr', 'hdr']);

// Read paragraphs in document order. Tracks the shape that owns each paragraph
// so title placeholders, body boxes, grouped shapes, text boxes and tables are
// all kept, and slide numbers or footers are skipped.
function tableToParagraphs(src) {
  // Turn each table into one readable line per row so cell text keeps its order
  // and does not become many tiny fragments.
  return src.replace(/<a:tbl\b[^>]*>[\s\S]*?<\/a:tbl>/g, (tbl) => {
    const rows = [];
    (tbl.match(/<a:tr\b[^>]*>[\s\S]*?<\/a:tr>/g) || []).forEach((tr) => {
      const cells = [];
      (tr.match(/<a:tc\b[^>]*>[\s\S]*?<\/a:tc>/g) || []).forEach((tc) => {
        const parts = [];
        tc.replace(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g, (m, t) => {
          const v = decodeXml(t).replace(/\s+/g, ' ').trim();
          if (v) parts.push(v);
          return '';
        });
        const cell = parts.join(' ').trim();
        if (cell) cells.push(cell);
      });
      if (cells.length) rows.push(cells.join(' | '));
    });
    if (!rows.length) return '';
    const line = `Table: ${rows.join(' ; ')}`;
    return `<a:p><a:r><a:t>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</a:t></a:r></a:p>`;
  });
}

function scanParagraphs(xml) {
  let src = String(xml || '');
  src = src.replace(/<!--[\s\S]*?-->/g, '');
  // AlternateContent stores the same content twice (Choice and Fallback).
  src = src.replace(/<mc:Fallback\b[^>]*>[\s\S]*?<\/mc:Fallback>/g, '');
  src = tableToParagraphs(src);
  const paragraphs = [];
  const altTexts = [];
  const stack = [];
  const token = /<a:p\b[^>]*>[\s\S]*?<\/a:p>|<(\/?)([A-Za-z0-9]+:[A-Za-z0-9]+)\b([^>]*?)(\/?)>/g;
  let m;
  while ((m = token.exec(src))) {
    const chunk = m[0];
    if (chunk.startsWith('<a:p')) {
      // Some tools put several bullet items in one <a:p> with a new <a:pPr>
      // before each run, or use <a:br/>. Split the paragraph where needed so
      // every bullet, question and definition stays on its own line.
      let owner = null;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (SHAPE_TAGS.has(stack[i].name)) {
          owner = stack[i];
          break;
        }
      }
      const ph = owner && owner.ph ? owner.ph : '';
      if (SKIP_PLACEHOLDERS.has(ph)) continue;
      const pieces = [];
      let current = '';
      let lvl = 0;
      let bullet = false;
      const flush = () => {
        const t = current.replace(/[ \t\u00a0]+/g, ' ').replace(/\s+/g, ' ').trim();
        if (t) pieces.push({ text: t, level: lvl, bullet });
        current = '';
      };
      const pieceRe = /<a:pPr\b[^>]*\/?>|<a:br\b[^>]*\/?>|<a:fld\b[^>]*>[\s\S]*?<\/a:fld>|<a:r\b[^>]*>[\s\S]*?<\/a:r>|<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
      let piece;
      while ((piece = pieceRe.exec(chunk))) {
        const p = piece[0];
        if (p.startsWith('<a:pPr')) {
          if (current.trim()) flush();
          lvl = Number((p.match(/\blvl="(\d+)"/) || [])[1] || 0);
          if (/\/>\s*$/.test(p)) {
            // Attributes may sit on the pPr tag itself; inspect the next tag too.
          }
          continue;
        }
        if (p.startsWith('<a:br')) {
          flush();
          continue;
        }
        if (p.startsWith('<a:r') || p.startsWith('<a:fld')) {
          p.replace(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g, (m, t) => {
            current += decodeXml(t);
            return '';
          });
          continue;
        }
        if (p.startsWith('<a:t')) current += decodeXml(piece[1] || '');
      }
      flush();
      for (const item of pieces) {
        const segBullet = item.bullet || bullet || /<a:buChar\b|<a:buAutoNum\b/.test(chunk);
        paragraphs.push({ text: item.text, ph, level: item.level, bullet: segBullet });
      }
      continue;
    }
    const closing = m[1] === '/';
    const name = m[2];
    const selfClose = m[4] === '/';
    if (name === 'p:ph' && !closing) {
      const type = attr(m[3], 'type');
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === 'p:sp') {
          stack[i].ph = type || 'body';
          break;
        }
      }
      continue;
    }
    if (name === 'p:cNvPr' && !closing) {
      const alt = String(attr(m[3], 'descr') || attr(m[3], 'title') || '').trim();
      const isFile = /^[\w./\\ -]+\.(png|jpe?g|gif|bmp|tiff?|webp|emf|wmf|svg)$/i.test(alt);
      if (alt && /[A-Za-z]{2,}/.test(alt) && !isFile) altTexts.push(alt);
      continue;
    }
    if (!SHAPE_TAGS.has(name)) continue;
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === name) {
          stack.splice(i, 1);
          break;
        }
      }
    } else if (!selfClose) {
      stack.push({ name, ph: '' });
    } else if (name === 'p:pic') {
      // Empty picture shape, nothing to read.
    }
  }
  return { paragraphs, altTexts };
}

function textsFromPart(xml) {
  const out = [];
  String(xml || '').replace(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g, (m, t) => {
    const v = decodeXml(t).replace(/\s+/g, ' ').trim();
    if (v) out.push(v);
    return '';
  });
  return out;
}

function slideNumberFromPath(p) {
  return Number((String(p).match(/(\d+)\.xml$/) || [])[1] || 0);
}

async function readZipText(zip, name) {
  const f = zip.file(name);
  if (!f) return '';
  try {
    return await f.async('string');
  } catch {
    return '';
  }
}

async function extractPptxStructure(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const names = Object.keys(zip.files);
  const presXml = await readZipText(zip, 'ppt/presentation.xml');
  const presRels = parseRels(await readZipText(zip, 'ppt/_rels/presentation.xml.rels'));

  // Slide order comes from presentation.xml. File names do not always match it.
  const slidePaths = [];
  (presXml.match(/<p:sldId\b[^>]*\/?>/g) || []).forEach((tag) => {
    const rid = attr(tag, 'r:id');
    const rel = presRels.get(rid);
    if (!rel || !rel.target) return;
    const target = normTarget('ppt', rel.target);
    if (zip.file(target)) slidePaths.push(target);
  });
  if (!slidePaths.length) {
    names
      .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => slideNumberFromPath(a) - slideNumberFromPath(b))
      .forEach((n) => slidePaths.push(n));
  }

  const slides = [];
  for (let i = 0; i < slidePaths.length; i++) {
    const slidePath = slidePaths[i];
    const xml = await readZipText(zip, slidePath);
    if (!xml) continue;
    const base = path.posix.basename(slidePath);
    const relPath = `ppt/slides/_rels/${base}.rels`;
    const rels = parseRels(await readZipText(zip, relPath));
    const relList = [...rels.values()];
    const { paragraphs, altTexts } = scanParagraphs(xml);

    const notes = [];
    const chartTexts = [];
    const diagramTexts = [];
    const media = [];
    for (const rel of relList) {
      const target = rel.target || '';
      const resolved = normTarget('ppt/slides', target);
      if (/notesSlide\d+\.xml$/.test(resolved)) {
        const notesXml = await readZipText(zip, resolved);
        const parsed = scanParagraphs(notesXml);
        parsed.paragraphs.forEach((p) => notes.push(p.text));
      } else if (/\/charts\/chart[^/]*\.xml$/.test(resolved) || /\/charts\/.*\.xml$/.test(resolved)) {
        const chartXml = await readZipText(zip, resolved);
        textsFromPart(chartXml).forEach((t) => chartTexts.push(t));
      } else if (/\/diagrams\/(data|layout|quickStyle|colors)[^/]*\.xml$/.test(resolved)) {
        if (/\/diagrams\/data/.test(resolved)) {
          const diagramXml = await readZipText(zip, resolved);
          textsFromPart(diagramXml).forEach((t) => diagramTexts.push(t));
        }
      } else if (/\/media\//.test(resolved) && /\.(png|jpe?g|gif|bmp|tiff?|webp)$/i.test(resolved)) {
        const f = zip.file(resolved);
        if (f) {
          const data = await f.async('nodebuffer');
          if (data && data.length) media.push({ path: resolved, ext: path.posix.extname(resolved).toLowerCase(), buffer: data });
        }
      }
    }

    const hasPicture =
      /<p:pic\b|<a:blip\b|<c:chart\b|<p:oleObj\b/.test(xml) ||
      media.length > 0 ||
      chartTexts.length > 0 ||
      diagramTexts.length > 0;
    const hasVisual = hasPicture || /<p:graphicFrame\b|<a:tbl\b/.test(xml);

    slides.push({
      number: i + 1,
      path: slidePath,
      paragraphs,
      notes,
      altTexts,
      chartTexts,
      diagramTexts,
      media,
      hasVisual,
      hasPicture,
      hidden: /\bshow\s*=\s*"0"/.test((xml.match(/<p:sld\b[^>]*>/) || [''])[0])
    });
  }
  return { slides };
}

const QUESTION_START = /^(define|definition|explain|describe|discuss|calculate|determine|find|state|list|name|identify|compare|contrast|what|why|how|which|when|where|who|show that|prove|derive|evaluate|outline|give|write)\b/i;
const EXAMPLE_START = /^(example|for example|e\.g\.|worked example|illustration|case study)\b/i;
const DEF_PATTERN = /^([^.!?]{2,70}?)\s+(?:is|are)\s+(?:a|an|the)\s+/i;
const DEF_VERB = /^[^.!?]{2,70}?\s+(?:refers to|means|is defined as|is called|is known as|stands for)\b/i;

function classifyParagraph(text) {
  const t = String(text || '').trim();
  if (!t) return 'body';
  if (/\?$/.test(t) || (QUESTION_START.test(t) && t.split(/\s+/).length <= 30)) return 'question';
  if (EXAMPLE_START.test(t)) return 'example';
  if (DEF_PATTERN.test(t) || DEF_VERB.test(t)) return 'definition';
  return 'body';
}

function endSentence(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  if (/[.!?:;]$/.test(t)) return t;
  return t + '.';
}

// Words from typed slide content, used to skip OCR lines that only repeat what
// normal extraction already found.
function wordSet(text) {
  return new Set((String(text || '').toLowerCase().match(/[a-z]{3,}/g) || []));
}

function ocrWords(line) {
  return (String(line || '').toLowerCase().match(/[a-z]{3,}/g) || []);
}

function dedupeOcrLines(lines, typedText, existing) {
  const typedWords = wordSet(typedText);
  const typedNorm = String(typedText || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const seen = existing || new Set();
  const kept = [];
  for (const raw of lines || []) {
    const line = String(raw || '').replace(/\s+/g, ' ').trim();
    if (line.length < 3) continue;
    const words = ocrWords(line);
    if (!words.length) continue;
    const lineNorm = line.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!lineNorm || typedNorm.includes(lineNorm)) continue;
    const known = words.filter((w) => typedWords.has(w)).length;
    if (known / words.length >= 0.6) continue;
    if (seen.has(lineNorm)) continue;
    // Skip lines that are only one short fragment already covered.
    seen.add(lineNorm);
    kept.push(line);
  }
  return kept;
}

function joinOcrLines(lines) {
  const parts = [];
  for (const l of lines) {
    const t = String(l || '').trim();
    if (!t) continue;
    if (parts.length && !/[.!?:;]$/.test(parts[parts.length - 1])) parts[parts.length - 1] += '.';
    parts.push(t);
  }
  return parts.join(' ').replace(/\.\./g, '.').slice(0, 4000);
}

function slideTypedText(slide) {
  const chunks = [];
  slide.paragraphs.forEach((p) => chunks.push(p.text));
  slide.notes.forEach((n) => chunks.push(n));
  slide.altTexts.forEach((n) => chunks.push(n));
  slide.chartTexts.forEach((n) => chunks.push(n));
  slide.diagramTexts.forEach((n) => chunks.push(n));
  return chunks.join('\n');
}

function composeSlide(slide, ocr = null) {
  const paragraphs = slide.paragraphs || [];
  let title = '';
  for (const p of paragraphs) {
    if (p.ph === 'title' || p.ph === 'ctrTitle') {
      title = p.text;
      break;
    }
  }
  if (!title && paragraphs.length) {
    const first = paragraphs[0].text;
    if (first.length <= 100 && !/[.!?]$/.test(first)) title = first;
  }
  const usedTitle = title ? paragraphs.findIndex((p) => p.text === title && (p.ph === 'title' || p.ph === 'ctrTitle' || p === paragraphs[0])) : -1;
  const lines = [];
  lines.push(title ? `Slide ${slide.number}: ${title}` : `Slide ${slide.number}`);
  const typed = slideTypedText(slide);
  const seenBody = new Set();

  paragraphs.forEach((p, idx) => {
    if (idx === usedTitle) return;
    const text = p.text.trim();
    if (!text) return;
    const key = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (key && seenBody.has(key)) return;
    if (key) seenBody.add(key);
    const kind = classifyParagraph(text);
    if (kind === 'question') lines.push(`Question: ${endSentence(text.replace(/^Question\s*:\s*/i, ''))}`);
    else if (kind === 'definition') lines.push(`Definition: ${endSentence(text.replace(/^Definition\s*:\s*/i, ''))}`);
    else if (kind === 'example') lines.push(`${/^Example\s*:/i.test(text) ? '' : 'Example: '}${endSentence(text)}`);
    else if (p.bullet) lines.push(`- ${text}`);
    else lines.push(endSentence(text));
  });

  if (slide.altTexts && slide.altTexts.length) {
    const alts = [...new Set(slide.altTexts.map((a) => a.trim()).filter(Boolean))];
    if (alts.length) lines.push(`Image description: ${endSentence(alts.join('; '))}`);
  }
  if (slide.diagramTexts && slide.diagramTexts.length) {
    const labels = [...new Set(slide.diagramTexts.map((a) => a.trim()).filter(Boolean))];
    if (labels.length) lines.push(`Diagram labels: ${endSentence(labels.join('; '))}`);
  }
  if (slide.chartTexts && slide.chartTexts.length) {
    const labels = [...new Set(slide.chartTexts.map((a) => a.trim()).filter(Boolean))];
    if (labels.length) lines.push(`Chart labels: ${endSentence(labels.join('; '))}`);
  }
  if (ocr && ocr.lines && ocr.lines.length) {
    const kept = dedupeOcrLines(ocr.lines, typed, new Set());
    const joined = joinOcrLines(kept);
    if (joined) {
      const label = ocr.source === 'media' ? 'Text from slide images (OCR)' : 'Text on slide (OCR)';
      lines.push(`${label}: ${endSentence(joined)}`);
    }
  }
  if (slide.notes && slide.notes.length) {
    const notes = slide.notes.map((n) => n.trim()).filter(Boolean);
    if (notes.length) lines.push(`Speaker notes: ${endSentence(notes.join(' '))}`);
  }
  return lines.join('\n');
}

function composeDeck(slides, ocrBySlide) {
  const parts = [];
  for (const slide of slides) {
    const ocr = ocrBySlide ? ocrBySlide.get(slide.number) : null;
    parts.push(composeSlide(slide, ocr));
  }
  return parts.join('\n\n');
}

function makePdfSlides(pageTexts, pageImages) {
  return pageTexts.map((raw, i) => {
    let lines = String(raw || '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((l) => l.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .map((l) => l.replace(/([.!?])([A-Z])/g, '$1 $2'));
    // Join wrapped lines of the same sentence, then split the result into
    // separate sentences so each bullet, definition and question is classified.
    const merged = [];
    for (const line of lines) {
      if (merged.length && !/[.!?;:]$/.test(merged[merged.length - 1]) && /^[a-z0-9(]/.test(line)) {
        merged[merged.length - 1] += ' ' + line;
      } else {
        merged.push(line);
      }
    }
    const paragraphs = [];
    for (const block of merged) {
      const parts = block.split(/(?<=[.!?])\s+(?=[A-Z0-9])/);
      for (const part of parts) {
        const text = part.trim();
        if (!text) continue;
        const isTitle = paragraphs.length === 0 && text.length <= 100 && !/[.!?]$/.test(text);
        paragraphs.push({ text, ph: isTitle ? 'title' : '', level: 0, bullet: false });
      }
    }
    return {
      number: i + 1,
      paragraphs,
      notes: [],
      altTexts: [],
      chartTexts: [],
      diagramTexts: [],
      media: [],
      pageImage: pageImages ? pageImages[i] || '' : '',
      hasVisual: false
    };
  });
}

// Plain text fallback for old binary .ppt files when LibreOffice is not present.
function extractLegacyPptTextFallback(buffer) {
  const runs = [];
  const pushRun = (s) => {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    if (t.length < 6) return;
    if (!/[A-Za-z]{3,}/.test(t)) return;
    const letters = (t.match(/[A-Za-z]/g) || []).length;
    if (letters / t.length < 0.45) return;
    const words = t.split(' ').filter((w) => /^[A-Za-z][A-Za-z'-]{1,}$/.test(w));
    if (words.length < 2) return;
    // Drop strings that look like file paths, XML or OLE names.
    if (/\.(dll|exe|bin|xml|rels)$/i.test(t) || /^[\w/\\:.+-]{20,}$/.test(t)) return;
    runs.push(t);
  };
  // PowerPoint stores text as UTF-16LE in TextCharsAtom records.
  const utf16 = buffer.toString('utf16le');
  (utf16.match(/[\x20-\x7E\u00A0-\u024F\u2010-\u2027]{5,}/g) || []).forEach(pushRun);
  // TextBytesAtom records store one byte per character.
  (buffer.toString('latin1').match(/[A-Za-z][A-Za-z0-9 ,.;:'"()\-/%?]{5,}/g) || []).forEach(pushRun);
  const seen = new Set();
  const out = [];
  for (const r of runs) {
    const key = r.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
    if (out.join('\n').length > 120000) break;
  }
  return out.join('\n');
}

module.exports = {
  extractPptxStructure,
  composeSlide,
  composeDeck,
  classifyParagraph,
  dedupeOcrLines,
  joinOcrLines,
  makePdfSlides,
  extractLegacyPptTextFallback,
  slideTypedText,
  textsFromPart,
  decodeXml,
  attr,
  parseRels,
  normTarget
};
