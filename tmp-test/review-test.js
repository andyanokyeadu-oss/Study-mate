// Tests for the spaced review queue: review creation, de-duplication across
// attempts, due listing, mark-done and remove. Uses a temporary DATA_DIR and
// a real server process on a free port.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = '/tmp/sm-review-test';
const PORT = 3897;
const BASE = `http://127.0.0.1:${PORT}`;

let failures = 0;
function check(cond, msg) {
  if (cond) console.log(`  PASS: ${msg}`);
  else {
    failures += 1;
    console.log(`  FAIL: ${msg}`);
  }
}

async function waitForHealth(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return true;
    } catch {
      /* not ready yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

function cookieFrom(res) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || ''];
  for (const c of raw) {
    const m = String(c).match(/sm_session=[^;]+/);
    if (m) return m[0];
  }
  return '';
}

async function api(method, url, { cookie, body } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${url}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* no body */
  }
  return { status: res.status, data, cookie: cookieFrom(res) };
}

async function register(name, email) {
  const r = await api('POST', '/api/auth/register', {
    body: { name, email, password: 'pass1234' }
  });
  if (r.status !== 201) throw new Error(`register failed: ${r.status} ${JSON.stringify(r.data)}`);
  return { cookie: r.cookie, userId: r.data.user.id };
}

async function wrongAttempt(cookie, quizId, questionIds) {
  const start = await api('POST', `/api/quizzes/${quizId}/start`, { cookie });
  if (start.status !== 201 && start.status !== 200) throw new Error(`start failed: ${start.status} ${JSON.stringify(start.data)}`);
  const attemptId = start.data.attempt_id;
  for (const qid of questionIds) {
    await api('POST', `/api/attempts/${attemptId}/answer`, {
      cookie,
      body: { question_id: qid, response: 'Wrong answer', final: true }
    });
  }
  const fin = await api('POST', `/api/attempts/${attemptId}/finish`, { cookie });
  if (fin.status !== 200) throw new Error(`finish failed: ${fin.status} ${JSON.stringify(fin.data)}`);
  return attemptId;
}

