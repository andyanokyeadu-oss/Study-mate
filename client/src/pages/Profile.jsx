import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, formatBytes, formatDate } from '../api.js';
import { Icon } from '../components/Icons.jsx';
import { Alert, Field, Spinner } from '../components/UI.jsx';
import { providerLabel } from '../api.js';
import { useAuth, useToast } from '../App.jsx';

const LEVELS = ['Year 1', 'Year 2', 'Year 3', 'Year 4', 'Year 5', 'Postgraduate', 'Other'];

const SERVICE_PRESETS = {
  openai: { label: 'OpenAI (paid key)', provider: 'openai', base_url: '', model: '', key_placeholder: 'sk-…' },
  anthropic: { label: 'Anthropic Claude (paid key)', provider: 'anthropic', base_url: '', model: '', key_placeholder: 'sk-ant-…' },
  gemini: {
    label: 'Google Gemini (free key)',
    provider: 'openai',
    base_url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
    key_placeholder: 'AIza…',
    key_url: 'https://aistudio.google.com/app/apikey',
    hint: 'Get a free key at aistudio.google.com/app/apikey.'
  },
  groq: {
    label: 'Groq (free key)',
    provider: 'openai',
    base_url: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    key_placeholder: 'gsk_…',
    key_url: 'https://console.groq.com/keys',
    hint: 'Get a free key at console.groq.com/keys.'
  },
  openrouter: {
    label: 'OpenRouter (free models)',
    provider: 'openai',
    base_url: 'https://openrouter.ai/api/v1',
    model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    key_placeholder: 'sk-or-…',
    key_url: 'https://openrouter.ai/keys',
    hint: 'Get a free key at openrouter.ai/keys.'
  }
};

