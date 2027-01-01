import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, cls, difficultyLabel, DIFFICULTY_META, formatDate, formatDuration, scoreTone, timerLabel, TYPE_META } from '../api.js';
import { Icon } from '../components/Icons.jsx';
import { Alert, EmptyState, Field, Modal, PageLoader, Spinner, Stepper } from '../components/UI.jsx';
import { useToast } from '../App.jsx';

const SECOND_CHIPS = [15, 30, 45, 60, 90, 120];
const MINUTE_CHIPS = [5, 10, 15, 20, 30, 45];
const TYPES = ['mcq', 'truefalse', 'fill', 'numerical', 'theory', 'case'];
const TYPE_HINTS = {
  mcq: 'Choose the one correct option',
  truefalse: 'Decide if a statement is true or false',
  fill: 'Type the missing word, term or value',
  numerical: 'Work out a number and show your method',
  theory: 'Written answer, marked against a marking scheme',
  case: 'Analyse a realistic scenario and justify your answer'
};
const PRACTICAL_HINTS = {
  mcq: 'Real situation: pick the best action or option',
  truefalse: 'Judge a real statement about a procedure or safety rule',
  fill: 'Complete the missing step or term in a task',
  numerical: 'Work out a value from a real situation',
  theory: 'Case question: what would you do, and why',
  case: 'Full case study: analyse, apply and recommend'
};
const MODE_DEFAULTS = {
  standard: { mcq: 4, truefalse: 2, fill: 2, numerical: 1, theory: 1, case: 0 },
  practical: { mcq: 2, truefalse: 1, fill: 0, numerical: 2, theory: 1, case: 1 }
};

function TimerPicker({ value, onChange, compact = false }) {
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <div className="timer-box">
      <div className="seg" role="group" aria-label="Timer mode">
        <button type="button" className={value.timer_mode === 'none' ? 'active' : ''} onClick={() => set({ timer_mode: 'none' })}>No timer</button>
        <button type="button" className={value.timer_mode === 'per_question' ? 'active' : ''} onClick={() => set({ timer_mode: 'per_question' })}>Per question</button>
        <button type="button" className={value.timer_mode === 'total' ? 'active' : ''} onClick={() => set({ timer_mode: 'total' })}>Whole quiz</button>
      </div>
      {value.timer_mode === 'none' ? <p className="small muted">No time limit. Answer at your own pace.</p> : null}
      {value.timer_mode === 'per_question' ? (
        <>
          <div className="form-row">
            <div>
              <div className="small strong" style={{ color: 'var(--ink-2)' }}>Seconds for each question</div>
              <div className="small muted">10 to 900 seconds</div>
            </div>
            <input className="input" style={{ width: 96 }} type="number" min="10" max="900" value={value.per_question_seconds} onChange={(e) => set({ per_question_seconds: Number(e.target.value) })} aria-label="Seconds per question" />
          </div>
          <div className="chips">
            {SECOND_CHIPS.map((s) => (
              <button type="button" key={s} className={cls('chip', Number(value.per_question_seconds) === s && 'active')} onClick={() => set({ per_question_seconds: s })}>{s < 60 ? `${s}s` : `${s / 60} min`}</button>
            ))}
          </div>
          <div className="alert alert-info" style={{ padding: '9px 11px' }}>
            <Icon name="info" size={16} />
            <div>Each question has its own countdown. When the time ends, Study Mate moves to the next question automatically and <strong>locks that question for good</strong>. You cannot return to it.</div>
          </div>
        </>
      ) : null}
      {value.timer_mode === 'total' ? (
        <>
          <div className="form-row">
            <div>
              <div className="small strong" style={{ color: 'var(--ink-2)' }}>Total minutes for the whole quiz</div>
              <div className="small muted">1 to 180 minutes</div>
            </div>
            <input className="input" style={{ width: 96 }} type="number" min="1" max="180" step="0.5" value={value.total_minutes} onChange={(e) => set({ total_minutes: Number(e.target.value) })} aria-label="Total minutes" />
          </div>
          <div className="chips">
            {MINUTE_CHIPS.map((m) => (
              <button type="button" key={m} className={cls('chip', Number(value.total_minutes) === m && 'active')} onClick={() => set({ total_minutes: m })}>{m} min</button>
            ))}
          </div>
          <div className="alert alert-info" style={{ padding: '9px 11px' }}>
            <Icon name="info" size={16} />
            <div>One countdown runs for the whole quiz. When it reaches zero, your answers are submitted automatically.</div>
          </div>
        </>
      ) : null}
      {compact ? null : null}
    </div>
  );
}

