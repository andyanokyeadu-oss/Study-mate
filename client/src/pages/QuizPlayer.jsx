import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, cls, formatClock, TYPE_META } from '../api.js';
import { Icon, LogoMark } from '../components/Icons.jsx';
import { Alert, Modal, PageLoader, Spinner } from '../components/UI.jsx';
import { useToast } from '../App.jsx';

const GRACE_MS = 1500;

export default function QuizPlayer() {
  const { attemptId } = useParams();
  const navigate = useNavigate();
  const { push } = useToast();

  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [current, setCurrent] = useState(0);
  const [responses, setResponses] = useState({});
  const [locked, setLocked] = useState({});
  const [deadlines, setDeadlines] = useState({});
  const [nowSrv, setNowSrv] = useState(0);
  const [busyNext, setBusyNext] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [savedAt, setSavedAt] = useState(0);

  const offsetRef = useRef(0);
  const stateRef = useRef(null);
  const currentRef = useRef(0);
  const responsesRef = useRef({});
  const lockedRef = useRef({});
  const deadlinesRef = useRef({});
  const dirtyRef = useRef(new Set());
  const timersRef = useRef({});
  const servedRef = useRef(new Set());
  const submittingRef = useRef(false);
  const expiredRef = useRef(new Set());
  const autoSubmittedRef = useRef(false);

  const goResult = useCallback(() => {
    navigate(`/quiz/${attemptId}/result`, { replace: true });
  }, [attemptId, navigate]);

  const markLocked = (qid) => {
    lockedRef.current = { ...lockedRef.current, [qid]: true };
    setLocked(lockedRef.current);
  };

  // Load the attempt and resume where the student stopped.
  useEffect(() => {
    let alive = true;
    api(`/attempts/${attemptId}`)
      .then((d) => {
        if (!alive) return;
        if (d.status !== 'active') {
          goResult();
          return;
        }
        offsetRef.current = d.server_now - Date.now();
        const lockedMap = {};
        const resp = {};
        d.questions.forEach((q) => {
          if (q.locked) lockedMap[q.id] = true;
          if (q.response !== null && q.response !== undefined) resp[q.id] = q.response;
        });
        lockedRef.current = lockedMap;
        responsesRef.current = resp;
        setLocked(lockedMap);
        setResponses(resp);
        setDeadlines({});
        deadlinesRef.current = {};
        stateRef.current = d;
        setState(d);
        setNowSrv(Date.now() + offsetRef.current);
        let start = 0;
        if (d.quiz.timer_mode === 'per_question') {
          while (start < d.questions.length && lockedMap[d.questions[start].id]) start += 1;
        }
        if (start >= d.questions.length) {
          submittingRef.current = true;
          api(`/attempts/${attemptId}/finish`, { method: 'POST', body: {} }).finally(goResult);
          return;
        }
        currentRef.current = start;
        setCurrent(start);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [attemptId, goResult]);

  // Clock tick (aligned to server time).
  useEffect(() => {
    if (!state) return undefined;
    const id = setInterval(() => setNowSrv(Date.now() + offsetRef.current), 200);
    return () => clearInterval(id);
  }, [state]);

  const saveOne = useCallback(
    async (qid, value, final) => {
      try {
        await api(`/attempts/${attemptId}/answer`, { method: 'POST', body: { question_id: qid, response: value ?? '', final: !!final } });
        if ((responsesRef.current[qid] ?? '') === (value ?? '')) dirtyRef.current.delete(qid);
        if (final) markLocked(qid);
        setSavedAt(Date.now());
        return true;
      } catch (e) {
        if (e.code === 'EXPIRED' || e.code === 'SUBMITTED') {
          goResult();
        } else if (e.code === 'LOCKED') {
          markLocked(qid);
        }
        return false;
      }
    },
    [attemptId, goResult]
  );

  const flushAll = useCallback(
    async (finalQid) => {
      const jobs = Array.from(dirtyRef.current);
      if (finalQid && !jobs.includes(finalQid)) jobs.push(finalQid);
      jobs.forEach((id) => {
        clearTimeout(timersRef.current[id]);
        delete timersRef.current[id];
      });
      await Promise.all(jobs.map((id) => saveOne(id, responsesRef.current[id] ?? '', finalQid === id)));
    },
    [saveOne]
  );

  const skipLockedAfter = (from) => {
    const qs = stateRef.current?.questions || [];
    let i = from + 1;
    while (i < qs.length && lockedRef.current[qs[i].id]) i += 1;
    return i < qs.length ? i : -1;
  };

  const finish = useCallback(
    async (finalQid) => {
      if (submittingRef.current) return;
      submittingRef.current = true;
      setSubmitting(true);
      setConfirmOpen(false);
      try {
        // Always save the latest answers before marking, so none are lost.
        await flushAll(finalQid);
        await api(`/attempts/${attemptId}/finish`, { method: 'POST', body: {} });
        goResult();
      } catch (e) {
        if (e.code === 'EXPIRED' || e.code === 'SUBMITTED' || e.status === 409) {
          goResult();
          return;
        }
        submittingRef.current = false;
        setSubmitting(false);
        push(e.message || 'Could not submit the quiz. Please try again.', 'error');
      }
    },
    [attemptId, flushAll, goResult, push]
  );

  // Ask the server to serve the current question (starts the per-question countdown).
  useEffect(() => {
    if (!state) return;
    const q = state.questions[current];
    if (!q || servedRef.current.has(q.id)) return;
    servedRef.current.add(q.id);
    const mode = state.quiz.timer_mode;
    api(`/attempts/${attemptId}/serve`, { method: 'POST', body: { question_id: q.id } })
      .then((r) => {
        if (r.deadline_ms) {
          deadlinesRef.current = { ...deadlinesRef.current, [q.id]: r.deadline_ms };
          setDeadlines(deadlinesRef.current);
        }
      })
      .catch((e) => {
        if (e.code === 'LOCKED') {
          markLocked(q.id);
          if (mode === 'per_question') {
            const next = skipLockedAfter(currentRef.current);
            if (next === -1) finish();
            else {
              currentRef.current = next;
              setCurrent(next);
            }
          }
        } else if (e.code === 'EXPIRED' || e.code === 'SUBMITTED') {
          goResult();
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, state]);

  // Timer alarms: per-question lockout and whole-quiz auto submit.
  useEffect(() => {
    if (!state || !nowSrv) return;
    const mode = state.quiz.timer_mode;
    if (mode === 'total' && state.expires_ms && nowSrv >= state.expires_ms && !autoSubmittedRef.current) {
      autoSubmittedRef.current = true;
      push('Time is up. Your quiz is being submitted…', 'info');
      finish();
      return;
    }
    if (mode === 'per_question') {
      const q = state.questions[current];
      if (!q || lockedRef.current[q.id] || expiredRef.current.has(q.id)) return;
      const dl = deadlines[q.id];
      if (!dl || nowSrv < dl) return;
      expiredRef.current.add(q.id);
      markLocked(q.id);
      clearTimeout(timersRef.current[q.id]);
      delete timersRef.current[q.id];
      dirtyRef.current.delete(q.id);
      // Save whatever the student had typed before locking.
      api(`/attempts/${attemptId}/answer`, { method: 'POST', body: { question_id: q.id, response: responsesRef.current[q.id] ?? '', final: true } }).catch(() => {});
      const next = skipLockedAfter(current);
      const isLast = next === -1;
      push(isLast ? 'Time is up for the last question. Submitting your quiz…' : `Time is up for question ${current + 1}. It is now locked and the quiz moved on.`, 'info');
      if (isLast) finish();
      else {
        currentRef.current = next;
        setCurrent(next);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowSrv, deadlines, current, state]);

  // Warn before leaving the page while the quiz is running.
  useEffect(() => {
    if (!state || submitting) return undefined;
    const handler = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [state, submitting]);

  const onChange = (q, value) => {
    if (lockedRef.current[q.id]) return;
    responsesRef.current = { ...responsesRef.current, [q.id]: value };
    setResponses(responsesRef.current);
    dirtyRef.current.add(q.id);
    clearTimeout(timersRef.current[q.id]);
    timersRef.current[q.id] = setTimeout(() => {
      saveOne(q.id, responsesRef.current[q.id], false);
    }, 450);
  };

  const goNext = async () => {
    if (!state || busyNext || submittingRef.current) return;
    const q = state.questions[current];
    const mode = state.quiz.timer_mode;
    setBusyNext(true);
    try {
      if (mode === 'per_question') {
        clearTimeout(timersRef.current[q.id]);
        delete timersRef.current[q.id];
        dirtyRef.current.delete(q.id);
        lockedRef.current = { ...lockedRef.current, [q.id]: true };
        setLocked(lockedRef.current);
        await saveOne(q.id, responsesRef.current[q.id] ?? '', true);
        const next = skipLockedAfter(current);
        if (next === -1) {
          setBusyNext(false);
          await finish();
          return;
        }
        currentRef.current = next;
        setCurrent(next);
      } else {
        await flushAll(null);
        const next = skipLockedAfter(current);
        if (next !== -1) {
          currentRef.current = next;
          setCurrent(next);
        }
      }
    } finally {
      setBusyNext(false);
    }
  };

  const goPrev = async () => {
    if (!state || busyNext || current <= 0) return;
    setBusyNext(true);
    try {
      await flushAll(null);
      let i = current - 1;
      while (i >= 0 && lockedRef.current[state.questions[i].id]) i -= 1;
      if (i >= 0) {
        currentRef.current = i;
        setCurrent(i);
      }
    } finally {
      setBusyNext(false);
    }
  };

  const jumpTo = async (idx) => {
    if (!state || busyNext || idx === current) return;
    if (lockedRef.current[state.questions[idx].id]) return;
    setBusyNext(true);
    try {
      await flushAll(null);
      currentRef.current = idx;
      setCurrent(idx);
    } finally {
      setBusyNext(false);
    }
  };

  const timerInfo = useMemo(() => {
    if (!state || !nowSrv) return null;
    if (state.quiz.timer_mode === 'per_question') {
      const q = state.questions[current];
      const dl = q ? deadlines[q.id] : null;
      if (!dl) return { label: `${state.quiz.per_question_seconds}s`, tone: 'normal', title: 'Time for this question' };
      const rem = dl - nowSrv;
      const total = state.quiz.per_question_seconds * 1000;
      return { label: formatClock(rem), tone: rem <= 5000 ? 'danger' : rem <= total * 0.3 ? 'warn' : 'normal', title: 'Time left for this question' };
    }
    if (state.quiz.timer_mode === 'total' && state.expires_ms) {
      const rem = state.expires_ms - nowSrv;
      const total = state.quiz.total_seconds * 1000;
      return { label: formatClock(rem), tone: rem <= 30000 ? 'danger' : rem <= total * 0.25 ? 'warn' : 'normal', title: 'Time left for the whole quiz' };
    }
    return { label: 'No timer', tone: 'muted', title: 'No time limit' };
  }, [state, nowSrv, deadlines, current]);

  if (error) {
    return (
      <div className="boot">
        <div className="empty">
          <div className="empty-icon"><Icon name="alert" size={26} /></div>
          <h3>We could not open this quiz</h3>
          <p>{error}</p>
          <Link to="/quizzes" className="btn btn-primary">Back to quizzes</Link>
        </div>
      </div>
    );
  }
  if (!state) return <div className="boot"><PageLoader label="Preparing your quiz…" /></div>;

  const questions = state.questions;
  const q = questions[current];
  const mode = state.quiz.timer_mode;
  const isPerQuestion = mode === 'per_question';
  const answeredCount = questions.filter((x) => !lockedRef.current[x.id] && String(responsesRef.current[x.id] ?? '').trim() !== '').length;
  const isLast = skipLockedAfter(current) === -1;
  const qLocked = q ? !!lockedRef.current[q.id] : false;
  const value = q ? responsesRef.current[q.id] ?? '' : '';
  const typeMeta = q ? TYPE_META[q.type] || { label: q.type } : null;

  const exit = () => {
    if (window.confirm('Leave this quiz? The timer keeps running and you can resume later.')) navigate('/quizzes');
  };

  return (
    <div className="player">
      <header className="player-bar">
        <LogoMark size={32} />
        <div className="ptitle">
          <strong>{state.quiz.title}</strong>
          <span>{state.quiz.mode === 'practical' ? 'Practical · ' : ''}Question {current + 1} of {questions.length}{state.quiz.material_title ? ` · ${state.quiz.material_title}` : ''}</span>
        </div>
        <span className={`timer-pill${timerInfo.tone === 'warn' ? ' warn' : timerInfo.tone === 'danger' ? ' danger' : ''}`} title={timerInfo.title}>
          <Icon name="timer" size={17} /> {timerInfo.label}
        </span>
        <button type="button" className="icon-btn" onClick={exit} aria-label="Leave quiz" title="Leave quiz"><Icon name="x" size={20} /></button>
      </header>

      <div className="player-body">
        <div>
          <div className="progress-track"><div className="progress-fill" style={{ width: `${((current + 1) / questions.length) * 100}%` }} /></div>
          <div className="player-top" style={{ marginTop: 8 }}>
            <span className="small muted">{answeredCount} of {questions.length} answered</span>
            {isPerQuestion ? (
              <span className="player-note"><Icon name="lock" size={13} /> You cannot go back to a question after you move on</span>
            ) : (
              <span className="player-note"><Icon name="check" size={13} /> {savedAt ? 'Answers saved automatically' : 'Answers save as you type'}</span>
            )}
          </div>
        </div>

        {q ? (
          <div className="card player-card">
            <div className="q-head">
              <span className="badge badge-brand">Question {current + 1}</span>
              <span className="badge badge-outline">{typeMeta.label}</span>
              <span className="badge badge-brand">{q.points} pt{q.points === 1 ? '' : 's'}</span>
              {qLocked ? <span className="badge badge-low"><Icon name="lock" size={12} /> Locked</span> : null}
            </div>
            <div className="q-prompt">{q.prompt}</div>

            {(q.type === 'mcq' || q.type === 'truefalse') ? (
              <div role="radiogroup" aria-label="Answer options">
                {(q.options || []).map((opt, idx) => {
                  const selected = value === opt;
                  return (
                    <button type="button" key={idx} className={cls('choice', selected && 'selected')} role="radio" aria-checked={selected} disabled={qLocked} onClick={() => onChange(q, opt)}>
                      <span className="choice-key">{String.fromCharCode(65 + idx)}</span>
                      <span className="choice-text">{opt}</span>
                      {selected ? <Icon name="check" size={18} /> : null}
                    </button>
                  );
                })}
              </div>
            ) : (q.type === 'theory' || q.type === 'case') ? (
              <textarea
                className="input"
                rows={8}
                placeholder={q.type === 'case' ? 'Analyse the scenario. State your points, show any working, and justify your answer with key terms from the material.' : 'Write your answer here. Use your own words and include key terms from the lecture.'}
                value={value}
                disabled={qLocked}
                onChange={(e) => onChange(q, e.target.value)}
                aria-label="Your answer"
              />
            ) : q.type === 'numerical' ? (
              <>
                <input
                  className="input"
                  type="text"
                  inputMode="decimal"
                  placeholder="Type your answer as a number, e.g. 36"
                  value={value}
                  disabled={qLocked}
                  onChange={(e) => onChange(q, e.target.value)}
                  aria-label="Your numerical answer"
                  style={{ fontSize: '1.05rem' }}
                />
                <p className="small muted" style={{ marginTop: 8 }}>Write only the number. Units are not needed. Your teacher's tolerance is applied when the quiz is marked.</p>
              </>
            ) : (
              <>
                <input
                  className="input"
                  type="text"
                  placeholder="Type the missing word or phrase"
                  value={value}
                  disabled={qLocked}
                  onChange={(e) => onChange(q, e.target.value)}
                  aria-label="Your answer"
                  style={{ fontSize: '1.05rem' }}
                />
                <p className="small muted" style={{ marginTop: 8 }}>Spelling is not strict, but the answer must match the material.</p>
              </>
            )}

            {qLocked && isPerQuestion ? (
              <div style={{ marginTop: 14 }}>
                <Alert tone="warn" icon="lock">This question is locked. Moving to the next question…</Alert>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="player-foot">
          {isPerQuestion ? (
            <span className="player-note"><Icon name="info" size={14} /> {isLast ? 'Finish to see your marked answers and explanations.' : 'When you move on, this question is locked for good.'}</span>
          ) : (
            <button type="button" className="btn btn-outline" onClick={goPrev} disabled={current === 0 || busyNext}><Icon name="chevronLeft" size={17} /> Previous</button>
          )}
          <div className="wrap" style={{ marginLeft: 'auto' }}>
            {!isLast ? (
              <button type="button" className="btn btn-primary" onClick={goNext} disabled={busyNext || submitting}>
                {busyNext ? <Spinner size={17} /> : null} Next question <Icon name="chevronRight" size={17} />
              </button>
            ) : (
              <button type="button" className="btn btn-success" onClick={() => (isPerQuestion ? finish(q.id) : setConfirmOpen(true))} disabled={busyNext || submitting}>
                {submitting ? <Spinner size={17} /> : <Icon name="check" size={17} />} Finish &amp; submit
              </button>
            )}
            {!isLast && !isPerQuestion ? (
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmOpen(true)} disabled={submitting}>Submit early</button>
            ) : null}
          </div>
        </div>

        {!isPerQuestion ? (
          <div className="card card-tight">
            <div className="small strong" style={{ marginBottom: 8, color: 'var(--ink-2)' }}>Question map</div>
            <div className="qpalette">
              {questions.map((qq, idx) => {
                const ans = String(responsesRef.current[qq.id] ?? '').trim() !== '';
                return (
                  <button type="button" key={qq.id} className={cls('qpal', idx === current && 'current', ans && 'answered')} onClick={() => jumpTo(idx)} aria-label={`Go to question ${idx + 1}`} title={ans ? 'Answered' : 'Not answered'}>
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {!isPerQuestion && mode === 'none' ? (
          <p className="player-note" style={{ justifyContent: 'center' }}><Icon name="info" size={14} /> There is no time limit for this quiz. You can move between questions freely.</p>
        ) : null}
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Submit your quiz?"
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmOpen(false)} disabled={submitting}>Keep going</button>
            <button type="button" className="btn btn-success" onClick={() => finish(mode === 'per_question' ? q?.id : null)} disabled={submitting}>
              {submitting ? <Spinner size={17} /> : <Icon name="check" size={17} />} Submit &amp; mark
            </button>
          </>
        }
      >
        <p className="small" style={{ color: 'var(--ink-2)' }}>
          You answered <strong>{answeredCount}</strong> of <strong>{questions.length}</strong> questions.
          {answeredCount < questions.length ? ' Unanswered questions get zero marks.' : ''} After you submit, Study Mate marks the quiz and shows the answers with explanations.
        </p>
      </Modal>
    </div>
  );
}