export default function Profile() {
  const { user, ai, setUser, setAi, logout } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();

  const [form, setForm] = useState({ name: '', university: '', programme: '', level: 'Year 1' });
  const [pw, setPw] = useState({ current_password: '', new_password: '', confirm: '' });
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPw, setSavingPw] = useState(false);
  const [info, setInfo] = useState(null);
  const [aiSettings, setAiSettings] = useState(null);
  const [aiForm, setAiForm] = useState({ preset: 'openai', provider: 'openai', api_key: '', base_url: '', model: '' });
  const [aiError, setAiError] = useState('');
  const [aiTest, setAiTest] = useState(null);
  const [savingAi, setSavingAi] = useState(false);
  const [removingAi, setRemovingAi] = useState(false);

  useEffect(() => {
    if (user) setForm({ name: user.name || '', university: user.university || '', programme: user.programme || '', level: user.level || 'Year 1' });
  }, [user]);

  useEffect(() => {
    api('/ai/settings')
      .then((d) => {
        setAiSettings(d.settings);
        const match = Object.entries(SERVICE_PRESETS).find(
          ([, p]) => p.provider === d.settings.provider && p.base_url === d.settings.base_url && p.model === d.settings.model
        );
        setAiForm((f) => ({
          ...f,
          preset: match ? match[0] : d.settings.provider === 'anthropic' ? 'anthropic' : 'openai',
          provider: d.settings.provider,
          base_url: d.settings.base_url,
          model: d.settings.model
        }));
      })
      .catch(() => {});
  }, []);

  const saveAiKey = async (e) => {
    e.preventDefault();
    setAiError('');
    setAiTest(null);
    const key = aiForm.api_key.trim();
    if (!key && !aiSettings?.configured) {
      setAiError('Paste your API key first.');
      return;
    }
    setSavingAi(true);
    try {
      const preset = SERVICE_PRESETS[aiForm.preset] || SERVICE_PRESETS.openai;
      const body = {
        provider: preset.provider,
        base_url: aiForm.base_url.trim() || preset.base_url,
        model: aiForm.model.trim() || preset.model
      };
      if (key) body.api_key = key;
      const res = await api('/ai/settings', { method: 'PUT', body });
      setAiSettings(res.settings);
      setAi(res.ai);
      setAiForm((f) => ({ ...f, api_key: '' }));
      setAiTest(res.test);
      if (res.test?.ok) push('AI key saved and tested. Full AI is now on.', 'success');
      else push('Key saved, but the test call failed. Read the message below.', 'error');
    } catch (err) {
      setAiError(err.message);
    } finally {
      setSavingAi(false);
    }
  };

  const removeAiKey = async () => {
    if (!window.confirm('Remove your saved AI key? Study Mate will use the free AI or the built-in engine instead.')) return;
    setRemovingAi(true);
    setAiError('');
    setAiTest(null);
    try {
      const res = await api('/ai/settings', { method: 'DELETE' });
      setAiSettings(res.settings);
      setAi(res.ai);
      push('AI key removed.', 'success');
    } catch (err) {
      setAiError(err.message);
    } finally {
      setRemovingAi(false);
    }
  };

  const loadInfo = useCallback(() => {
    Promise.all([api('/materials'), api('/analytics/summary')])
      .then(([m, s]) => setInfo({ storage: m.storage, counts: s.counts }))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadInfo();
  }, [loadInfo]);

  const saveProfile = async (e) => {
    e.preventDefault();
    if (form.name.trim().length < 2) return push('Enter your full name.', 'error');
    setSavingProfile(true);
    try {
      const res = await api('/auth/profile', { method: 'PATCH', body: form });
      setUser(res.user);
      push('Profile updated.', 'success');
    } catch (err) {
      push(err.message, 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const savePassword = async (e) => {
    e.preventDefault();
    if (pw.new_password.length < 6) return push('Your new password must have at least 6 characters.', 'error');
    if (pw.new_password !== pw.confirm) return push('The two new passwords do not match.', 'error');
    setSavingPw(true);
    try {
      await api('/auth/profile', { method: 'PATCH', body: { current_password: pw.current_password, new_password: pw.new_password } });
      setPw({ current_password: '', new_password: '', confirm: '' });
      push('Password changed.', 'success');
    } catch (err) {
      push(err.message, 'error');
    } finally {
      setSavingPw(false);
    }
  };

  const onLogout = async () => {
    await logout();
    push('You have been logged out.', 'success');
    navigate('/');
  };

  const initials = (user?.name || 'S').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Profile</h2>
          <p>Manage your student details, password and Study Mate settings.</p>
        </div>
      </div>

      <div className="profile-grid">
        <div className="col">
          <div className="card">
            <div className="card-head">
              <div>
                <h2>Student details</h2>
                <div className="card-sub">Shown in your dashboard greeting and on your profile.</div>
              </div>
              <div className="avatar" style={{ width: 48, height: 48, fontSize: '0.95rem' }}>{initials}</div>
            </div>
            <form onSubmit={saveProfile} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="form-grid">
                <Field label="Full name">
                  <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                </Field>
                <Field label="Email address" hint="Your email is used to log in.">
                  <input className="input" value={user?.email || ''} disabled />
                </Field>
                <Field label="University">
                  <input className="input" value={form.university} onChange={(e) => setForm({ ...form, university: e.target.value })} placeholder="e.g. University of Ghana" />
                </Field>
                <Field label="Programme">
                  <input className="input" value={form.programme} onChange={(e) => setForm({ ...form, programme: e.target.value })} placeholder="e.g. BSc Biology" />
                </Field>
                <Field label="Level">
                  <select className="input" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })}>
                    {LEVELS.map((l) => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="form-row">
                <span className="small muted">Member since {formatDate(user?.created_at)}</span>
                <button type="submit" className="btn btn-primary" disabled={savingProfile}>
                  {savingProfile ? <Spinner size={17} /> : <Icon name="check" size={17} />} Save profile
                </button>
              </div>
            </form>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h2>Change password</h2>
                <div className="card-sub">Use at least 6 characters.</div>
              </div>
            </div>
            <form onSubmit={savePassword} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="form-grid">
                <div className="span-2">
                  <Field label="Current password">
                    <input className="input" type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} required />
                  </Field>
                </div>
                <Field label="New password">
                  <input className="input" type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} required />
                </Field>
                <Field label="Repeat new password">
                  <input className="input" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} required />
                </Field>
              </div>
              <div className="form-row">
                <span />
                <button type="submit" className="btn btn-outline" disabled={savingPw}>
                  {savingPw ? <Spinner size={17} /> : <Icon name="lock" size={17} />} Update password
                </button>
              </div>
            </form>
          </div>
        </div>

        <div className="col">
          <div className="card">
            <h2 style={{ fontSize: '1.02rem', marginBottom: 10 }}>Your account</h2>
            {info ? (
              <>
                <div className="info-row"><span>Study materials</span><strong>{info.counts.materials}</strong></div>
                <div className="info-row"><span>Courses registered</span><strong>{info.counts.courses}</strong></div>
                <div className="info-row"><span>Quizzes created</span><strong>{info.counts.quizzes}</strong></div>
                <div className="info-row"><span>Quizzes completed</span><strong>{info.counts.attempts}</strong></div>
                <div className="info-row"><span>Storage used</span><strong>{formatBytes(info.storage.used)} / {formatBytes(info.storage.limit)}</strong></div>
              </>
            ) : (
              <p className="small muted">Loading account details…</p>
            )}
          </div>

          <div className="card">
            <h2 style={{ fontSize: '1.02rem', marginBottom: 4 }}>Study engine</h2>
            <div className="card-sub" style={{ marginBottom: 12 }}>How Study Hub and quiz questions are made.</div>
            <div className="insight" style={ai?.available ? undefined : { background: 'linear-gradient(135deg,#fffaeb,#fff7ed)' }}>
              <Icon name={ai?.available ? 'ai' : 'sparkles'} size={20} />
              <div>
                <strong>{providerLabel(ai)}</strong>
                <p>
                  {ai?.available
                    ? ai.source === 'user'
                      ? 'Your own AI key is active. The Study Hub, the quiz builder and theory marking use it.'
                      : ai.source === 'free'
                      ? 'Free AI is on. It needs no key and has a small daily free limit. If the limit is reached, the built-in study engine answers instead. Add your own free key below for higher limits.'
                      : 'Full AI is switched on with the server key. The Study Hub writes custom explanations and the quiz builder writes new exam-style questions from your material.'
                    : 'The built-in study engine is active. It works from your uploaded material: it finds key sentences, builds summaries, explanations and questions. No data leaves this server.'}
                </p>
              </div>
            </div>

            <div className="ai-key-box">
              <div className="ai-key-head">
                <strong>{aiSettings?.configured ? 'Your AI key' : 'Add your AI key'}</strong>
                {aiSettings?.configured ? (
                  <span className="badge badge-good"><Icon name="check" size={12} /> Saved {aiSettings.key_hint}</span>
                ) : null}
              </div>
              <p className="small muted">
                Study Mate works without a key with the free AI. You can also add your own key. Pick a free-key service below, or use OpenAI, Anthropic or another OpenAI-compatible service. The key stays on this server and is never shown again.
              </p>
              {aiError ? <div className="form-error">{aiError}</div> : null}
              {aiTest && !aiTest.ok ? <div className="form-error">Key saved, but the test failed: {aiTest.error}</div> : null}
              <form onSubmit={saveAiKey} className="ai-key-form">
                <Field label="Service">
                  <select
                    className="input"
                    value={aiForm.preset}
                    disabled={savingAi}
                    onChange={(e) => {
                      const value = e.target.value;
                      const p = SERVICE_PRESETS[value] || SERVICE_PRESETS.openai;
                      setAiError('');
                      setAiTest(null);
                      setAiForm((f) => ({ ...f, preset: value, base_url: p.base_url, model: p.model, api_key: '' }));
                    }}
                  >
                    {Object.entries(SERVICE_PRESETS).map(([key, p]) => (
                      <option key={key} value={key}>{p.label}</option>
                    ))}
                  </select>
                </Field>
                {SERVICE_PRESETS[aiForm.preset]?.hint ? (
                  <p className="small muted" style={{ marginTop: -6, marginBottom: 10 }}>
                    {SERVICE_PRESETS[aiForm.preset].hint}{' '}
                    <a href={SERVICE_PRESETS[aiForm.preset].key_url} target="_blank" rel="noreferrer">Open the key page</a>
                  </p>
                ) : null}
                <Field
                  label="API key"
                  hint={aiSettings?.configured ? `A key is saved (${aiSettings.key_hint}). Paste a new key to replace it.` : 'Paste the full key from your AI service account.'}
                >
                  <input
                    className="input"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={aiForm.api_key}
                    disabled={savingAi}
                    onChange={(e) => setAiForm({ ...aiForm, api_key: e.target.value })}
                    placeholder={SERVICE_PRESETS[aiForm.preset]?.key_placeholder || 'sk-…'}
                  />
                </Field>
                {aiForm.provider !== 'anthropic' ? (
                  <Field label="Base URL (optional)" hint="Keep the default for OpenAI. Change it for another OpenAI-compatible service.">
                    <input
                      className="input"
                      value={aiForm.base_url}
                      disabled={savingAi}
                      onChange={(e) => setAiForm({ ...aiForm, base_url: e.target.value })}
                      placeholder={aiSettings?.default_base_url || 'https://api.openai.com/v1'}
                    />
                  </Field>
                ) : null}
                <Field label="Model (optional)" hint="Leave empty to use the default model for the service.">
                  <input
                    className="input"
                    value={aiForm.model}
                    disabled={savingAi}
                    onChange={(e) => setAiForm({ ...aiForm, model: e.target.value })}
                    placeholder={aiSettings?.default_model?.[aiForm.provider] || ''}
                  />
                </Field>
                <div className="form-row">
                  {aiSettings?.configured ? (
                    <button type="button" className="btn btn-danger btn-sm" onClick={removeAiKey} disabled={savingAi || removingAi}>
                      {removingAi ? <Spinner size={15} /> : <Icon name="trash" size={15} />} Remove key
                    </button>
                  ) : (
                    <span />
                  )}
                  <button type="submit" className="btn btn-primary" disabled={savingAi || removingAi}>
                    {savingAi ? <Spinner size={17} /> : <Icon name="ai" size={17} />} {savingAi ? 'Testing key…' : 'Save key'}
                  </button>
                </div>
              </form>
            </div>
          </div>

          <div className="card">
            <h2 style={{ fontSize: '1.02rem', marginBottom: 6 }}>Session</h2>
            <p className="small muted" style={{ marginBottom: 12 }}>Log out on this device. Your files and results stay safe.</p>
            <button type="button" className="btn btn-danger btn-block" onClick={onLogout}><Icon name="logout" size={17} /> Log out</button>
          </div>
        </div>
      </div>

      <div style={{ marginTop: 18 }}>
        <Alert tone="info" icon="lock">Your files are private. Study Mate only shows them to your account, and other students cannot open your link or your results.</Alert>
      </div>
    </>
  );
}
