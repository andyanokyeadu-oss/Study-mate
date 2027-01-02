import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, cls, formatDuration, timerLabel, TYPE_META } from '../api.js';
import { Icon } from '../components/Icons.jsx';
import { Alert, PageLoader, Spinner } from '../components/UI.jsx';
import { ScoreRing } from '../components/Charts.jsx';
import Markdown from '../components/Markdown.jsx';
import { useToast } from '../App.jsx';

function statusOf(q) {
  if (q.is_correct) return 'correct';
  if (Number(q.awarded) > 0) return 'partial';
  return 'wrong';
}

function headline(pct) {
  if (pct >= 85) return 'Excellent work!';
  if (pct >= 70) return 'Great job!';
  if (pct >= 50) return 'Good effort — keep going';
  return 'Keep practising — you can do this';
}

export default function QuizResult() {
  const { attemptId } = useParams();
  const navigate = useNavigate();
  const { push } = useToast();
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(`/attempts/${attemptId}/result`)
      .then((d) => setResult(d.result))
      .catch((e) => setError(e.message));
  }, [attemptId]);

  const retake = useCallback(async () => {
    if (!result) return;
    setBusy(true);
    try {
      const res = await api(`/quizzes/${result.quiz.id}/start`, { method: 'POST', body: {} });
      navigate(res.expired ? `/quiz/${res.attempt_id}/result` : `/quiz/${res.attempt_id}`);
    } catch (e) {
      push(e.message, 'error');
      setBusy(false);
    }
  }, [result, navigate, push]);

  const shown = useMemo(() => {
    if (!result) return [];
    if (filter === 'all') return result.questions;
    return result.questions.filter((q) => statusOf(q) !== 'correct');
  }, [result, filter]);

  if (error) {
    return (
      <div className="boot">
        <div className="empty">
          <div className="empty-icon"><Icon name="alert" size={26} /></div>
          <h3>We could not load this result</h3>
          <p>{error}</p>
          <Link to="/quizzes" className="btn btn-primary">Back to quizzes</Link>
        </div>
      </div>
    );
  }
  if (!result) return <div className="boot"><PageLoader label="Marking your quiz…" /></div>;

  const wrongCount = result.questions.filter((q) => statusOf(q) !== 'correct').length;
  const fullMarks = result.questions.filter((q) => Number(q.awarded) >= Number(q.points) && Number(q.points) > 0).length;
  const weakTopics = useMemo(() => {
    if (!result) return [];
    const map = new Map();
    for (const q of result.questions) {
      if (q.is_correct && Number(q.awarded) >= Number(q.points) - 1e-9) continue;
      const key = String(q.concept || '').trim() || 'General';
      map.set(key, (map.get(key) || 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [result]);

  return (
    <div className="result-wrap">
      <div className="card result-hero">
        <ScoreRing value={result.percentage} size={140} stroke={12} label="score" />
        <div className="info">
          <div className="wrap" style={{ gap: 6 }}>
            <span className="badge badge-good"><Icon name="check" size={12} /> Quiz marked automatically</span>
            {result.quiz.mode === 'practical' ? <span className="badge badge-outline">Practical quiz</span> : null}
          </div>
          <h1 style={{ marginTop: 8 }}>{headline(result.percentage)}</h1>
          <p className="muted">{result.quiz.title}</p>
          <div className="result-stats">
            <div className="rs"><strong>{result.score} / {result.max_score}</strong><span>points</span></div>
            <div className="rs"><strong>{fullMarks} of {result.questions.length}</strong><span>full marks</span></div>
            <div className="rs"><strong>{formatDuration(result.duration_seconds)}</strong><span>time taken</span></div>
            <div className="rs"><strong>{timerLabel(result.quiz)}</strong><span>timer</span></div>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 190, flex: '1 1 190px' }}>
          <button type="button" className="btn btn-primary" onClick={retake} disabled={busy}>
            {busy ? <Spinner size={17} /> : <Icon name="refresh" size={17} />} Try this quiz again
          </button>
          <Link to={`/quizzes/${result.quiz.id}`} className="btn btn-outline"><Icon name="eye" size={17} /> Quiz details</Link>
          <Link to="/progress" className="btn btn-ghost"><Icon name="chart" size={17} /> See my progress</Link>
        </div>
      </div>

      {weakTopics.length ? (
        <div className="card">
          <div className="card-head">
            <div>
              <h2>Topics to revise</h2>
              <div className="card-sub">These topics had weak answers in this quiz. Review them, then try again.</div>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {weakTopics.map(([topic, count]) => (
              <span key={topic} className="badge badge-low" style={{ padding: '6px 10px' }}>
                {topic} <strong style={{ marginLeft: 4 }}>×{count}</strong>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <div className="card">
        <div className="card-head">
          <div>
            <h2>Review your answers</h2>
            <div className="card-sub">Every question is marked against the material. Read the explanations to learn from mistakes.</div>
          </div>
          <div className="chips">
            <button type="button" className={cls('chip', filter === 'all' && 'active')} onClick={() => setFilter('all')}>All ({result.questions.length})</button>
            <button type="button" className={cls('chip', filter === 'wrong' && 'active')} onClick={() => setFilter('wrong')}>To review ({wrongCount})</button>
          </div>
        </div>

        {!shown.length ? (
          <div className="empty" style={{ padding: '20px 10px' }}>
            <div className="empty-icon" style={{ background: 'var(--good-soft)', color: 'var(--good)' }}><Icon name="check" size={26} /></div>
            <h3>Perfect score!</h3>
            <p>You got every question right. Try a harder quiz or a longer material next.</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {shown.map((q) => {
              const st = statusOf(q);
              const meta = TYPE_META[q.type] || { label: q.type };
              const resp = String(q.response ?? '').trim();
              const written = q.type === 'theory' || q.type === 'case';
              const correctKeyIdx = q.answer_key ? q.answer_key.toUpperCase().charCodeAt(0) - 65 : -1;
              return (
                <div key={q.id} className={`card review-card ${st}`}>
                  <div className="wrap" style={{ gap: 6 }}>
                    <span className="badge badge-outline">Question {q.idx + 1}</span>
                    <span className="badge badge-outline">{meta.label}</span>
                    {st === 'correct' ? <span className="badge badge-good"><Icon name="check" size={12} /> Correct</span> : null}
                    {st === 'partial' ? <span className="badge badge-mid"><Icon name="check" size={12} /> Partly correct</span> : null}
                    {st === 'wrong' ? <span className="badge badge-low"><Icon name="x" size={12} /> {resp ? 'Incorrect' : 'Not answered'}</span> : null}
                    {q.locked && !written ? <span className="badge badge-outline"><Icon name="timer" size={12} /> Timer ended</span> : null}
                    <span className="badge badge-brand" style={{ marginLeft: 'auto' }}>{q.awarded} / {q.points} pt{q.points === 1 ? '' : 's'}</span>
                  </div>
                  <div className="q-text">{q.prompt}</div>

                  {(q.type === 'mcq' || q.type === 'truefalse') && q.options?.length ? (
                    <div className="opt-list">
                      {q.options.map((opt, idx) => {
                        const letter = String.fromCharCode(65 + idx);
                        const isCorrect = correctKeyIdx >= 0 ? idx === correctKeyIdx : opt === q.correct_answer;
                        const isChosen = resp === opt || resp.toUpperCase() === letter;
                        return (
                          <div className="opt" key={idx} style={isCorrect ? { background: 'var(--good-soft)', borderColor: '#bbf7d9' } : isChosen ? { background: 'var(--low-soft)', borderColor: '#fecaca' } : undefined}>
                            <strong>{String.fromCharCode(65 + idx)}.</strong>
                            <span style={{ flex: 1 }}>{opt}</span>
                            {isCorrect ? <span className="badge badge-good">Correct answer</span> : null}
                            {isChosen && !isCorrect ? <span className="badge badge-low">Your choice</span> : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="review-grid">
                      <div>
                        <div className="review-label">Your answer</div>
                        <div className={`answer-box ${st === 'correct' ? 'good' : resp ? 'bad' : ''}`}>{resp || 'You did not answer this question.'}</div>
                      </div>
                      <div>
                        <div className="review-label">{written ? 'Model answer' : 'Correct answer'}</div>
                        <div className="answer-box good">{q.correct_answer}</div>
                      </div>
                    </div>
                  )}

                  {written && Array.isArray(q.scheme) && q.scheme.length ? (
                    <div className="answer-box">
                      <strong>Marking scheme ({q.points} marks):</strong>
                      <ol style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                        {q.scheme.map((s, i) => (
                          <li key={i}>{s.point} <span className="muted">— {s.marks} mark{s.marks === 1 ? '' : 's'}</span></li>
                        ))}
                      </ol>
                    </div>
                  ) : null}

                  {q.feedback ? (
                    <div className="small" style={{ color: 'var(--ink-2)', whiteSpace: 'pre-wrap' }}>
                      <strong>{written ? 'Marker feedback: ' : 'Marking: '}</strong>{q.feedback}
                    </div>
                  ) : null}
                  {q.explanation ? (
                    <div className="answer-box">
                      <strong>Explanation</strong>
                      <Markdown text={q.explanation} />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {wrongCount > 0 ? (
        <Alert tone="info" icon="sparkles">
          Tip: open the Study Hub, choose this material and ask it to explain the topics you missed. Then retake the quiz to check your understanding.
        </Alert>
      ) : null}

      <div className="wrap" style={{ justifyContent: 'space-between' }}>
        <Link to="/quizzes" className="btn btn-outline"><Icon name="chevronLeft" size={17} /> Back to quizzes</Link>
        <Link to="/dashboard" className="btn btn-ghost">Go to dashboard</Link>
      </div>
    </div>
  );
}
