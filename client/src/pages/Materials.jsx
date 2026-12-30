import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, cls, formatBytes, formatDate, KIND_META } from '../api.js';
import { Icon } from '../components/Icons.jsx';
import { Alert, EmptyState, Field, Modal, PageLoader, Spinner } from '../components/UI.jsx';
import { useToast } from '../App.jsx';

const MAX_SIZE = 30 * 1024 * 1024;
const MAX_FILES = 20;

export default function Materials() {
  const { push } = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [materials, setMaterials] = useState(null);
  const [storage, setStorage] = useState({ used: 0, limit: 1 });
  const [courses, setCourses] = useState([]);
  const [q, setQ] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [error, setError] = useState('');
  const [upload, setUpload] = useState(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [uploadError, setUploadError] = useState('');
  const [drag, setDrag] = useState(false);
  const seq = useRef(0);

  const load = useCallback(() => {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set('q', q.trim());
    if (courseFilter) qs.set('course_id', courseFilter);
    api(`/materials${qs.toString() ? `?${qs}` : ''}`)
      .then((d) => {
        setMaterials(d.materials);
        setStorage(d.storage);
        setError('');
      })
      .catch((e) => setError(e.message));
  }, [q, courseFilter]);

  useEffect(() => {
    api('/courses').then((d) => setCourses(d.courses)).catch(() => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(load, q ? 280 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  useEffect(() => {
    if (params.get('upload') === '1') {
      openUpload();
      const next = new URLSearchParams(params);
      next.delete('upload');
      setParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openUpload = () => {
    setUploadError('');
    setProgress(null);
    setUpload({ items: [], course_id: courseFilter || '' });
    setDrag(false);
  };

  const addFiles = (fileList) => {
    const list = Array.from(fileList || []);
    if (!list.length) return;
    const items = [...(upload?.items || [])];
    let tooBig = 0;
    let dup = 0;
    let tooMany = 0;
    let badType = 0;
    for (const file of list) {
      if (!/\.(pdf|pptx|ppt|docx|doc|txt|md|csv|rtf)$/i.test(file.name || '')) {
        badType += 1;
        continue;
      }
      if (file.size > MAX_SIZE) {
        tooBig += 1;
        continue;
      }
      if (items.some((it) => it.file.name === file.name && it.file.size === file.size)) {
        dup += 1;
        continue;
      }
      if (items.length >= MAX_FILES) {
        tooMany += 1;
        continue;
      }
      items.push({ id: ++seq.current, file, title: file.name.replace(/\.[^.]+$/, '').slice(0, 120) });
    }
    setUpload((u) => (u ? { ...u, items } : u));
    const notes = [];
    if (badType) notes.push(`${badType} file${badType === 1 ? ' is' : 's are'} not a supported type. Use PDF, PPTX, PPT, DOCX, DOC, TXT, MD, CSV or RTF.`);
    if (tooBig) notes.push(`${tooBig} file${tooBig === 1 ? ' is' : 's are'} larger than 30 MB and cannot be added.`);
    if (dup) notes.push(`${dup} file${dup === 1 ? ' is' : 's are'} already in the list.`);
    if (tooMany) notes.push(`You can upload up to ${MAX_FILES} files at once.`);
    setUploadError(notes.join(' '));
  };

  const removeItem = (id) => {
    setUpload((u) => (u ? { ...u, items: u.items.filter((it) => it.id !== id) } : u));
  };

  const renameItem = (id, title) => {
    setUpload((u) => (u ? { ...u, items: u.items.map((it) => (it.id === id ? { ...it, title } : it)) } : u));
  };

  const doUpload = async () => {
    const items = upload?.items || [];
    if (!items.length) return setUploadError('Choose at least one file to upload.');
    setBusy(true);
    setUploadError('');
    setProgress({ done: 0, total: items.length });
    const failed = [];
    const warnings = [];
    let saved = 0;
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      setProgress({ done: i, total: items.length });
      try {
        const fd = new FormData();
        fd.append('file', it.file);
        fd.append('title', it.title.trim() || it.file.name);
        if (upload.course_id) fd.append('course_id', upload.course_id);
        const res = await api('/materials', { method: 'POST', form: fd });
        saved += 1;
        if (res.warning) warnings.push(`${it.file.name}: ${res.warning}`);
      } catch (e) {
        failed.push({ ...it, error: e.message });
      }
    }
    setBusy(false);
    setProgress(null);
    if (failed.length) {
      setUpload((u) => (u ? { ...u, items: failed.map(({ id, file, title }) => ({ id, file, title })) } : u));
      setUploadError(`${saved ? `${saved} file${saved === 1 ? '' : 's'} saved. ` : ''}${failed.length} file${failed.length === 1 ? '' : 's'} could not be saved: ${failed[0].error}`);
    } else {
      setUpload(null);
      if (warnings.length) push(warnings[0], 'info');
      else push(saved === 1 ? 'File saved to your private storage.' : `${saved} files saved to your private storage.`, 'success');
    }
    load();
  };

  const remove = async (m) => {
    if (!window.confirm(`Delete "${m.title}" from your storage? This cannot be undone.`)) return;
    try {
      await api(`/materials/${m.id}`, { method: 'DELETE' });
      push('File deleted.', 'success');
      load();
    } catch (e) {
      push(e.message, 'error');
    }
  };

  const usedPct = useMemo(() => Math.min(100, Math.round((storage.used / Math.max(1, storage.limit)) * 100)), [storage]);
  const itemCount = upload?.items?.length || 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h2>My materials</h2>
          <p>Your private library of lecture slides, PDFs and study notes. Only you can open these files.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={openUpload}><Icon name="upload" size={17} /> Add materials</button>
        </div>
      </div>

      <div className="toolbar">
        <div className="search-box">
          <Icon name="search" size={18} />
          <input className="input" placeholder="Search your files…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input" value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)} aria-label="Filter by course">
          <option value="">All courses</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>{c.code} — {c.title}</option>
          ))}
        </select>
        <div className="storage-box" title="Private storage used by your files">
          <div>
            <strong style={{ color: 'var(--ink)' }}>{formatBytes(storage.used)}</strong> of {formatBytes(storage.limit)} used
            <div className="meter" style={{ marginTop: 6 }}><i style={{ width: `${usedPct}%` }} /></div>
          </div>
        </div>
      </div>

      {error ? <Alert tone="error" icon="alert">{error}</Alert> : null}

      {!materials ? (
        <PageLoader label="Opening your library…" />
      ) : !materials.length ? (
        <div className="card">
          <EmptyState
            icon="folder"
            title={q || courseFilter ? 'No files match your search' : 'Your library is empty'}
            text={q || courseFilter ? 'Try a different search or clear the filter.' : 'Add your first lecture slides, PDF or text notes from your device. You can then study them with the Study Hub and turn them into quizzes.'}
            action={<button type="button" className="btn btn-primary" onClick={openUpload}><Icon name="upload" size={17} /> Add materials</button>}
          />
        </div>
      ) : (
        <div className="material-grid">
          {materials.map((m) => {
            const kind = KIND_META[m.kind] || KIND_META.other;
            return (
              <div className="card mat-card" key={m.id}>
                <div className="mat-top">
                  <div className={`mat-ico kind-${m.kind}`}>{kind.label}</div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="mat-title" title={m.title}>{m.title}</div>
                    <div className="mat-sub">{m.original_name}</div>
                  </div>
                </div>
                <div className="mat-meta">
                  <span>{formatDate(m.created_at)}</span>
                  <span>·</span>
                  <span>{formatBytes(m.size)}</span>
                  {m.course_code ? (
                    <>
                      <span>·</span>
                      <span className="badge" style={{ background: `${m.course_color}1a`, color: m.course_color }}>{m.course_code}</span>
                    </>
                  ) : null}
                </div>
                <div className="mat-meta">
                  {m.has_text ? (
                    <span className="badge badge-good"><Icon name="check" size={12} /> Readable · {m.char_count.toLocaleString()} characters</span>
                  ) : (
                    <span className="badge badge-mid"><Icon name="alert" size={12} /> Little readable text</span>
                  )}
                </div>
                <div className="mat-actions">
                  <button type="button" className="btn btn-soft btn-sm" onClick={() => navigate(`/study?material=${m.id}`)}><Icon name="sparkles" size={15} /> Study</button>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate(`/quizzes?new=1&material=${m.id}`)} disabled={!m.has_text}><Icon name="clipboard" size={15} /> Quiz</button>
                  <a className="btn btn-outline btn-sm" href={`/api/materials/${m.id}/file`} target="_blank" rel="noopener noreferrer"><Icon name="eye" size={15} /> Open</a>
                  <button type="button" className="icon-btn danger" onClick={() => remove(m)} aria-label="Delete file" title="Delete file"><Icon name="trash" size={17} /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={!!upload}
        onClose={() => { if (!busy) setUpload(null); }}
        title="Add study materials"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setUpload(null)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={doUpload} disabled={busy || !itemCount}>
              {busy ? <Spinner size={17} /> : <Icon name="upload" size={17} />}{' '}
              {busy && progress
                ? `Saving ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`
                : !itemCount
                  ? 'Save to my library'
                  : itemCount === 1
                    ? 'Save to my library'
                    : `Save ${itemCount} files`}
            </button>
          </>
        }
      >
        {upload ? (
          <>
            {uploadError ? <div className="form-error">{uploadError}</div> : null}
            <div
              className={cls('dropzone', drag && 'drag')}
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}
            >
              <div className="feature-ico" style={{ marginBottom: 4 }}><Icon name="upload" size={21} /></div>
              <strong>Add files from your device</strong>
              <span className="btn btn-primary btn-sm dz-browse"><Icon name="folder" size={16} /> Browse files</span>
              <input
                type="file"
                multiple
                className="dz-input"
                disabled={busy}
                aria-label="Browse files on your device"
                title="Browse files on your device"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <span>Tap here to choose slides, PDFs or notes from your device. You can pick more than one file at a time. Up to {MAX_FILES} files, 30 MB each.</span>
              <span className="dz-alt">On a computer you can also drag and drop files here.</span>
            </div>

            {itemCount ? (
              <div className="pick-list">
                <div className="pick-head">
                  <strong>{itemCount} file{itemCount === 1 ? '' : 's'} ready to upload</strong>
                  <span className="small muted">{formatBytes(upload.items.reduce((n, it) => n + it.file.size, 0))}</span>
                </div>
                {upload.items.map((it) => (
                  <div className="pick-row" key={it.id}>
                    <div className="pick-top">
                      <div className="pick-info">
                        <strong title={it.file.name}>{it.file.name}</strong>
                        <span>{formatBytes(it.file.size)}</span>
                      </div>
                      <button type="button" className="icon-btn danger" onClick={() => removeItem(it.id)} disabled={busy} aria-label={`Remove ${it.file.name}`} title="Remove file">
                        <Icon name="x" size={16} />
                      </button>
                    </div>
                    <input
                      className="input pick-title"
                      value={it.title}
                      disabled={busy}
                      onChange={(e) => renameItem(it.id, e.target.value)}
                      placeholder="Title"
                      aria-label={`Title for ${it.file.name}`}
                    />
                  </div>
                ))}
              </div>
            ) : null}

            <Field label="Course (optional)" hint="Link these files to a course so they appear in the right place.">
              <select className="input" value={upload.course_id} disabled={busy} onChange={(e) => setUpload({ ...upload, course_id: e.target.value })}>
                <option value="">No course</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>{c.code} — {c.title}</option>
                ))}
              </select>
            </Field>
            <Alert tone="info" icon="lock">Files are stored privately. Study Mate reads the text so the Study Hub and quiz builder can work with it.</Alert>
          </>
        ) : null}
      </Modal>
    </>
  );
}
