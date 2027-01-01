import React from 'react';

function renderInline(text, keyPrefix = '') {
  const parts = String(text)
    .replace(/\\\(([^\n]+?)\\\)/g, '$$$1$$')
    .split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\$[^$\s](?:[^$\n]*[^$\s])?\$|\*[^*\n]+\*|_[^_\n]+_)/g)
    .filter((p) => p !== '');
  return parts.map((p, i) => {
    const key = `${keyPrefix}-${i}`;
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return <strong key={key}>{p.slice(2, -2)}</strong>;
    if (p.startsWith('$') && p.endsWith('$') && p.length > 2) return <span key={key} className="md-math">{p.slice(1, -1)}</span>;
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) return <code key={key}>{p.slice(1, -1)}</code>;
    if (((p.startsWith('*') && p.endsWith('*')) || (p.startsWith('_') && p.endsWith('_'))) && p.length > 2) return <em key={key}>{p.slice(1, -1)}</em>;
    return <React.Fragment key={key}>{p}</React.Fragment>;
  });
}

// A small, safe Markdown renderer for Study Hub answers. No raw HTML is used.
export default function Markdown({ text, className = '' }) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }
    if (/^```/.test(trimmed)) {
      const code = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre key={key++} className="md-code">
          <code>{code.join('\n')}</code>
        </pre>
      );
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={key++} />);
      i += 1;
      continue;
    }
    // Markdown table: header row, separator row, then body rows.
    if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1].trim())) {
      const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim()) {
        rows.push(cells(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={key++} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {head.map((h, hi) => (
                  <th key={hi}>{renderInline(h, `th${key}-${hi}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {head.map((_, ci) => (
                    <td key={ci}>{renderInline(row[ci] || '', `td${key}-${ri}-${ci}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }
    const heading = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const content = renderInline(heading[2], `h${key}`);
      if (level <= 2) blocks.push(<h3 key={key++} className="md-h">{content}</h3>);
      else blocks.push(<h4 key={key++} className="md-h md-h-small">{content}</h4>);
      i += 1;
      continue;
    }
    if (/^>\s?/.test(trimmed)) {
      const quote = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quote.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote key={key++} className="md-quote">
          {renderInline(quote.join(' '), `q${key}`)}
        </blockquote>
      );
      continue;
    }
    if (/^[-*•]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={key++} className="md-list">
          {items.map((it, idx) => (
            <li key={idx}>{renderInline(it, `ul${key}-${idx}`)}</li>
          ))}
        </ul>
      );
      continue;
    }
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={key++} className="md-list md-ol">
          {items.map((it, idx) => (
            <li key={idx}>{renderInline(it, `ol${key}-${idx}`)}</li>
          ))}
        </ol>
      );
      continue;
    }
    // Plain paragraph: gather until a blank line or a new block marker.
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|[-*•]\s|\d+[.)]\s|>\s?|```|(-{3,}|\*{3,}|_{3,})$)/.test(lines[i].trim()) && !lines[i].trim().includes('|')) {
      para.push(lines[i].trim());
      i += 1;
    }
    if (!para.length) {
      para.push(trimmed);
      i += 1;
    }
    blocks.push(
      <p key={key++} className="md-p">
        {renderInline(para.join(' '), `p${key}`)}
      </p>
    );
  }

  return <div className={`markdown ${className}`}>{blocks}</div>;
}
