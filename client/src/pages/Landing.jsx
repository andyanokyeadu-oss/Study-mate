import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Icon, LogoMark } from '../components/Icons.jsx';
import { useAuth } from '../App.jsx';

const FEATURES = [
  { icon: 'user', title: 'Your own student account', text: 'Register with your email and keep a personal profile with your university, programme and level.' },
  { icon: 'book', title: 'Semesters and courses', text: 'Register each semester and its courses. Every file, note and quiz stays linked to the right course.' },
  { icon: 'folder', title: 'Private file storage', text: 'Upload lecture slides, PDFs, Word notes and text files. Your files are private to your account.' },
  { icon: 'sparkles', title: 'AI Study Hub', text: 'Ask questions about your notes. Get clear explanations, summaries, step-by-step help and practice questions.' },
  { icon: 'clipboard', title: 'Smart quiz builder', text: 'Turn any material into MCQs, fill-in-the-blank, numerical and theory questions at your chosen level.' },
  { icon: 'timer', title: 'Timed practice', text: 'Set a timer for each question or for the whole quiz. When a question timer ends, the quiz moves on and locks it.' },
  { icon: 'check', title: 'Automatic marking', text: 'Multiple choice, fill-in and numerical answers are marked at once. Theory answers get a score and feedback.' },
  { icon: 'chart', title: 'Progress charts', text: 'See your score trend, your best courses and the question types where you need more practice.' },
  { icon: 'graduation', title: 'Works everywhere', text: 'Built for Android phones, tablets and computers. Your data stays in one place, ready for the next semester.' }
];

const STEPS = [
  { title: 'Create your account', text: 'Add your name, email, university and programme. It takes less than a minute.' },
  { title: 'Add courses and upload notes', text: 'Register your semester, add your courses, then upload slides, PDFs or typed notes.' },
  { title: 'Study, test yourself, improve', text: 'Ask the Study Hub, generate a quiz with your timer settings, then follow your progress charts.' }
];

export default function Landing() {
  const { user } = useAuth();
  if (user) return <Navigate to="/dashboard" replace />;
  return (
    <div className="landing">
      <header className="lnav">
        <Link to="/" className="brand">
          <LogoMark size={38} />
          <strong>Study Mate</strong>
        </Link>
        <nav className="lnav-links">
          <Link to="/login" className="btn btn-ghost">Log in</Link>
          <Link to="/register" className="btn btn-primary">Get started free</Link>
        </nav>
      </header>

      <section className="hero">
        <div>
          <span className="hero-eyebrow"><Icon name="sparkles" size={15} /> Your long-term academic companion</span>
          <h1>Study smarter. <span>Walk into every exam ready.</span></h1>
          <p className="lead">
            Study Mate keeps your lecture materials, notes and practice quizzes in one place. Ask the Study Hub to explain hard topics, generate timed tests from your own notes, and watch your scores grow.
          </p>
          <div className="hero-cta">
            <Link to="/register" className="btn btn-primary btn-lg">Start studying free <Icon name="arrowRight" size={18} /></Link>
            <Link to="/login" className="btn btn-outline btn-lg">I already have an account</Link>
          </div>
          <div className="hero-points">
            <span><Icon name="check" size={16} /> Private storage for your files</span>
            <span><Icon name="check" size={16} /> Works on phone, tablet and computer</span>
            <span><Icon name="check" size={16} /> Built for every semester</span>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="hero-blob" />
          <div className="fcard fcard-main">
            <div className="fcard-row">
              <div className="fcard-ico"><Icon name="sparkles" size={19} /></div>
              <div>
                <div className="fcard-title">Study Hub</div>
                <div className="fcard-sub">BIO 101 · Lecture 4 slides</div>
              </div>
            </div>
            <div className="fcard-bubble me">Explain the Calvin cycle in simple words, step by step.</div>
            <div className="fcard-bubble">
              <strong>1. Carbon fixation.</strong> An enzyme joins carbon dioxide to a five-carbon sugar. <strong>2. Reduction.</strong> Energy from ATP and NADPH turns the sugar into glucose.
            </div>
            <div className="fcard-row" style={{ marginTop: 'auto', paddingTop: 6 }}>
              <span className="badge badge-brand"><Icon name="clipboard" size={12} /> 10 questions ready</span>
              <span className="badge badge-good"><Icon name="timer" size={12} /> 45s per question</span>
            </div>
          </div>
          <div className="fcard fcard-float fcard-quiz">
            <span className="badge badge-ai">MCQ · Numerical · Theory</span>
          </div>
          <div className="fcard fcard-float fcard-score">
            <span className="score-chip score-good">86%</span>
            <div>
              <div className="fcard-title">Last quiz</div>
              <div className="fcard-sub">Up 12% this week</div>
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="features">
        <div className="section-head">
          <span className="kicker">Everything in one place</span>
          <h2>One calm place for your whole semester</h2>
          <p>From the first lecture to the final exam, Study Mate keeps your materials, practice and progress together.</p>
        </div>
        <div className="features">
          {FEATURES.map((f) => (
            <div className="feature" key={f.title}>
              <div className="feature-ico"><Icon name={f.icon} size={22} /></div>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section" style={{ paddingTop: 10 }}>
        <div className="section-head">
          <span className="kicker">How it works</span>
          <h2>Three simple steps to better results</h2>
        </div>
        <div className="steps">
          {STEPS.map((s, i) => (
            <div className="step-card" key={s.title}>
              <div className="step-num">{i + 1}</div>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="cta-band">
        <div>
          <h2>Ready for a better study routine?</h2>
          <p>Create your free account and turn your lecture notes into practice tests today.</p>
        </div>
        <Link to="/register" className="btn btn-white btn-lg">Create my account <Icon name="arrowRight" size={18} /></Link>
      </section>

      <footer className="lfoot">
        <strong>Study Mate</strong> — a long-term academic companion for university students. Built to grow with every semester.
      </footer>
    </div>
  );
}
