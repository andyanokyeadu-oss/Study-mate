import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, formatBytes, formatDate, formatDuration, scoreTone } from '../api.js';
import { Icon } from '../components/Icons.jsx';
import { PageLoader, Alert } from '../components/UI.jsx';
import { LineChart, ScoreRing } from '../components/Charts.jsx';
import { useAuth } from '../App.jsx';

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function Dashboard() {
  const { user, ai } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    api('/analytics/summary').then(setData).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error) return <Alert tone="error" icon="alert">{error}</Alert>;
  if (!data) return <PageLoader label="Preparing your dashboard…" />;

  const { stats, counts, trend, recentAttempts, recentMaterials, activeSemester } = data;
  const firstName = (user?.name || 'Student').split(' ')[0];
  const dateText = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const onboarding = [
    { done: counts.courses > 0, title: 'Register a course', text: 'Add your semester and courses', to: '/courses', cta: 'Open courses' },
    { done: counts.materials > 0, title: 'Upload lecture notes', text: 'Slides, PDFs or typed notes', to: '/materials', cta: 'Upload a file' },
    { done: counts.studyQuestions > 0, title: 'Ask the Study Hub', text: 'Get an explanation or summary', to: '/study', cta: 'Open Study Hub' },
    { done: counts.attempts > 0, title: 'Take your first quiz', text: 'Make a quiz from your notes', to: '/quizzes', cta: 'Generate a quiz' }
  ];
  const showOnboarding = counts.attempts === 0;

  return (
    <>
      <div className="page-head">
        <div className="greet">
          <div className="greet-emoji"><Icon name="graduation" size={26} /></div>
          <div>
            <h2>{greeting()}, {firstName}</h2>
            <p>{dateText}{activeSemester ? ` · ${activeSemester.name}` : ''}</p>
          </div>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-outline" onClick={() => navigate('/materials?upload=1')}><Icon name="upload" size={17} /> Upload</button>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/quizzes?new=1')}><Icon name="clipboard" size={17} /> Generate quiz</button>
        </div>
      </div>

      {showOnboarding ? (
        <div className="card" style={{ marginBottom: 18 }}>
          <div className="card-head">
            <div>
              <h2>Get started in four steps</h2>
              <div className="card-sub">Finish these steps to get the most from Study Mate.</div>
            </div>
            <span className="badge badge-brand">{onboarding.filter((s) => s.done).length}/4 done</span>
          </div>
          <div className="onboard">
            {onboarding.map((s, i) => (
              <Link to={s.to} key={s.title} className={`onboard-step${s.done ? ' done' : ''}`}>
                <span className="onboard-num">{s.done ? <Icon name="check" size={15} /> : i + 1}</span>
                <strong>{s.title}</strong>
                <span>{s.text}</span>
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      {!ai?.available ? (
        <div style={{ marginBottom: 18 }}>
          <Alert tone="info" icon="sparkles">
            <strong>Built-in study engine is active.</strong> It reads your uploaded materials and builds summaries and quizzes offline. To turn on full AI explanations, add an AI key on the server (see Profile).
          </Alert>
        </div>
      ) : null}

      <div className="stats-row">
        <div className="stat-card ring-card">
          <ScoreRing value={stats.avgPct} size={78} stroke={8} />
          <div>
            <div className="stat-value">{stats.avgPct === null ? '—' : `${stats.avgPct}%`}</div>
            <div className="stat-label">Average quiz score</div>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-ico"><Icon name="clipboard" size={19} /></div>
          <div>
            <div className="stat-value">{counts.attempts}</div>
            <div className="stat-label">Quizzes completed</div>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-ico"><Icon name="folder" size={19} /></div>
          <div>
            <div className="stat-value">{counts.materials}</div>
            <div className="stat-label">Study materials saved</div>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-ico"><Icon name="clock" size={19} /></div>
          <div>
            <div className="stat-value">{stats.totalTimeSeconds ? formatDuration(stats.totalTimeSeconds) : '0m'}</div>
            <div className="stat-label">Time spent on quizzes</div>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="col">
          <div className="card">
            <div className="card-head">
              <div>
                <h2>Score trend</h2>
                <div className="card-sub">Your quiz scores over time</div>
              </div>
              {trend.length > 1 ? <span className="badge badge-good"><Icon name="chart" size={12} /> {trend.length} quizzes</span> : null}
            </div>
            {trend.length ? (
              <LineChart points={trend} />
            ) : (
              <div className="empty" style={{ padding: '20px 10px' }}>
                <div className="empty-icon"><Icon name="chart" size={24} /></div>
                <h3>No scores yet</h3>
                <p>Finish your first quiz and your score trend will appear here.</p>
                <Link to="/quizzes" className="btn btn-primary btn-sm">Make a quiz</Link>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h2>Recent quizzes</h2>
                <div className="card-sub">Your latest attempts</div>
              </div>
              <Link to="/quizzes" className="btn btn-ghost btn-sm">View all <Icon name="chevronRight" size={15} /></Link>
            </div>
            {recentAttempts.length ? (
              <div>
                {recentAttempts.map((a) => (
                  <div className="attempt-item" key={a.id}>
                    <div className="info">
                      <strong>{a.title}</strong>
                      <span>{formatDate(a.submitted_at, true)} · {formatDuration(a.duration_seconds)}</span>
                    </div>
                    <span className={`score-chip score-${scoreTone(a.pct)}`}>{a.pct}%</span>
                    <Link to={`/quiz/${a.id}/result`} className="icon-btn" aria-label="View result" title="View result"><Icon name="eye" size={18} /></Link>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted small" style={{ padding: '6px 0' }}>Your completed quizzes will show here with scores and quick links to review them.</p>
            )}
          </div>
        </div>

        <div className="col">
          <div className="card">
            <div className="card-head">
              <div>
                <h2>Current semester</h2>
                <div className="card-sub">{activeSemester ? activeSemester.name : 'No active semester yet'}</div>
              </div>
              <Link to="/courses" className="btn btn-ghost btn-sm">Manage <Icon name="chevronRight" size={15} /></Link>
            </div>
            {activeSemester && activeSemester.courses?.length ? (
              activeSemester.courses.slice(0, 5).map((c) => (
                <div className="course-mini" key={c.id}>
                  <span className="dot" style={{ background: c.color }} />
                  <strong>{c.code}</strong>
                  <span>{c.title}</span>
                  <span className="badge badge-outline">{c.material_count} files</span>
                </div>
              ))
            ) : (
              <div className="empty" style={{ padding: '10px 6px' }}>
                <p>No courses in this semester yet. Add your courses to link files and quizzes to them.</p>
                <Link to="/courses" className="btn btn-soft btn-sm"><Icon name="plus" size={15} /> Add a course</Link>
              </div>
            )}
          </div>

          <div className="card">
            <h2 style={{ fontSize: '1.02rem', marginBottom: 12 }}>Quick actions</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button type="button" className="quick-tile" onClick={() => navigate('/study')}>
                <div className="stat-ico"><Icon name="sparkles" size={18} /></div>
                <div><strong>Ask the Study Hub</strong><span>Explain, summarise or make practice questions</span></div>
                <Icon name="chevronRight" size={17} className="chev" />
              </button>
              <button type="button" className="quick-tile" onClick={() => navigate('/materials?upload=1')}>
                <div className="stat-ico"><Icon name="upload" size={18} /></div>
                <div><strong>Upload lecture material</strong><span>PDF, slides, Word or text notes</span></div>
                <Icon name="chevronRight" size={17} className="chev" />
              </button>
              <button type="button" className="quick-tile" onClick={() => navigate('/quizzes?new=1')}>
                <div className="stat-ico"><Icon name="clipboard" size={18} /></div>
                <div><strong>Generate a quiz</strong><span>MCQ, fill-in, numerical and theory</span></div>
                <Icon name="chevronRight" size={17} className="chev" />
              </button>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h2>Recent materials</h2>
                <div className="card-sub">Your newest uploads</div>
              </div>
              <Link to="/materials" className="btn btn-ghost btn-sm">All files <Icon name="chevronRight" size={15} /></Link>
            </div>
            {recentMaterials.length ? (
              recentMaterials.map((m) => (
                <div className="course-mini" key={m.id}>
                  <span className="dot" style={{ background: m.course_color || '#cbd5e1' }} />
                  <span style={{ flex: 1 }}>{m.title}</span>
                  <span className="muted small">{formatBytes(m.size)}</span>
                </div>
              ))
            ) : (
              <p className="muted small">Nothing uploaded yet. Your lecture files will appear here.</p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
