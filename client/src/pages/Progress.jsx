import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, formatDate, formatDuration, scoreTone } from '../api.js';
import { Icon } from '../components/Icons.jsx';
import { Alert, EmptyState, PageLoader } from '../components/UI.jsx';
import { ActivityBars, HBars, LineChart, ScoreRing } from '../components/Charts.jsx';

export default function Progress() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/analytics/summary').then(setData).catch((e) => setError(e.message));
  }, []);

  const insight = useMemo(() => {
    if (!data) return null;
    const practised = data.byType.filter((t) => t.attempted > 0 && t.pct !== null).sort((a, b) => a.pct - b.pct);
    if (!practised.length) return null;
    const weakest = practised[0];
    const strongest = practised[practised.length - 1];
    if (practised.length === 1) {
      return { icon: 'target', title: `You have practised ${weakest.label.toLowerCase()} questions so far`, text: 'Generate a quiz with more question types to see where you are strongest and where to focus.' };
    }
    if (weakest.pct === strongest.pct) {
      return { icon: 'target', title: 'Your question types are balanced', text: `You score around ${weakest.pct}% on each type you have practised. Keep mixing question types in your quizzes.` };
    }
    return {
      icon: 'target',
      title: `Strongest: ${strongest.label} (${strongest.pct}%)`,
      text: `Focus next on ${weakest.label.toLowerCase()} questions (${weakest.pct}%). Open the Study Hub for that topic, then make a quiz with more ${weakest.label.toLowerCase()} questions.`
    };
  }, [data]);

  if (error) return <Alert tone="error" icon="alert">{error}</Alert>;
  if (!data) return <PageLoader label="Loading your progress…" />;

  const { stats, counts, perCourse, byType, trend, daily, recentAttempts } = data;

  if (!counts.attempts) {
    return (
      <>
        <div className="page-head">
          <div>
            <h2>Progress</h2>
            <p>Your scores, strengths and study activity will appear here after your first quiz.</p>
          </div>
        </div>
        <div className="card">
          <EmptyState
            icon="chart"
            title="No results yet"
            text="Take a quiz from your uploaded material. Study Mate marks it automatically and starts your progress charts."
            action={<Link to="/quizzes" className="btn btn-primary"><Icon name="clipboard" size={17} /> Go to quizzes</Link>}
          />
        </div>
      </>
    );
  }

  const typeBars = byType.map((t) => ({
    key: t.type,
    label: t.label,
    value: t.attempted ? t.pct : null,
    color: t.pct === null ? '#cbd5e1' : t.pct >= 75 ? '#12b76a' : t.pct >= 50 ? '#f79009' : '#f04438',
    sub: t.attempted ? `${t.attempted} question${t.attempted === 1 ? '' : 's'} attempted` : 'Not practised yet'
  }));

  const courseBars = perCourse.map((c) => ({
    key: String(c.id || 'general'),
    label: `${c.code}${c.title ? ` — ${c.title}` : ''}`,
    value: c.avgPct,
    color: c.color,
    sub: `${c.attempts} quiz${c.attempts === 1 ? '' : 'zes'} · best ${c.best}%`
  }));

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Progress</h2>
          <p>See how your scores change over time and which question types need more practice.</p>
        </div>
        <div className="page-actions">
          <Link to="/quizzes" className="btn btn-primary"><Icon name="clipboard" size={17} /> Take another quiz</Link>
        </div>
      </div>

      <div className="stats-row">
        <div className="stat-card ring-card">
          <ScoreRing value={stats.avgPct} size={78} stroke={8} />
          <div>
            <div className="stat-value">{stats.avgPct}%</div>
            <div className="stat-label">Average score</div>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-ico"><Icon name="target" size={19} /></div>
          <div>
            <div className="stat-value">{stats.bestPct}%</div>
            <div className="stat-label">Best score</div>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-ico"><Icon name="clipboard" size={19} /></div>
          <div>
            <div className="stat-value">{stats.totalQuestions}</div>
            <div className="stat-label">Questions attempted</div>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-ico"><Icon name="clock" size={19} /></div>
          <div>
            <div className="stat-value">{formatDuration(stats.totalTimeSeconds)}</div>
            <div className="stat-label">Time spent on quizzes</div>
          </div>
        </div>
      </div>

      {insight ? (
        <div style={{ marginBottom: 18 }}>
          <div className="insight">
            <Icon name={insight.icon} size={20} />
            <div>
              <strong>{insight.title}</strong>
              <p>{insight.text}</p>
            </div>
          </div>
        </div>
      ) : null}

      <div className="prog-grid">
        <div className="col">
          <div className="card">
            <div className="card-head">
              <div>
                <h2>Score trend</h2>
                <div className="card-sub">Percentage score for your last {trend.length} quiz attempt{trend.length === 1 ? '' : 's'}</div>
              </div>
              <span className="badge badge-brand"><Icon name="chart" size={12} /> {stats.totalQuizzes} completed</span>
            </div>
            <LineChart points={trend} />
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h2>Recent attempts</h2>
                <div className="card-sub">Tap a result to review the answers and explanations</div>
              </div>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Quiz</th><th>Date</th><th>Score</th><th>Time</th><th /></tr>
                </thead>
                <tbody>
                  {recentAttempts.map((a) => (
                    <tr key={a.id}>
                      <td style={{ maxWidth: 240, fontWeight: 600 }}>{a.title}</td>
                      <td className="muted">{formatDate(a.submitted_at)}</td>
                      <td><span className={`score-chip score-${scoreTone(a.pct)}`}>{a.pct}%</span></td>
                      <td className="muted">{formatDuration(a.duration_seconds)}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate(`/quiz/${a.id}/result`)}>Review</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h2>Performance by course</h2>
                <div className="card-sub">Average score per course, with your best result</div>
              </div>
            </div>
            {courseBars.length ? <HBars items={courseBars} /> : <p className="muted small">Attach courses to your materials to see course averages here.</p>}
          </div>
        </div>

        <div className="col">
          <div className="card">
            <div className="card-head">
              <div>
                <h2>Performance by question type</h2>
                <div className="card-sub">Marks earned as a share of marks available</div>
              </div>
            </div>
            <HBars items={typeBars} />
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h2>Activity: last 14 days</h2>
                <div className="card-sub">Quizzes you submitted each day</div>
              </div>
            </div>
            <ActivityBars days={daily} />
          </div>

          <div className="card">
            <div className="insight" style={{ background: 'linear-gradient(135deg,#ecfdf3,#f0fdf9)' }}>
              <Icon name="sparkles" size={20} />
              <div>
                <strong>How to raise your score</strong>
                <p>Review every wrong answer, read the explanation, then ask the Study Hub to explain that topic from the same material. Retake the quiz after a day to check that it stuck.</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