async function main() {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, DATA_DIR, PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverLog = '';
  child.stdout.on('data', (d) => (serverLog += d));
  child.stderr.on('data', (d) => (serverLog += d));

  const cleanup = () => {
    try {
      child.kill('SIGTERM');
    } catch {
      /* already stopped */
    }
  };
  process.on('exit', cleanup);

  try {
    const ready = await waitForHealth();
    check(ready, 'test server starts and answers /api/health');
    if (!ready) {
      console.log(serverLog);
      return;
    }

    const userA = await register('Review Tester', 'review-a@example.com');
    const userB = await register('Other Tester', 'review-b@example.com');

    // Seed a quiz with two fill questions for user A.
    const db = new DatabaseSync(path.join(DATA_DIR, 'studymate.db'));
    const now = new Date().toISOString();
    const qz = db
      .prepare("INSERT INTO quizzes (user_id, title, difficulty, mode, timer_mode, engine, created_at) VALUES (?, 'Review Quiz', 'easy', 'standard', 'none', 'builtin', ?)")
      .run(userA.userId, now);
    const quizId = Number(qz.lastInsertRowid);
    const insQ = db.prepare(
      'INSERT INTO questions (quiz_id, idx, type, prompt, answer, answer_key, explanation, points, tolerance, scheme, concept, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insQ.run(quizId, 0, 'fill', 'The capital of France is _____.', 'Paris', '', 'Paris is the capital of France.', 1, 0, '', 'French capitals', 'test');
    insQ.run(quizId, 1, 'fill', 'The capital of Japan is _____.', 'Tokyo', '', 'Tokyo is the capital of Japan.', 1, 0, '', 'Japanese capitals', 'test');
    const questionIds = db.prepare('SELECT id FROM questions WHERE quiz_id = ? ORDER BY idx').all(quizId).map((r) => r.id);

    console.log('=== 1. Review creation ===');
    const attempt1 = await wrongAttempt(userA.cookie, quizId, questionIds);
    let all = await api('GET', '/api/review/all', { cookie: userA.cookie });
    check(all.status === 200 && all.data.items.length === 2, `first wrong attempt creates 2 review items (got ${all.data.items.length})`);
    const paris = all.data.items.find((i) => /France/.test(i.prompt));
    check(!!paris, 'review item keeps the question prompt');
    check(paris && paris.correct_answer === 'Paris', 'review item keeps the correct answer');
    check(paris && paris.concept === 'French capitals', 'review item keeps the concept label');
    check(paris && paris.explanation.length > 0, 'review item keeps the explanation');
    check(paris && paris.attempt_id === attempt1, 'review item records the attempt');
    check(paris && paris.interval_days === 1, 'new review item starts with a 1-day interval');
    const msUntilDue = paris ? new Date(paris.next_review_at).getTime() - Date.now() : 0;
    check(msUntilDue > 23 * 60 * 60 * 1000 && msUntilDue <= 24 * 60 * 60 * 1000 + 5000, 'new review item is due in about 1 day');
    let due = await api('GET', '/api/review', { cookie: userA.cookie });
    check(due.status === 200 && due.data.items.length === 0, 'new review items are not due yet');

    console.log('=== 2. Duplicate prevention across attempts ===');
    const attempt2 = await wrongAttempt(userA.cookie, quizId, questionIds);
    all = await api('GET', '/api/review/all', { cookie: userA.cookie });
    check(all.data.items.length === 2, `second wrong attempt does not add duplicates (got ${all.data.items.length})`);
    const parisAfter = all.data.items.find((i) => /France/.test(i.prompt));
    check(parisAfter && parisAfter.attempt_id === attempt2, 'existing review item is refreshed with the latest attempt');
    check(parisAfter && parisAfter.interval_days === 1, 'refreshed review item resets to a 1-day interval');

    // A different user can still have their own item for the same prompt.
    const qzB = db
      .prepare("INSERT INTO quizzes (user_id, title, difficulty, mode, timer_mode, engine, created_at) VALUES (?, 'Review Quiz B', 'easy', 'standard', 'none', 'builtin', ?)")
      .run(userB.userId, now);
    const quizIdB = Number(qzB.lastInsertRowid);
    const qB = Number(
      db
        .prepare(
          'INSERT INTO questions (quiz_id, idx, type, prompt, answer, answer_key, explanation, points, tolerance, scheme, concept, source) VALUES (?, 0, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)'
        )
        .run(quizIdB, 'fill', 'The capital of France is _____.', 'Paris', '', 'Paris is the capital of France.', '', 'French capitals', 'test').lastInsertRowid
    );
    await wrongAttempt(userB.cookie, quizIdB, [qB]);
    const allB = await api('GET', '/api/review/all', { cookie: userB.cookie });
    check(allB.data.items.length === 1, 'another user gets their own review item for the same prompt');
    all = await api('GET', '/api/review/all', { cookie: userA.cookie });
    check(all.data.items.length === 2, 'user A item count is unchanged by user B');

    console.log('=== 3. Mark-done ===');
    // Make the Paris item due now, then check the due list.
    db.prepare("UPDATE review_items SET next_review_at = ? WHERE id = ?").run(new Date(Date.now() - 60000).toISOString(), parisAfter.id);
    due = await api('GET', '/api/review', { cookie: userA.cookie });
    check(due.data.items.length === 1 && due.data.items[0].id === parisAfter.id, 'due list returns the item that is due');

    const done1 = await api('POST', `/api/review/${parisAfter.id}/done`, { cookie: userA.cookie, body: { got_it: true } });
    check(done1.status === 200 && done1.data.ok === true, 'mark-done with got_it true succeeds');
    check(done1.data.interval_days === 3, `got_it true moves 1-day item to 3 days (got ${done1.data.interval_days})`);
    const ms3 = new Date(done1.data.next_review_at).getTime() - Date.now();
    check(ms3 > 3 * 24 * 60 * 60 * 1000 - 5000 && ms3 <= 3 * 24 * 60 * 60 * 1000 + 5000, 'next review time is about 3 days from now');
    let row = db.prepare('SELECT * FROM review_items WHERE id = ?').get(parisAfter.id);
    check(row.review_count === 1 && !!row.last_reviewed_at, 'review_count and last_reviewed_at are updated');
    due = await api('GET', '/api/review', { cookie: userA.cookie });
    check(due.data.items.length === 0, 'item leaves the due list after mark-done');

    // Wrong again: mark-done with got_it false resets to 1 day.
    db.prepare("UPDATE review_items SET next_review_at = ? WHERE id = ?").run(new Date(Date.now() - 60000).toISOString(), parisAfter.id);
    const done2 = await api('POST', `/api/review/${parisAfter.id}/done`, { cookie: userA.cookie, body: { got_it: false } });
    check(done2.status === 200 && done2.data.ok === true, 'mark-done with got_it false succeeds');
    check(done2.data.interval_days === 1, `got_it false resets the interval to 1 day (got ${done2.data.interval_days})`);
    row = db.prepare('SELECT * FROM review_items WHERE id = ?').get(parisAfter.id);
    check(row.review_count === 2, `review_count increments on each review (got ${row.review_count})`);

    // Another user cannot mark or delete this item.
    const otherDone = await api('POST', `/api/review/${parisAfter.id}/done`, { cookie: userB.cookie, body: { got_it: true } });
    check(otherDone.status === 404, `other user cannot mark-done the item (got ${otherDone.status})`);
    const otherDel = await api('DELETE', `/api/review/${parisAfter.id}`, { cookie: userB.cookie });
    check(otherDel.status === 404, `other user cannot delete the item (got ${otherDel.status})`);

    console.log('=== 4. Remove ===');
    const del = await api('DELETE', `/api/review/${parisAfter.id}`, { cookie: userA.cookie });
    check(del.status === 200 && del.data.ok === true, 'delete review item succeeds');
    all = await api('GET', '/api/review/all', { cookie: userA.cookie });
    check(all.data.items.length === 1, `deleted item is gone (got ${all.data.items.length})`);
    db.close();
  } finally {
    cleanup();
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }

  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
