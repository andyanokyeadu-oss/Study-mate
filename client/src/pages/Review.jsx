import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, cls } from '../api.js';
import { Icon } from '../components/Icons.jsx';
import { Alert, EmptyState, PageLoader, Spinner } from '../components/UI.jsx';
import { useToast } from '../App.jsx';

export default function ReviewPage() {
  const { push } = useToast();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);

  const load = useCallback(() => {
    api('/review').then((d) => { setItems(d.items); setError(''); }).catch((e) => setError(e.message));
  }, []);

  useEffect(() => { load(); }, [load]);

  const mark = async (item, gotIt) => {
    setBusy(item.id);
    try {
      await api(`/review/${item.id}/done`, { method: 'POST', body: { got_it: gotIt } });
      push(gotIt ? 'Scheduled for later review.' : 'Will show again soon.', 'success');
      load();
    } catch (e) {
      push(e.message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (item) => {
    try {
      await api(`/review/${item.id}`, { method: 'DELETE' });
      load();
    } catch (e) {
      push(e.message, 'error');
    }
  };

  if (error) return <Alert tone="error" icon="alert">{error}</Alert>;
  if (!items) return <PageLoader label="Loading your review queue…" />;

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Review queue</h2>
          <p>Questions you got wrong or partly right come back here. Mark them when you can answer them well.</p>
        </div>
      </div>

      {!items.length ? (
        <div className="card">
          <EmptyState
            icon="check"
            title="Nothing to review right now"
            text="When you finish a quiz, the questions you miss are added here. Check back later."
            action={<Link to="/quizzes" className="btn btn-primary"><Icon name="clipboard" size={17} /> Take a quiz</Link>}
          />
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {items.map((item) => (
            <div key={item.id} className="card review-card wrong">
              <div className="wrap" style={{ gap: 6 }}>
                <span className="badge badge-outline">{item.type}</span>
                {item.concept ? <span className="badge badge-brand">{item.concept}</span> : null}
                <span className="badge badge-low">Due {new Date(item.next_review_at).toLocaleDateString()}</span>
                <span className="badge badge-brand" style={{ marginLeft: 'auto' }}>Interval: {item.interval_days} day{item.interval_days === 1 ? '' : 's'}</span>
              </div>
              <div className="q-text">{item.prompt}</div>
              <div className="review-grid">
                <div>
                  <div className="review-label">Correct answer</div>
                  <div className="answer-box good">{item.correct_answer}</div>
                </div>
              </div>
              {item.explanation ? (
                <div className="answer-box">
                  <strong>Explanation</strong>
                  <div className="small" style={{ whiteSpace: 'pre-wrap' }}>{item.explanation}</div>
                </div>
              ) : null}
              <div className="wrap" style={{ justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(item)}>Remove</button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => mark(item, false)} disabled={busy === item.id}>
                  {busy === item.id ? <Spinner size={15} /> : null} Still hard
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => mark(item, true)} disabled={busy === item.id}>
                  {busy === item.id ? <Spinner size={15} /> : <Icon name="check" size={15} />} Got it
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
