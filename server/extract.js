const path = require('node:path');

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

async function extractText(buffer, filename, mime) {
  const ext = path.extname(filename || '').toLowerCase();
  const type = mime || '';
  try {
    if (ext === '.pdf' || type === 'application/pdf') {
      const pdfParse = require('pdf-parse');
      const data = await pdfParse(buffer, { max: 120 });
      return clean(data.text).slice(0, MAX_TEXT);
    }
    if (ext === '.docx' || type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      const mammoth = require('mammoth');
      const result = await mammoth.extractRawText({ buffer });
      return clean(result.value).slice(0, MAX_TEXT);
    }
    if (ext === '.pptx' || type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') {
      const JSZip = require('jszip');
      const zip = await JSZip.loadAsync(buffer);
      const names = Object.keys(zip.files)
        .filter((n) => /^ppt\/(slides|notesSlides)\/.*\.xml$/.test(n) && !n.includes('_rels'))
        .sort((a, b) => {
          const na = Number((a.match(/(\d+)\.xml$/) || [])[1] || 0);
          const nb = Number((b.match(/(\d+)\.xml$/) || [])[1] || 0);
          return na - nb || (a.includes('notesSlides') ? 1 : -1);
        });
      const parts = [];
      for (const n of names) {
        const xml = await zip.files[n].async('string');
        const texts = [];
        xml.replace(/<a:t>([\s\S]*?)<\/a:t>/g, (m, t) => {
          const v = decodeXml(t).trim();
          if (v) texts.push(v);
          return '';
        });
        if (!texts.length) continue;
        if (n.includes('notesSlides')) parts.push(`Speaker notes: ${texts.join(' ')}`);
        else parts.push(`Slide:\n${texts.join('\n')}`);
      }
      return clean(parts.join('\n\n')).slice(0, MAX_TEXT);
    }
    if (ext === '.txt' || ext === '.md' || ext === '.csv' || ext === '.rtf' || type.startsWith('text/')) {
      return clean(buffer.toString('utf8')).slice(0, MAX_TEXT);
    }
  } catch (err) {
    console.error('[extract] failed for', filename, '-', err.message);
    return '';
  }
  return '';
}

module.exports = { extractText, kindFromName, clean };
