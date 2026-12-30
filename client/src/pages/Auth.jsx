import React, { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Icon, LogoMark } from '../components/Icons.jsx';
import { Spinner } from '../components/UI.jsx';
import { useAuth, useToast } from '../App.jsx';

const SIDE_POINTS = [
  'Upload slides, PDFs and notes to private storage',
  'Ask the Study Hub to explain or summarise anything',
  'Generate quizzes with your own timer rules',
  'Follow your progress with clear charts'
];

function AuthShell({ children }) {
  return (
    <div className="auth-wrap">
      <aside className="auth-side">
        <Link to="/" className="brand">
          <LogoMark size={40} />
          <span>Study Mate</span>
        </Link>
        <div>
          <h2>Your courses, notes and practice in one calm place.</h2>
          <p>Study Mate helps you understand your material, test yourself and keep track of your progress through the semester.</p>
          <ul className="auth-list">
            {SIDE_POINTS.map((p) => (
              <li key={p}><Icon name="check" size={17} /> {p}</li>
            ))}
          </ul>
        </div>
        <p className="quote">“Study while others are sleeping; work while others are loafing.” Study Mate keeps that work organised.</p>
      </aside>
      <main className="auth-main">
        <div className="auth-card">
          <Link to="/" className="auth-mobile-brand">
            <LogoMark size={34} /> Study Mate
          </Link>
          {children}
        </div>
      </main>
    </div>
  );
}

export function LoginPage() {
  const { user, login } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/dashboard" replace />;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await api('/auth/login', { method: 'POST', body: form });
      login(data);
      push(`Welcome back, ${data.user.name.split(' ')[0]}!`, 'success');
      navigate(location.state?.from || '/dashboard', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <Link to="/" className="auth-back"><Icon name="chevronLeft" size={16} /> Back to home</Link>
      <h1>Welcome back</h1>
      <p className="sub">Log in to continue your study plan.</p>
      <form className="auth-form" onSubmit={submit}>
        {error ? <div className="form-error">{error}</div> : null}
        <label className="field">
          <span className="field-label">Email address</span>
          <input className="input" type="email" autoComplete="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@university.edu" />
        </label>
        <label className="field">
          <span className="field-label">Password</span>
          <input className="input" type="password" autoComplete="current-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Your password" />
        </label>
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy}>
          {busy ? <Spinner size={18} /> : null} {busy ? 'Logging in…' : 'Log in'}
        </button>
      </form>
      <p className="auth-alt">New to Study Mate? <Link to="/register">Create a free account</Link></p>
    </AuthShell>
  );
}

const LEVELS = ['Year 1', 'Year 2', 'Year 3', 'Year 4', 'Year 5', 'Postgraduate', 'Other'];

export function RegisterPage() {
  const { user, login } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '', university: '', programme: '', level: 'Year 1' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/dashboard" replace />;

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (form.password.length < 6) {
      setError('Your password must have at least 6 characters.');
      return;
    }
    setBusy(true);
    try {
      const data = await api('/auth/register', { method: 'POST', body: form });
      login(data);
      push('Your Study Mate account is ready!', 'success');
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <Link to="/" className="auth-back"><Icon name="chevronLeft" size={16} /> Back to home</Link>
      <h1>Create your account</h1>
      <p className="sub">Join Study Mate and start organising your semester today.</p>
      <form className="auth-form" onSubmit={submit}>
        {error ? <div className="form-error">{error}</div> : null}
        <label className="field">
          <span className="field-label">Full name</span>
          <input className="input" required value={form.name} onChange={set('name')} placeholder="e.g. Ama Mensah" autoComplete="name" />
        </label>
        <label className="field">
          <span className="field-label">Email address</span>
          <input className="input" type="email" required value={form.email} onChange={set('email')} placeholder="you@university.edu" autoComplete="email" />
        </label>
        <label className="field">
          <span className="field-label">Password</span>
          <input className="input" type="password" required value={form.password} onChange={set('password')} placeholder="At least 6 characters" autoComplete="new-password" />
        </label>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">University <span className="muted">(optional)</span></span>
            <input className="input" value={form.university} onChange={set('university')} placeholder="e.g. University of Ghana" />
          </label>
          <label className="field">
            <span className="field-label">Programme <span className="muted">(optional)</span></span>
            <input className="input" value={form.programme} onChange={set('programme')} placeholder="e.g. BSc Biology" />
          </label>
          <label className="field span-2">
            <span className="field-label">Level</span>
            <select className="input" value={form.level} onChange={set('level')}>
              {LEVELS.map((l) => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
          </label>
        </div>
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy}>
          {busy ? <Spinner size={18} /> : null} {busy ? 'Creating your account…' : 'Create my account'}
        </button>
      </form>
      <p className="auth-alt">Already have an account? <Link to="/login">Log in</Link></p>
    </AuthShell>
  );
}
