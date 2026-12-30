import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, cls } from '../api.js';
import { Icon } from '../components/Icons.jsx';
import Markdown from '../components/Markdown.jsx';
import { Spinner } from '../components/UI.jsx';
import { useAuth, useToast } from '../App.jsx';

const MODES = [
  { id: 'explain', label: 'Explain', icon: 'bookOpen', placeholder: 'What should I explain? e.g. the Calvin cycle' },
  { id: 'summarize', label: 'Summarize', icon: 'file', placeholder: 'Summarise it all, or name one part' },
  { id: 'steps', label: 'Step by step', icon: 'layers', placeholder: 'Which process should I break into steps?' },
  { id: 'practice', label: 'Practice', icon: 'clipboard', placeholder: 'Topic for practice questions? (optional)' },
  { id: 'ask', label: 'Ask anything', icon: 'sparkles', placeholder: 'Ask a question about your material…' }
];

const SUGGESTIONS = [
  { mode: 'explain', icon: 'bookOpen', title: 'Explain a concept', text: 'Explain the main concept in simple words', message: 'Explain the main concept in this material in simple words.' },
  { mode: 'summarize', icon: 'file', title: 'Summarise my notes', text: 'A clear summary for exam revision', message: '' },
  { mode: 'steps', icon: 'layers', title: 'Step-by-step help', text: 'Break the main process into clear steps', message: 'Explain the main process in this material step by step.' },
  { mode: 'practice', icon: 'clipboard', title: 'Practice questions', text: 'Questions with answers and explanations', message: 'Give me practice questions with answers on the main ideas.' }
];

function isCoarsePointer() {
  return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
}

