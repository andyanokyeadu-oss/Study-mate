import React, { useCallback, useEffect, useState } from 'react';
import { api, formatDate } from '../api.js';
import { Icon } from '../components/Icons.jsx';
import { Alert, EmptyState, Field, Modal, PageLoader, Spinner } from '../components/UI.jsx';
import { useToast } from '../App.jsx';

const COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#3b82f6'];

const emptySemester = { name: '', start_date: '', end_date: '', is_active: true };

export default function Courses() {
  const { push } = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [semForm, setSemForm] = useState(null);
  const [courseForm, setCourseForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  const load = useCallback(() => {
    api('/semesters').then(setData).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const apply = (res) => {
    if (res && res.semesters) setData({ semesters: res.semesters, unassigned: res.unassigned || [] });
    else load();
  };

  const saveSemester = async () => {
    setFormError('');
    if (semForm.name.trim().length < 2) return setFormError('Give the semester a name, for example "Year 2 Semester 1".');
    setBusy(true);
    try {
      const res = semForm.id
        ? await api(`/semesters/${semForm.id}`, { method: 'PATCH', body: semForm })
        : await api('/semesters', { method: 'POST', body: semForm });
      apply(res);
      push(semForm.id ? 'Semester updated.' : 'Semester added.', 'success');
      setSemForm(null);
    } catch (e) {
      setFormError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const activate = async (id) => {
    try {
      apply(await api(`/semesters/${id}/activate`, { method: 'POST', body: {} }));
      push('Active semester updated.', 'success');
    } catch (e) {
      push(e.message, 'error');
    }
  };

  const removeSemester = async (sem) => {
    if (!window.confirm(`Delete "${sem.name}"? Its courses will move to "Other courses". Your files and quizzes stay safe.`)) return;
    try {
      apply(await api(`/semesters/${sem.id}`, { method: 'DELETE' }));
      push('Semester deleted.', 'success');
    } catch (e) {
      push(e.message, 'error');
    }
  };

  const saveCourse = async () => {
    setFormError('');
    if (courseForm.code.trim().length < 2) return setFormError('Enter the course code, for example "BIO 101".');
    if (courseForm.title.trim().length < 2) return setFormError('Enter the course title.');
    setBusy(true);
    try {
      const body = { ...courseForm, credits: Number(courseForm.credits) || 0, semester_id: courseForm.semester_id || null };
      const res = courseForm.id
        ? await api(`/courses/${courseForm.id}`, { method: 'PATCH', body })
        : await api('/courses', { method: 'POST', body });
      apply(res);
      push(courseForm.id ? 'Course updated.' : 'Course added to your semester.', 'success');
      setCourseForm(null);
    } catch (e) {
      setFormError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const removeCourse = async (course) => {
    if (!window.confirm(`Remove ${course.code} — ${course.title}? Files and quizzes linked to it will not be deleted.`)) return;
    try {
      apply(await api(`/courses/${course.id}`, { method: 'DELETE' }));
      push('Course removed.', 'success');
    } catch (e) {
      push(e.message, 'error');
    }
  };

  if (error) return <Alert tone="error" icon="alert">{error}</Alert>;
  if (!data) return <PageLoader label="Loading your courses…" />;

  const { semesters, unassigned } = data;
  const totalCourses = semesters.reduce((n, s) => n + s.courses.length, 0) + unassigned.length;

  const openNewCourse = (semesterId) => {
    setFormError('');
    setCourseForm({ id: null, semester_id: semesterId || semesters[0]?.id || '', code: '', title: '', lecturer: '', credits: 3, color: COLORS[totalCourses % COLORS.length] });
  };

  const openEditCourse = (c) => {
    setFormError('');
    setCourseForm({ ...c, credits: c.credits || 0 });
  };

  const courseRow = (c, inSemester) => (
    <div className="course-row" key={c.id}>
      <div className="course-ico" style={{ background: c.color }}>{c.code.slice(0, 3)}</div>
      <div className="info">
        <strong>{c.code} — {c.title}</strong>
        <span>
          {c.lecturer ? `${c.lecturer} · ` : ''}{c.credits ? `${c.credits} credits · ` : ''}{c.material_count} file{c.material_count === 1 ? '' : 's'} · {c.quiz_count} quiz{c.quiz_count === 1 ? '' : 'zes'}
        </span>
      </div>
      <div className="row-actions">
        <button type="button" className="icon-btn" title="Edit course" aria-label="Edit course" onClick={() => openEditCourse({ ...c, semester_id: inSemester ?? c.semester_id })}><Icon name="edit" size={17} /></button>
        <button type="button" className="icon-btn danger" title="Delete course" aria-label="Delete course" onClick={() => removeCourse(c)}><Icon name="trash" size={17} /></button>
      </div>
    </div>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Courses &amp; semesters</h2>
          <p>Organise your academic year. Files and quizzes link to the courses you register here.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-outline" onClick={() => { setFormError(''); setCourseForm({ id: null, semester_id: semesters[0]?.id || '', code: '', title: '', lecturer: '', credits: 3, color: COLORS[totalCourses % COLORS.length] }); }} disabled={!semesters.length}>
            <Icon name="plus" size={17} /> Add course
          </button>
          <button type="button" className="btn btn-primary" onClick={() => { setFormError(''); setSemForm({ ...emptySemester, is_active: semesters.length === 0 }); }}>
            <Icon name="plus" size={17} /> Add semester
          </button>
        </div>
      </div>

      {!semesters.length && !unassigned.length ? (
        <div className="card">
          <EmptyState
            icon="book"
            title="No courses yet"
            text="Start by adding your current semester, then register the courses you are taking."
            action={<button type="button" className="btn btn-primary" onClick={() => { setFormError(''); setSemForm({ ...emptySemester, is_active: true }); }}><Icon name="plus" size={17} /> Add your first semester</button>}
          />
        </div>
      ) : null}

      {semesters.map((sem) => (
        <div className="card sem-card" key={sem.id}>
          <div className="sem-head">
            <div>
              <h3>
                {sem.name}
                {sem.is_active ? <span className="badge badge-good"><Icon name="check" size={12} /> Active</span> : null}
              </h3>
              <div className="sem-dates">
                {sem.start_date || sem.end_date
                  ? `${sem.start_date ? formatDate(sem.start_date) : 'Start not set'} → ${sem.end_date ? formatDate(sem.end_date) : 'End not set'}`
                  : 'No dates set'}{' '}
                · {sem.courses.length} course{sem.courses.length === 1 ? '' : 's'}
              </div>
            </div>
            <div className="wrap">
              {!sem.is_active ? <button type="button" className="btn btn-soft btn-sm" onClick={() => activate(sem.id)}>Make active</button> : null}
              <button type="button" className="btn btn-outline btn-sm" onClick={() => openNewCourse(sem.id)}><Icon name="plus" size={15} /> Add course</button>
              <button type="button" className="icon-btn" aria-label="Edit semester" title="Edit semester" onClick={() => { setFormError(''); setSemForm({ id: sem.id, name: sem.name, start_date: sem.start_date || '', end_date: sem.end_date || '', is_active: !!sem.is_active }); }}><Icon name="edit" size={17} /></button>
              <button type="button" className="icon-btn danger" aria-label="Delete semester" title="Delete semester" onClick={() => removeSemester(sem)}><Icon name="trash" size={17} /></button>
            </div>
          </div>
          {sem.courses.length ? (
            <div className="course-list">{sem.courses.map((c) => courseRow(c, sem.id))}</div>
          ) : (
            <p className="muted small">No courses in this semester yet. Use “Add course” to register one.</p>
          )}
        </div>
      ))}

      {unassigned.length ? (
        <div className="card sem-card">
          <div className="sem-head">
            <div>
              <h3>Other courses</h3>
              <div className="sem-dates">Courses that are not linked to a semester. Edit a course to move it.</div>
            </div>
          </div>
          <div className="course-list">{unassigned.map((c) => courseRow(c, ''))}</div>
        </div>
      ) : null}

      <Modal
        open={!!semForm}
        onClose={() => setSemForm(null)}
        title={semForm?.id ? 'Edit semester' : 'Add a semester'}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setSemForm(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={saveSemester} disabled={busy}>{busy ? <Spinner size={17} /> : null} {semForm?.id ? 'Save changes' : 'Add semester'}</button>
          </>
        }
      >
        {semForm ? (
          <>
            {formError ? <div className="form-error">{formError}</div> : null}
            <Field label="Semester name">
              <input className="input" value={semForm.name} onChange={(e) => setSemForm({ ...semForm, name: e.target.value })} placeholder="e.g. Year 2 Semester 1" autoFocus />
            </Field>
            <div className="form-grid">
              <Field label="Start date (optional)">
                <input className="input" type="date" value={semForm.start_date} onChange={(e) => setSemForm({ ...semForm, start_date: e.target.value })} />
              </Field>
              <Field label="End date (optional)">
                <input className="input" type="date" value={semForm.end_date} onChange={(e) => setSemForm({ ...semForm, end_date: e.target.value })} />
              </Field>
            </div>
            <label className="wrap" style={{ gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={!!semForm.is_active} onChange={(e) => setSemForm({ ...semForm, is_active: e.target.checked })} />
              <span className="small strong">Make this my active semester</span>
            </label>
          </>
        ) : null}
      </Modal>

      <Modal
        open={!!courseForm}
        onClose={() => setCourseForm(null)}
        title={courseForm?.id ? 'Edit course' : 'Register a course'}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setCourseForm(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={saveCourse} disabled={busy}>{busy ? <Spinner size={17} /> : null} {courseForm?.id ? 'Save changes' : 'Add course'}</button>
          </>
        }
      >
        {courseForm ? (
          <>
            {formError ? <div className="form-error">{formError}</div> : null}
            <div className="form-grid">
              <Field label="Course code">
                <input className="input" value={courseForm.code} onChange={(e) => setCourseForm({ ...courseForm, code: e.target.value })} placeholder="e.g. BIO 101" autoFocus />
              </Field>
              <Field label="Credits (optional)">
                <input className="input" type="number" min="0" max="60" value={courseForm.credits} onChange={(e) => setCourseForm({ ...courseForm, credits: e.target.value })} />
              </Field>
              <div className="span-2">
                <Field label="Course title">
                  <input className="input" value={courseForm.title} onChange={(e) => setCourseForm({ ...courseForm, title: e.target.value })} placeholder="e.g. Cell Biology" />
                </Field>
              </div>
              <Field label="Lecturer (optional)">
                <input className="input" value={courseForm.lecturer} onChange={(e) => setCourseForm({ ...courseForm, lecturer: e.target.value })} placeholder="e.g. Dr. Owusu" />
              </Field>
              <Field label="Semester">
                <select className="input" value={courseForm.semester_id || ''} onChange={(e) => setCourseForm({ ...courseForm, semester_id: e.target.value })}>
                  <option value="">Other courses (no semester)</option>
                  {semesters.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Course colour">
              <div className="color-swatches">
                {COLORS.map((c) => (
                  <button type="button" key={c} className={`swatch${courseForm.color === c ? ' active' : ''}`} style={{ background: c }} onClick={() => setCourseForm({ ...courseForm, color: c })} aria-label={`Choose colour ${c}`} />
                ))}
              </div>
            </Field>
          </>
        ) : null}
      </Modal>
    </>
  );
}