function scoreBadge(pct) {
  if (pct === null || pct === undefined) return <span className="score-chip score-none">—</span>;
  return <span className={`score-chip score-${scoreTone(pct)}`}>{Math.round(pct)}%</span>;
}

export function QuizzesPage() {
  const { push } = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [quizzes, setQuizzes] = useState(null);
  const [error, setError] = useState('');
  const [builder, setBuilder] = useState(null);
  const [materials, setMaterials] = useState([]);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  const load = useCallback(() => {
    api('/quizzes').then((d) => { setQuizzes(d.quizzes); setError(''); }).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openBuilder = useCallback(async (materialId) => {
    setFormError('');
    setBuilder({
      materialId: materialId ? String(materialId) : '',
      title: '',
      mode: 'standard',
      difficulty: 'intermediate',
      counts: { ...MODE_DEFAULTS.standard },
      timer: { timer_mode: 'none', per_question_seconds: 60, total_minutes: 15 }
    });
    try {
      const d = await api('/materials');
      setMaterials(d.materials.filter((m) => m.has_text));
    } catch (e) {
      push(e.message, 'error');
    }
  }, [push]);

  useEffect(() => {
    if (params.get('new') === '1') {
      openBuilder(params.get('material'));
      const next = new URLSearchParams(params);
      next.delete('new');
      next.delete('material');
      setParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totalQuestions = builder ? TYPES.reduce((n, t) => n + (Number(builder.counts[t]) || 0), 0) : 0;

  const generate = async () => {
    setFormError('');
    if (!builder.materialId) return setFormError('Choose the material you want to be tested on.');
    if (totalQuestions < 1) return setFormError('Add at least one question.');
    const t = builder.timer;
    if (t.timer_mode === 'per_question' && (!Number.isFinite(Number(t.per_question_seconds)) || t.per_question_seconds < 10 || t.per_question_seconds > 900)) {
      return setFormError('Time per question must be between 10 seconds and 15 minutes.');
    }
    if (t.timer_mode === 'total' && (!Number.isFinite(Number(t.total_minutes)) || t.total_minutes < 1 || t.total_minutes > 180)) {
      return setFormError('Total quiz time must be between 1 and 180 minutes.');
    }
    setBusy(true);
    try {
      const res = await api('/quizzes/generate', {
        method: 'POST',
        body: {
          materialId: Number(builder.materialId),
          title: builder.title.trim(),
          mode: builder.mode,
          difficulty: builder.difficulty,
          counts: builder.counts,
          timer_mode: t.timer_mode,
          per_question_seconds: t.timer_mode === 'per_question' ? Number(t.per_question_seconds) : undefined,
          total_seconds: t.timer_mode === 'total' ? Math.round(Number(t.total_minutes) * 60) : undefined
        }
      });
      setBuilder(null);
      if (res.warning) push(res.warning, 'info');
      else push('Your quiz is ready. Review it, then start when you are set.', 'success');
      navigate(`/quizzes/${res.quiz.id}`);
    } catch (e) {
      setFormError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (quiz) => {
    if (!window.confirm(`Delete "${quiz.title}" with its questions and attempts?`)) return;
    try {
      await api(`/quizzes/${quiz.id}`, { method: 'DELETE' });
      push('Quiz deleted.', 'success');
      load();
    } catch (e) {
      push(e.message, 'error');
    }
  };

  if (error) return <Alert tone="error" icon="alert">{error}</Alert>;

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Quizzes</h2>
          <p>Generate practice tests from your materials, set your timer rules, and let Study Mate mark them.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => openBuilder('')}><Icon name="sparkles" size={17} /> Generate quiz</button>
        </div>
      </div>

      {!quizzes ? (
        <PageLoader label="Loading your quizzes…" />
      ) : !quizzes.length ? (
        <div className="card">
          <EmptyState
            icon="clipboard"
            title="No quizzes yet"
            text="Choose one of your uploaded materials and Study Mate will build a quiz with multiple choice, fill-in-the-blank, numerical and theory questions."
            action={<button type="button" className="btn btn-primary" onClick={() => openBuilder('')}><Icon name="sparkles" size={17} /> Generate my first quiz</button>}
          />
        </div>
      ) : (
        <div className="quiz-grid">
          {quizzes.map((q) => (
            <div className="card quiz-card" key={q.id}>
              <div className="wrap" style={{ gap: 6 }}>
                {q.course_code ? <span className="badge" style={{ background: `${q.course_color}1a`, color: q.course_color }}>{q.course_code}</span> : null}
                <span className="badge badge-outline">{difficultyLabel(q.difficulty)}</span>
                {q.mode === 'practical' ? <span className="badge badge-outline">Practical</span> : null}
                <span className="badge badge-brand"><Icon name="timer" size={12} /> {timerLabel(q)}</span>
                {q.engine !== 'builtin' ? <span className="badge badge-ai">AI made</span> : null}
              </div>
              <div>
                <div className="quiz-title">{q.title}</div>
                <div className="card-sub">{q.question_count} question{q.question_count === 1 ? '' : 's'}{q.material_title ? ` · from "${q.material_title}"` : ''}</div>
              </div>
              <div className="quiz-score-row">
                <span>Best</span>
                <strong>{q.best_pct === null ? 'Not taken yet' : `${Math.round(q.best_pct)}%`}</strong>
                {q.attempt_count ? <span style={{ marginLeft: 'auto' }}>{q.attempt_count} attempt{q.attempt_count === 1 ? '' : 's'}</span> : null}
              </div>
              <div className="quiz-actions">
                <Link to={`/quizzes/${q.id}`} className="btn btn-primary btn-sm"><Icon name="play" size={15} /> {q.attempt_count ? 'Retake' : 'Start'}</Link>
                <Link to={`/quizzes/${q.id}`} className="btn btn-outline btn-sm">Details</Link>
                <button type="button" className="icon-btn danger" style={{ marginLeft: 'auto' }} onClick={() => remove(q)} aria-label="Delete quiz" title="Delete quiz"><Icon name="trash" size={17} /></button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={!!builder}
        onClose={() => { if (!busy) setBuilder(null); }}
        title="Generate a quiz"
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setBuilder(null)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={generate} disabled={busy || totalQuestions < 1}>
              {busy ? <Spinner size={17} /> : <Icon name="sparkles" size={17} />} {busy ? 'Building your quiz…' : `Generate ${totalQuestions} question${totalQuestions === 1 ? '' : 's'}`}
            </button>
          </>
        }
      >
        {builder ? (
          <>
            {formError ? <div className="form-error">{formError}</div> : null}
            <Field label="Material to be tested on">
              <select className="input" value={builder.materialId} onChange={(e) => setBuilder({ ...builder, materialId: e.target.value })}>
                <option value="">Choose a material…</option>
                {materials.map((m) => (
                  <option key={m.id} value={m.id}>{m.title}{m.course_code ? ` · ${m.course_code}` : ''}</option>
                ))}
              </select>
            </Field>
            {!materials.length ? (
              <Alert tone="warn" icon="alert">You have no material with readable text yet. <Link to="/materials?upload=1" style={{ textDecoration: 'underline' }}>Upload a PDF, PowerPoint, Word file or notes</Link> first.</Alert>
            ) : null}

            <Field label="Quiz title (optional)">
              <input className="input" value={builder.title} onChange={(e) => setBuilder({ ...builder, title: e.target.value })} placeholder="e.g. BIO 101 — Respiration practice" />
            </Field>

            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>Quiz mode</div>
              <div className="seg">
                {[['standard', 'Standard quiz'], ['practical', 'Practical quiz']].map(([v, l]) => (
                  <button
                    type="button"
                    key={v}
                    className={builder.mode === v ? 'active' : ''}
                    onClick={() => setBuilder({ ...builder, mode: v, counts: { ...MODE_DEFAULTS[v] } })}
                  >{l}</button>
                ))}
              </div>
              <p className="small muted" style={{ marginTop: 8 }}>
                {builder.mode === 'practical'
                  ? 'Practical mode: questions are real-life situations (labs, clinics, field work, workshops, offices). You decide what to do, calculate a value, or explain why. Written answers get marker feedback.'
                  : 'Standard mode: a mix of recall and understanding questions about your material.'}
              </p>
            </div>

            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>Difficulty</div>
              <div className="seg seg-wrap">
                {Object.entries(DIFFICULTY_META).map(([v, m]) => (
                  <button type="button" key={v} className={builder.difficulty === v ? 'active' : ''} onClick={() => setBuilder({ ...builder, difficulty: v })}>{m.label}</button>
                ))}
              </div>
              <p className="small muted" style={{ marginTop: 8 }}>
                <strong>{DIFFICULTY_META[builder.difficulty]?.label}:</strong> {DIFFICULTY_META[builder.difficulty]?.hint}. Each level changes what the questions ask you to do, not only their topic.
              </p>
            </div>

            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>Question types and counts</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {TYPES.map((t) => (
                  <div className="count-row" key={t}>
                    <div className="cname">
                      <strong>{TYPE_META[t].label}</strong>
                      <span>{(builder.mode === 'practical' ? PRACTICAL_HINTS : TYPE_HINTS)[t]}</span>
                    </div>
                    <Stepper value={builder.counts[t]} onChange={(v) => setBuilder({ ...builder, counts: { ...builder.counts, [t]: v } })} min={0} max={150} />
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>Timer settings</div>
              <TimerPicker value={builder.timer} onChange={(timer) => setBuilder({ ...builder, timer })} />
              <p className="small muted" style={{ marginTop: 8 }}>You set the timer before the quiz starts. You can still change it on the quiz page before you begin.</p>
            </div>
          </>
        ) : null}
      </Modal>
    </>
  );
}

export function QuizDetailPage() {
  const { id } = useParams();
  const { push } = useToast();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [timer, setTimer] = useState(null);
  const [savingTimer, setSavingTimer] = useState(false);

  const load = useCallback(() => {
    api(`/quizzes/${id}`)
      .then((d) => {
        setData(d);
        setTimer({
          timer_mode: d.quiz.timer_mode,
          per_question_seconds: d.quiz.per_question_seconds || 60,
          total_minutes: d.quiz.total_seconds ? Math.round((d.quiz.total_seconds / 60) * 10) / 10 : 15
        });
        setError('');
      })
      .catch((e) => setError(e.message));
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const dirty = useMemo(() => {
    if (!data || !timer) return false;
    const q = data.quiz;
    if (q.timer_mode !== timer.timer_mode) return true;
    if (timer.timer_mode === 'per_question') return Number(q.per_question_seconds) !== Number(timer.per_question_seconds);
    if (timer.timer_mode === 'total') return Number(q.total_seconds) !== Math.round(Number(timer.total_minutes) * 60);
    return false;
  }, [data, timer]);

  if (error) return <><Alert tone="error" icon="alert">{error}</Alert><p style={{ marginTop: 12 }}><Link to="/quizzes" className="btn btn-outline btn-sm">Back to quizzes</Link></p></>;
  if (!data) return <PageLoader label="Loading quiz…" />;

  const { quiz, questions, attempts, active_attempt_id } = data;

  const saveTimer = async () => {
    if (timer.timer_mode === 'per_question' && (timer.per_question_seconds < 10 || timer.per_question_seconds > 900)) return push('Time per question must be between 10 seconds and 15 minutes.', 'error');
    if (timer.timer_mode === 'total' && (timer.total_minutes < 1 || timer.total_minutes > 180)) return push('Total quiz time must be between 1 and 180 minutes.', 'error');
    setSavingTimer(true);
    try {
      await api(`/quizzes/${quiz.id}`, {
        method: 'PATCH',
        body: {
          timer_mode: timer.timer_mode,
          per_question_seconds: timer.timer_mode === 'per_question' ? Number(timer.per_question_seconds) : null,
          total_seconds: timer.timer_mode === 'total' ? Math.round(Number(timer.total_minutes) * 60) : null
        }
      });
      push('Timer settings saved.', 'success');
      load();
    } catch (e) {
      push(e.message, 'error');
    } finally {
      setSavingTimer(false);
    }
  };

  const start = async () => {
    if (dirty) {
      const ok = window.confirm('You changed the timer settings but did not save them. Start with the old settings?');
      if (!ok) return;
    }
    setBusy(true);
    try {
      const res = await api(`/quizzes/${quiz.id}/start`, { method: 'POST', body: {} });
      navigate(res.expired ? `/quiz/${res.attempt_id}/result` : `/quiz/${res.attempt_id}`);
    } catch (e) {
      push(e.message, 'error');
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Delete "${quiz.title}" with its questions and all attempts?`)) return;
    try {
      await api(`/quizzes/${quiz.id}`, { method: 'DELETE' });
      push('Quiz deleted.', 'success');
      navigate('/quizzes');
    } catch (e) {
      push(e.message, 'error');
    }
  };

  return (
    <>
      <Link to="/quizzes" className="auth-back" style={{ marginBottom: 10 }}><Icon name="chevronLeft" size={16} /> All quizzes</Link>
      <div className="page-head" style={{ marginTop: 0 }}>
        <div>
          <h2>{quiz.title}</h2>
          <p>
            {quiz.mode === 'practical' ? 'Practical quiz · ' : ''}{quiz.material_title ? `From "${quiz.material_title}" · ` : ''}{questions.length} question{questions.length === 1 ? '' : 's'} · {difficultyLabel(quiz.difficulty)} level
            {quiz.attempt_count ? ` · best ${Math.round(quiz.best_pct)}%` : ''}
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="icon-btn danger" onClick={remove} title="Delete quiz" aria-label="Delete quiz"><Icon name="trash" size={18} /></button>
          <button type="button" className="btn btn-primary btn-lg" onClick={start} disabled={busy || dirty}>
            {busy ? <Spinner size={18} /> : <Icon name="play" size={18} />} {active_attempt_id ? 'Resume quiz' : 'Start quiz'}
          </button>
        </div>
      </div>

      {dirty ? <div style={{ marginBottom: 14 }}><Alert tone="warn" icon="alert">Save your timer settings before you start the quiz.</Alert></div> : null}
      {quiz.mode === 'practical' ? (
        <div style={{ marginBottom: 14 }}>
          <Alert tone="info" icon="info">Practical mode: each question is a real-life situation. Say what you would do, calculate the value, or explain why.</Alert>
        </div>
      ) : null}

      <div className="detail-grid">
        <div className="card">
          <div className="card-head">
            <div>
              <h2>Questions</h2>
              <div className="card-sub">Answers stay hidden until you submit.</div>
            </div>
            <span className="badge badge-brand"><Icon name="timer" size={12} /> {timerLabel(quiz)}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {questions.map((q, i) => (
              <div className="q-preview" key={q.id}>
                <div className="wrap" style={{ gap: 6 }}>
                  <span className="q-num">Question {i + 1}</span>
                  <span className="badge badge-outline">{TYPE_META[q.type]?.label || q.type}</span>
                  <span className="badge badge-brand">{q.points} pt{q.points === 1 ? '' : 's'}</span>
                </div>
                <div className="q-text">{q.prompt}</div>
                {q.options?.length ? (
                  <div className="opt-list">
                    {q.options.map((o, idx) => (
                      <div className="opt" key={idx}><strong>{String.fromCharCode(65 + idx)}.</strong> <span>{o}</span></div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>

        <div className="col">
          <div className="card">
            <div className="card-head">
              <div>
                <h2>Timer settings</h2>
                <div className="card-sub">Change these before you start.</div>
              </div>
            </div>
            <TimerPicker value={timer} onChange={setTimer} />
            <button type="button" className="btn btn-soft btn-block" style={{ marginTop: 12 }} onClick={saveTimer} disabled={!dirty || savingTimer}>
              {savingTimer ? <Spinner size={16} /> : <Icon name="check" size={16} />} {dirty ? 'Save timer settings' : 'Timer settings saved'}
            </button>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h2>Attempt history</h2>
                <div className="card-sub">Your past results for this quiz</div>
              </div>
            </div>
            {attempts.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>Date</th><th>Score</th><th>Time</th><th /></tr>
                  </thead>
                  <tbody>
                    {attempts.map((a) => (
                      <tr key={a.id}>
                        <td>{formatDate(a.submitted_at)}</td>
                        <td>{scoreBadge(a.percentage)}</td>
                        <td>{formatDuration(a.duration_seconds)}</td>
                        <td style={{ textAlign: 'right' }}><Link to={`/quiz/${a.id}/result`} className="btn btn-ghost btn-sm">Review</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted small">No attempts yet. When you finish the quiz, your score and a full review will appear here.</p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