export default function StudyHub() {
  const { ai } = useAuth();
  const { push } = useToast();
  const [params] = useSearchParams();
  const [materials, setMaterials] = useState([]);
  const [courses, setCourses] = useState([]);
  const [source, setSource] = useState(params.get('material') ? `material:${params.get('material')}` : '');
  const [messages, setMessages] = useState([]);
  const [ready, setReady] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [mode, setMode] = useState('explain');
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const chatRef = useRef(null);
  const taRef = useRef(null);

  useEffect(() => {
    Promise.all([api('/materials'), api('/courses')])
      .then(([m, c]) => {
        setMaterials(m.materials);
        setCourses(c.courses);
        if (params.get('material')) setSource(`material:${params.get('material')}`);
      })
      .catch((e) => push(e.message, 'error'))
      .finally(() => setReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = useMemo(() => {
    if (source.startsWith('material:')) return materials.find((m) => String(m.id) === source.split(':')[1]) || null;
    return null;
  }, [source, materials]);

  const queryString = useMemo(() => {
    if (source.startsWith('material:')) return `materialId=${source.split(':')[1]}`;
    if (source.startsWith('course:')) return `courseId=${source.split(':')[1]}`;
    return '';
  }, [source]);

  const loadHistory = useCallback(() => {
    if (!source) {
      api('/study/history')
        .then((d) => setMessages(d.messages || []))
        .catch(() => {});
      return;
    }
    setHistoryLoading(true);
    api(`/study/history?${queryString}`)
      .then((d) => setMessages(d.messages || []))
      .catch(() => {})
      .finally(() => setHistoryLoading(false));
  }, [source, queryString]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    const el = chatRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, pending]);

  const autosize = () => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(150, ta.scrollHeight)}px`;
  };

  const send = async (modeOverride, messageOverride) => {
    if (pending) return;
    const useMode = modeOverride || mode;
    let message = (messageOverride !== undefined ? messageOverride : input).trim();
    if (!message) {
      if (useMode === 'summarize') message = 'Summarise this material for my exam preparation.';
      else if (useMode === 'practice') message = 'Give me practice questions on the main ideas in this material.';
    }
    if (!message) {
      taRef.current?.focus();
      return;
    }
    if (!source && useMode === 'summarize') {
      push('Choose a material or course first, then ask for a summary.', 'info');
      return;
    }
    const materialId = source.startsWith('material:') ? Number(source.split(':')[1]) : null;
    const courseId = source.startsWith('course:') ? Number(source.split(':')[1]) : null;
    const userMsg = { id: `u-${Date.now()}`, role: 'user', content: message };
    setMessages((m) => [...m, userMsg]);
    setInput('');
    if (taRef.current) taRef.current.style.height = 'auto';
    setPending(true);
    try {
      const res = await api('/study', { method: 'POST', body: { mode: useMode, message, materialId, courseId } });
      setMessages((m) => [...m, { id: `a-${Date.now()}`, role: 'assistant', content: res.answer, engine: res.engine }]);
    } catch (e) {
      setMessages((m) => m.filter((x) => x.id !== userMsg.id));
      setInput(message);
      push(e.message, 'error');
    } finally {
      setPending(false);
    }
  };

  const clearChat = async () => {
    if (!messages.length) return;
    if (!window.confirm('Clear this conversation? Your uploaded material is not affected.')) return;
    try {
      await api(`/study/history${source ? `?${queryString}` : ''}`, { method: 'DELETE' });
      setMessages([]);
      push('Conversation cleared.', 'success');
    } catch (e) {
      push(e.message, 'error');
    }
  };

  const currentMode = MODES.find((m) => m.id === mode) || MODES[0];
  const noTextMaterial = selected && !selected.has_text;

  return (
    <div className="study-shell" style={{ marginTop: 8 }}>
        <div className="study-top">
          <div className="study-top-row">
            <label htmlFor="study-source" className="small strong" style={{ color: 'var(--ink-2)' }}>Study from</label>
            <select id="study-source" className="input study-select" value={ready ? source : ''} onChange={(e) => { setSource(e.target.value); setMessages([]); }}>
              <option value="">General study help (no material)</option>
              {courses.length ? (
                <optgroup label="Whole course">
                  {courses.map((c) => (
                    <option key={`c${c.id}`} value={`course:${c.id}`}>{c.code} — {c.title} (all files)</option>
                  ))}
                </optgroup>
              ) : null}
              {materials.length ? (
                <optgroup label="Single material">
                  {materials.map((m) => (
                    <option key={`m${m.id}`} value={`material:${m.id}`}>{m.title}{m.has_text ? '' : ' (little readable text)'}</option>
                  ))}
                </optgroup>
              ) : null}
            </select>
            <button type="button" className="btn btn-ghost btn-sm" onClick={clearChat} disabled={!messages.length || pending}><Icon name="trash" size={15} /> Clear chat</button>
          </div>
          <div className="chips" role="tablist" aria-label="Study mode">
            {MODES.map((m) => (
              <button key={m.id} type="button" className={cls('chip', mode === m.id && 'active')} onClick={() => setMode(m.id)}>
                <Icon name={m.icon} size={15} /> {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="study-chat" ref={chatRef}>
          {historyLoading ? (
            <div className="page-loader" style={{ padding: 10 }}><Spinner size={20} /> Loading conversation…</div>
          ) : null}
          {!historyLoading && !messages.length ? (
            <div className="study-empty">
              <div className="empty-icon"><Icon name="sparkles" size={26} /></div>
              <h3>How can I help you study{selected ? ` "${selected.title}"` : ''}?</h3>
              <p>
                {selected
                  ? 'Pick a mode above or try one of these. I answer from this material first.'
                  : !ai?.available
                    ? 'Choose a material above and ask me to explain, summarise, break down a process or make practice questions.'
                    : 'Choose a material above for answers grounded in your notes, or ask any general study question.'}
              </p>
              {noTextMaterial ? (
                <div className="alert alert-warn" style={{ textAlign: 'left' }}>
                  <Icon name="alert" size={18} />
                  <div>We could not read enough text from this file. Use a text-based PDF, DOCX or PPTX file, or upload a TXT file with your notes.</div>
                </div>
              ) : null}
              <div className="suggest-grid">
                {SUGGESTIONS.map((s) => (
                  <button key={s.mode + s.title} type="button" className="suggest" onClick={() => { setMode(s.mode); send(s.mode, s.message); }} disabled={pending}>
                    <Icon name={s.icon} size={18} />
                    <div>
                      <strong>{s.title}</strong>
                      <span>{s.text}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {messages.map((m) =>
            m.role === 'user' ? (
              <div className="msg user" key={m.id}>
                <div className="msg-bubble">{(m.content || '').split('\n').map((line, i) => <React.Fragment key={i}>{line}<br /></React.Fragment>)}</div>
              </div>
            ) : (
              <div className="msg" key={m.id}>
                <div className="msg-avatar"><Icon name="sparkles" size={17} /></div>
                <div className="msg-bubble">
                  <Markdown text={m.content} />
                  <div className="msg-engine">
                    <Icon name={m.engine === 'ai' ? 'ai' : 'sparkles'} size={13} />
                    {m.engine === 'ai' ? 'AI answer · Study Mate' : 'Built-in study engine · from your material'}
                  </div>
                </div>
              </div>
            )
          )}

          {pending ? (
            <div className="msg">
              <div className="msg-avatar"><Icon name="sparkles" size={17} /></div>
              <div className="msg-bubble">
                <span className="typing"><i /><i /><i /></span>
                <div className="msg-engine">Study Mate is thinking…</div>
              </div>
            </div>
          ) : null}
        </div>

        <form className="study-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <textarea
            ref={taRef}
            className="input"
            value={input}
            rows={1}
            placeholder={currentMode.placeholder}
            onChange={(e) => { setInput(e.target.value); autosize(); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !isCoarsePointer()) {
                e.preventDefault();
                send();
              }
            }}
            aria-label="Your question"
          />
          <button type="submit" className="btn btn-primary" disabled={pending} aria-label="Send message">
            {pending ? <Spinner size={18} /> : <Icon name="send" size={18} />}
          </button>
        </form>
    </div>
  );
}
