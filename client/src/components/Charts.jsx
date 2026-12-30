import React from 'react';

const TONES = { good: '#12b76a', mid: '#f59e0b', low: '#f04438', muted: '#cbd5e1' };

export function toneOf(pct) {
  if (pct === null || pct === undefined) return 'muted';
  if (pct >= 75) return 'good';
  if (pct >= 50) return 'mid';
  return 'low';
}

export function ScoreRing({ value, size = 112, stroke = 10, label, sublabel }) {
  const pct = value === null || value === undefined ? 0 : Math.max(0, Math.min(100, value));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const color = TONES[toneOf(value)];
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eef0f6" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct / 100)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dashoffset .6s ease' }}
        />
      </svg>
      <div className="ring-center">
        <strong style={{ color: value === null || value === undefined ? '#98a2b3' : '#101828' }}>
          {value === null || value === undefined ? '—' : `${Math.round(pct)}%`}
        </strong>
        {label ? <span>{label}</span> : null}
      </div>
      {sublabel ? <span className="ring-sub">{sublabel}</span> : null}
    </div>
  );
}

export function LineChart({ points = [] }) {
  if (!points.length) return null;
  const single = points.length === 1;
  const data = single ? [points[0], points[0]] : points;
  const W = 340;
  const H = 190;
  const left = 34;
  const right = 14;
  const top = 16;
  const bottom = 34;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const x = (i) => left + (data.length === 1 ? plotW / 2 : (i * plotW) / (data.length - 1));
  const y = (v) => top + (1 - Math.max(0, Math.min(100, v)) / 100) * plotH;
  const line = data.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(p.pct).toFixed(1)}`).join(' ');
  const area = `${line} L ${x(data.length - 1).toFixed(1)} ${(top + plotH).toFixed(1)} L ${x(0).toFixed(1)} ${(top + plotH).toFixed(1)} Z`;
  const labelEvery = data.length > 7 ? Math.ceil(data.length / 6) : 1;
  const last = data[data.length - 1];
  return (
    <svg className="line-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Score trend chart">
      <defs>
        <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6366f1" stopOpacity="0.28" />
          <stop offset="1" stopColor="#6366f1" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {[0, 50, 100].map((g) => (
        <g key={g}>
          <line x1={left} x2={W - right} y1={y(g)} y2={y(g)} stroke="#e9ecf3" strokeDasharray={g === 0 ? '0' : '4 4'} />
          <text x={left - 8} y={y(g) + 3} textAnchor="end" fontSize="9" fill="#98a2b3">
            {g}
          </text>
        </g>
      ))}
      <path d={area} fill="url(#areaFill)" />
      <path d={line} fill="none" stroke="#6366f1" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      {data.map((p, i) => (
        <g key={i}>
          <circle cx={x(i)} cy={y(p.pct)} r={i === data.length - 1 ? 4.5 : 3.2} fill={i === data.length - 1 ? '#4f46e5' : '#fff'} stroke="#6366f1" strokeWidth="2" />
          {((i % labelEvery === 0 && !(single && i === 0)) || i === data.length - 1) && (
            <text x={x(i)} y={H - 12} textAnchor={single && i === data.length - 1 ? 'end' : 'middle'} fontSize="9" fill="#98a2b3">
              {p.label}
            </text>
          )}
        </g>
      ))}
      <text x={x(data.length - 1)} y={y(last.pct) - 10} textAnchor="end" fontSize="10" fontWeight="700" fill="#4f46e5">
        {last.pct}%
      </text>
    </svg>
  );
}

export function HBars({ items = [] }) {
  return (
    <div className="hbars">
      {items.map((it) => (
        <div className="hbar-row" key={it.key}>
          <div className="hbar-label">
            <span className="dot" style={{ background: it.color || '#6366f1' }} />
            <span title={it.title || it.label}>{it.label}</span>
            <strong>{it.value === null || it.value === undefined ? '—' : `${it.value}%`}</strong>
          </div>
          <div className="hbar-track">
            <div className="hbar-fill" style={{ width: `${Math.max(0, Math.min(100, it.value || 0))}%`, background: it.color || '#6366f1' }} />
          </div>
          {it.sub ? <div className="hbar-sub">{it.sub}</div> : null}
        </div>
      ))}
    </div>
  );
}

export function ActivityBars({ days = [] }) {
  const max = Math.max(1, ...days.map((d) => d.attempts || 0));
  return (
    <div className="activity-bars" role="img" aria-label="Quizzes taken in the last 14 days">
      {days.map((d) => (
        <div className="activity-col" key={d.date} title={`${d.date}: ${d.attempts} quiz${d.attempts === 1 ? '' : 'zes'}${d.avgPct !== null ? `, average ${d.avgPct}%` : ''}`}>
          <div className="activity-bar-track">
            <div className="activity-bar" style={{ height: `${d.attempts ? Math.max(10, (d.attempts / max) * 100) : 0}%` }} />
          </div>
          <span>{d.label.slice(0, 2)}</span>
        </div>
      ))}
    </div>
  );
}
