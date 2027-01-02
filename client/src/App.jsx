import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserRouter, Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, cls, providerLabel } from './api.js';
import { Icon, LogoMark } from './components/Icons.jsx';
import { PageLoader, Spinner } from './components/UI.jsx';
import Landing from './pages/Landing.jsx';
import { LoginPage, RegisterPage } from './pages/Auth.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Courses from './pages/Courses.jsx';
import Materials from './pages/Materials.jsx';
import StudyHub from './pages/StudyHub.jsx';
import { QuizzesPage, QuizDetailPage } from './pages/Quizzes.jsx';
import QuizPlayer from './pages/QuizPlayer.jsx';
import QuizResult from './pages/QuizResult.jsx';
import Review from './pages/Review.jsx';
import Progress from './pages/Progress.jsx';
import Profile from './pages/Profile.jsx';

const AuthContext = createContext(null);
const ToastContext = createContext(null);

export function useAuth() {
  return useContext(AuthContext);
}
export function useToast() {
  return useContext(ToastContext);
}

function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const counter = useRef(0);
  const push = useCallback((message, tone = 'info') => {
    const id = ++counter.current;
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cls('toast', `toast-${t.tone}`)}>
            <span>{t.message}</span>
            <button type="button" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))} aria-label="Dismiss">
              <Icon name="x" size={15} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function AuthProvider({ children }) {
  const [user, setUser] = useState(undefined);
  const [ai, setAi] = useState(null);

  useEffect(() => {
    let alive = true;
    api('/auth/me')
      .then((d) => {
        if (!alive) return;
        setUser(d.user);
        setAi(d.ai);
      })
      .catch(() => {
        if (alive) setUser(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  const login = useCallback((data) => {
    setUser(data.user);
    if (data.ai) setAi(data.ai);
  }, []);
  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST', body: {} });
    } catch {
      /* ignore */
    }
    setUser(null);
  }, []);
  const refresh = useCallback(async () => {
    try {
      const d = await api('/auth/me');
      setUser(d.user);
      setAi(d.ai);
    } catch {
      setUser(null);
    }
  }, []);

  const value = useMemo(() => ({ user, ai, login, logout, refresh, setUser, setAi }), [user, ai, login, logout, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

const NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: 'home' },
  { to: '/courses', label: 'Courses & semesters', icon: 'book' },
  { to: '/materials', label: 'My materials', icon: 'folder' },
  { to: '/study', label: 'Study Hub', icon: 'sparkles' },
  { to: '/quizzes', label: 'Quizzes', icon: 'clipboard' },
  { to: '/review', label: 'Review queue', icon: 'refresh' },
  { to: '/progress', label: 'Progress', icon: 'chart' },
  { to: '/profile', label: 'Profile', icon: 'user' }
];

const BOTTOM_NAV = [
  { to: '/dashboard', label: 'Home', icon: 'home' },
  { to: '/materials', label: 'Files', icon: 'folder' },
  { to: '/study', label: 'Study', icon: 'sparkles' },
  { to: '/quizzes', label: 'Quizzes', icon: 'clipboard' },
  { to: '/progress', label: 'Progress', icon: 'chart' }
];

const PAGE_TITLES = [
  ['/dashboard', 'Dashboard'],
  ['/courses', 'Courses & semesters'],
  ['/materials', 'My materials'],
  ['/study', 'Study Hub'],
  ['/quizzes', 'Quizzes'],
  ['/review', 'Review queue'],
  ['/progress', 'Progress'],
  ['/profile', 'Profile']
];

function initials(name) {
  return String(name || 'S')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

function Layout() {
  const { user, ai, logout } = useAuth();
  const { push } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  const title = (PAGE_TITLES.find(([p]) => location.pathname.startsWith(p)) || [null, 'Study Mate'])[1];

  const onLogout = async () => {
    await logout();
    push('You have been logged out. See you soon!', 'success');
    navigate('/');
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <Link to="/dashboard" className="brand">
          <LogoMark size={38} />
          <div>
            <strong>Study Mate</strong>
            <span>Academic companion</span>
          </div>
        </Link>
        <nav className="side-nav" aria-label="Main navigation">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} className={({ isActive }) => cls('side-link', isActive && 'active')}>
              <Icon name={n.icon} size={19} />
              <span>{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="side-foot">
          <div className="side-tip">
            <Icon name={ai?.available ? 'ai' : 'sparkles'} size={18} />
            <div>
              <strong>{providerLabel(ai)}</strong>
              <span>{ai?.available ? 'Full AI answers are on' : 'Answers come from your files'}</span>
            </div>
          </div>
          <div className="side-user">
            <Link to="/profile" className="avatar">{initials(user?.name)}</Link>
            <div className="side-user-info">
              <strong>{user?.name}</strong>
              <span>{user?.email}</span>
            </div>
            <button type="button" className="icon-btn" onClick={onLogout} aria-label="Log out" title="Log out">
              <Icon name="logout" size={18} />
            </button>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <Link to="/dashboard" className="topbar-brand">
            <LogoMark size={32} />
            <strong>Study Mate</strong>
          </Link>
          <h1>{title}</h1>
          <span className={cls('pill', ai?.available ? 'pill-ai' : 'pill-builtin')} title={ai?.available ? ai.model : 'No AI key is set. The built-in study engine answers from your materials.'}>
            <Icon name="sparkles" size={14} />
            {ai?.available ? 'AI on' : 'Built-in engine'}
          </span>
          <button type="button" className="avatar avatar-btn" onClick={() => setMenuOpen((v) => !v)} aria-label="Open account menu" aria-expanded={menuOpen}>
            {initials(user?.name)}
          </button>
          {menuOpen ? (
            <>
              <div className="menu-overlay" onClick={() => setMenuOpen(false)} />
              <div className="menu">
                <div className="menu-head">
                  <strong>{user?.name}</strong>
                  <span>{user?.email}</span>
                </div>
                <Link to="/courses" className="menu-item"><Icon name="book" size={17} /> Courses & semesters</Link>
                <Link to="/progress" className="menu-item"><Icon name="chart" size={17} /> Progress</Link>
                <Link to="/profile" className="menu-item"><Icon name="user" size={17} /> Profile</Link>
                <button type="button" className="menu-item menu-item-danger" onClick={onLogout}><Icon name="logout" size={17} /> Log out</button>
              </div>
            </>
          ) : null}
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Mobile navigation">
        {BOTTOM_NAV.map((n) => (
          <NavLink key={n.to} to={n.to} className={({ isActive }) => cls('bottom-link', isActive && 'active')}>
            <Icon name={n.icon} size={21} />
            <span>{n.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

function RequireAuth() {
  const { user } = useAuth();
  const location = useLocation();
  if (user === undefined) {
    return (
      <div className="boot">
        <PageLoader label="Opening Study Mate…" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function NotFound() {
  const { user } = useAuth();
  return (
    <div className="boot">
      <div className="empty">
        <div className="empty-icon"><Icon name="search" size={26} /></div>
        <h3>This page was not found</h3>
        <p>The link may be old or broken.</p>
        <Link to={user ? '/dashboard' : '/'} className="btn btn-primary">Go to {user ? 'dashboard' : 'home'}</Link>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <ScrollToTop />
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route element={<RequireAuth />}>
              <Route element={<Layout />}>
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/courses" element={<Courses />} />
                <Route path="/materials" element={<Materials />} />
                <Route path="/study" element={<StudyHub />} />
                <Route path="/quizzes" element={<QuizzesPage />} />
                <Route path="/quizzes/:id" element={<QuizDetailPage />} />
                <Route path="/progress" element={<Progress />} />
                <Route path="/review" element={<Review />} />
                <Route path="/profile" element={<Profile />} />
              </Route>
              <Route path="/quiz/:attemptId" element={<QuizPlayer />} />
              <Route path="/quiz/:attemptId/result" element={<QuizResult />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
