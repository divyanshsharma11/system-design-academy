import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { loadCurriculum, publicCurriculum, validateCurriculum } from '../server/curriculum.js';
import { freshState, openStore } from '../server/database.js';
import { applyAction, summarize } from '../server/progress.js';
import { makeBackup, parseBackup } from '../server/backup.js';
import { createApp } from '../server/app.js';

const curriculum = loadCurriculum();
const [day1, day2] = curriculum.lessons;
const assignment = 'Booking learns from a synthetic test response.';
const now = '2026-12-12T10:00:00.000Z';
function work(state, lesson) {
  for (const task of lesson.tasks) {
    applyAction(curriculum, state, { type: 'task', lessonId: lesson.id, taskId: task.id, checked: true }, now);
  }
  applyAction(curriculum, state, { type: 'assignment', lessonId: lesson.id, text: assignment, selfReviewed: true }, now);
}
function submit(lesson, overrides = {}) {
  return {
    type: 'attempt', lessonId: lesson.id, assessmentRevision: lesson.revision,
    answers: Object.fromEntries(lesson.questions.map(q => [q.id, q.key])),
    written: Object.fromEntries(lesson.written.map(q => [q.id, 'Synthetic rubric response.'])),
    ...overrides
  };
}
function tempDb(t) {
  const folder = mkdtempSync(join(tmpdir(), 'system-design-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return join(folder, 'academy.sqlite');
}
const legacy = {
  version: 1,
  records: {
    1: { tasks: [0, 1, 2], notes: 'Original notes', assignment, reviewed: true,
      attempts: [{ score: 90, date: now, answers: { 0: 1 }, curriculumRevision: '2026-12-10' }] }
  },
  extra: [{
    id: 3, title: 'Original custom day', description: 'Archived draft.', time: 60,
    tasks: [{ title: 'Read', body: 'Original reading', source: 'Example', url: 'https://example.com/', minutes: 10 }],
    assignment: 'Original assignment', rubric: 'Original rubric',
    questions: Array.from({ length: 5 }, (_, i) => ['Question ' + i, ['A', 'B', 'C', 'D'], 0, 'Original key'])
  }]
};

test('fresh curriculum has the two authored lessons, verified sources and hidden keys', () => {
  assert.deepEqual(curriculum.lessons.map(l => l.day), [1, 2]);
  const safe = publicCurriculum(curriculum);
  assert.equal(safe.lessons[0].quiz.objectiveCount, 5);
  assert.equal(safe.lessons[0].questions, undefined);
  assert.equal(safe.lessons[0].written, undefined);
  assert.ok(Object.values(safe.sources).every(s => s.status === 'Verified' && s.verifiedOn));
  const initial = summarize(curriculum, freshState(), now);
  assert.deepEqual(initial.lessons.map(l => l.unlocked), [true, false]);
  assert.equal(initial.average, null);
  assert.equal(initial.attemptCount, 0);
  assert.equal(initial.streak, 0);
});

test('grading uses exact answer sets, checks prerequisites, tracks mistakes and unlocks on a pass', () => {
  const state = freshState();
  assert.throws(() => applyAction(curriculum, state, submit(day1), now), /study checklist/);
  assert.throws(() => applyAction(curriculum, state, submit(day2), now), /prerequisite/);
  work(state, day1);
  const action = submit(day1);
  action.answers['d1-req'] = ['1'];
  action.answers['d1-race'] = ['1'];
  applyAction(curriculum, state, action, now);
  const first = state.records[day1.id].attempts[0];
  assert.equal(first.score, 60);
  assert.equal(first.items.find(item => item.id === 'd1-req').correct, false);
  let summary = summarize(curriculum, state, now);
  assert.equal(summary.lessons[1].unlocked, false);
  assert.equal(summary.topics.filter(topic => topic.open.length).length, 2);
  const retake = submit(day1);
  retake.answers['d1-req'] = ['3', '1'];
  applyAction(curriculum, state, retake, now);
  summary = summarize(curriculum, state, now);
  assert.equal(summary.lessons[0].best, 100);
  assert.equal(summary.average, 80);
  assert.equal(summary.streak, 1);
  assert.equal(summary.topics.filter(topic => topic.open.length).length, 0);
  assert.equal(summary.lessons[1].unlocked, true);
  assert.equal(summary.current, day2.id);
  assert.equal(summary.tracks.HLD.completed, 1);
  assert.equal(summary.tracks.LLD.completed, 1);
});

test('invalid, duplicate and stale assessment answers are rejected without an attempt', () => {
  const state = freshState();
  work(state, day1);
  const invalid = submit(day1);
  invalid.answers['d1-req'] = ['1', '1'];
  assert.throws(() => applyAction(curriculum, state, invalid, now), /Invalid answer/);
  assert.throws(() => applyAction(curriculum, state, submit(day1, { assessmentRevision: 2 }), now), /updated/);
  assert.throws(() => applyAction(curriculum, state, submit(day1, { written: {} }), now), /written questions/);
  assert.equal(state.records[day1.id].attempts.length, 0);
});

test('threshold setting applies prospectively and rubric evidence is separate from completion', () => {
  const state = freshState();
  applyAction(curriculum, state, { type: 'settings', passingScore: 90 }, now);
  work(state, day1);
  const action = submit(day1);
  action.answers['d1-race'] = ['1'];
  applyAction(curriculum, state, action, now);
  applyAction(curriculum, state, { type: 'settings', passingScore: 80 }, now);
  assert.equal(summarize(curriculum, state, now).lessons[0].completed, false);
  applyAction(curriculum, state, action, now);
  const record = state.records[day1.id];
  assert.deepEqual(record.attempts.map(a => a.passed), [false, true]);
  assert.equal(summarize(curriculum, state, now).lessons[0].demonstrated, false);
  const feedback = { type: 'review', lessonId: day1.id, verdict: 'demonstrated', feedback: 'Synthetic rubric evidence.' };
  applyAction(curriculum, state, feedback, now);
  applyAction(curriculum, state, { ...feedback, attemptId: record.attempts[1].id }, now);
  assert.equal(summarize(curriculum, state, now).lessons[0].demonstrated, true);
  applyAction(curriculum, state, action, now);
  assert.equal(summarize(curriculum, state, now).lessons[0].demonstrated, false);
  applyAction(curriculum, state, { ...feedback, attemptId: record.attempts[2].id, verdict: 'revise' }, now);
  assert.equal(summarize(curriculum, state, now).lessons[0].demonstrated, false);
  applyAction(curriculum, state, { ...feedback, attemptId: record.attempts[2].id }, now);
  assert.equal(summarize(curriculum, state, now).lessons[0].demonstrated, true);
  applyAction(curriculum, state, { type: 'assignment', lessonId: day1.id, text: 'Edited draft', selfReviewed: false }, now);
  const summary = summarize(curriculum, state, now);
  assert.equal(summary.lessons[0].demonstrated, false);
  assert.equal(summary.lessons[0].completed, true);
  assert.equal(summary.lessons[1].unlocked, true);
});

test('native backups round-trip complete evidence and reject malformed snapshots', () => {
  const state = freshState();
  work(state, day1);
  applyAction(curriculum, state, submit(day1), now);
  const exported = makeBackup(state);
  assert.deepEqual(parseBackup(JSON.parse(JSON.stringify(exported)), curriculum), state);
  exported.state.records[day1.id].attempts[0].score = 99;
  assert.throws(() => parseBackup(exported, curriculum), /Malformed/);
});

test('reference version 1 migration retains completion, scores, notes and custom content archive', () => {
  const state = parseBackup(legacy, curriculum);
  assert.deepEqual(state.legacyArchive, legacy);
  assert.equal(state.records[day1.id].notes, 'Original notes');
  assert.equal(state.records[day1.id].attempts[0].score, 90);
  assert.equal(state.records[day1.id].attempts[0].legacy, true);
  assert.equal(summarize(curriculum, state, now).lessons[1].unlocked, true);
  assert.deepEqual(parseBackup(makeBackup(state), curriculum), state);
});

test('curriculum additions preserve data, while duplicates and invalid links or prerequisites fail', () => {
  const state = freshState();
  work(state, day1);
  applyAction(curriculum, state, submit(day1), now);
  const day3 = { ...structuredClone(day2), id: 'day-03', day: 3, requires: [day2.id] };
  const extended = { ...curriculum, lessons: [...curriculum.lessons, day3] };
  validateCurriculum(extended.lessons, extended.sources);
  const restored = parseBackup(makeBackup(state), extended);
  assert.deepEqual(restored, state);
  assert.deepEqual(summarize(extended, restored, now).lessons.map(l => l.unlocked), [true, true, false]);
  assert.throws(() => validateCurriculum([...curriculum.lessons, day2], curriculum.sources), /duplicate/);
  assert.throws(() => validateCurriculum([day1, { ...day3, day: 1 }], curriculum.sources), /duplicate/);
  assert.throws(() => validateCurriculum([day1, day3], curriculum.sources), /prerequisites/);
  assert.throws(() => validateCurriculum([{ ...day1, resources: ['missing'] }], curriculum.sources), /Invalid/);
  const badSource = { ...curriculum.sources, sei: { ...curriculum.sources.sei, url: 'javascript:alert(1)' } };
  assert.throws(() => validateCurriculum(curriculum.lessons, badSource), /source registry/);
});

test('fresh persistent database survives reopen and detects a stale concurrent revision', t => {
  const filename = tempDb(t);
  const first = openStore(filename);
  assert.deepEqual(first.read().state, freshState());
  const second = openStore(filename);
  const stale = second.read();
  const { state, revision } = first.read();
  work(state, day1);
  assert.equal(first.write(revision, state).revision, 1);
  assert.equal(second.write(stale.revision, stale.state), null);
  first.close();
  second.close();
  const reopened = openStore(filename);
  assert.deepEqual(reopened.read().state, state);
  reopened.close();
});

test('published lesson files can be added before an HTTP restart without changing saved progress', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'system-design-publication-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const directory = join(folder, 'curriculum');
  const filename = join(folder, 'academy.sqlite');
  cpSync(new URL('../curriculum/', import.meta.url), directory, { recursive: true });

  async function withServer(check) {
    const store = openStore(filename);
    const server = createApp(store, loadCurriculum(directory)).listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      await check('http://127.0.0.1:' + server.address().port);
    } finally {
      await new Promise(resolve => server.close(resolve));
      store.close();
    }
  }

  await withServer(async origin => {
    const response = await fetch(origin + '/api/progress', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ revision: 0, action: { type: 'notes', lessonId: day1.id, text: 'Retained across publication.' } })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).summary.total, 2);
  });
  const day3 = { ...structuredClone(day2), id: 'day-03', day: 3, requires: [day2.id] };
  writeFileSync(join(directory, 'lessons', 'day-03.json'), JSON.stringify(day3));
  await withServer(async origin => {
    const snapshot = await (await fetch(origin + '/api/progress')).json();
    assert.equal(snapshot.summary.total, 3);
    assert.equal(snapshot.summary.lessons[2].unlocked, false);
    assert.equal(snapshot.state.records[day1.id].notes, 'Retained across publication.');
    assert.equal(snapshot.revision, 1);
  });
});

test('migration from database schema 1 preserves the payload and future schemas are rejected', t => {
  const filename = tempDb(t);
  const old = new DatabaseSync(filename);
  old.exec('CREATE TABLE learner (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL CHECK (json_valid(payload))); PRAGMA user_version = 1');
  const state = freshState();
  work(state, day1);
  old.prepare('INSERT INTO learner VALUES (1, ?)').run(JSON.stringify(state));
  old.close();
  const upgraded = openStore(filename);
  assert.deepEqual(upgraded.read(), { revision: 0, state });
  upgraded.close();
  const future = new DatabaseSync(filename);
  future.exec('PRAGMA user_version = 99');
  future.close();
  assert.throws(() => openStore(filename), /newer Academy/);
  const inspect = new DatabaseSync(filename);
  assert.equal(inspect.prepare('PRAGMA user_version').get().user_version, 99);
  assert.deepEqual(JSON.parse(inspect.prepare('SELECT payload FROM learner').get().payload), state);
  inspect.close();
});

test('HTTP loads the curriculum, gates assessments, serves OpenAPI and handles safe restore', async t => {
  const store = openStore(':memory:');
  const server = createApp(store, curriculum).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(() => { store.close(); resolve(); })));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = path => fetch(origin + path);
  const put = (path, method, body, extra = {}) => fetch(origin + path, {
    method, headers: { 'content-type': 'application/json', ...extra }, body: JSON.stringify(body)
  });
  const initial = await (await get('/api/progress')).json();
  assert.equal(initial.revision, 0);
  assert.equal((await get('/api/curriculum')).status, 200);
  assert.equal((await get('/api/lessons/day-01/assessment')).status, 409);
  assert.equal((await get('/api/lessons/unknown/assessment')).status, 404);
  assert.equal((await get('/api/openapi.json')).status, 200);
  assert.equal((await get('/demo/appointments/42')).status, 200);
  assert.equal((await get('/demo/appointments/99')).status, 404);
  assert.equal((await get('/demo/appointments/42?simulate=error')).status, 500);
  const input = { revision: 0, backup: legacy };
  assert.equal((await put('/api/backup', 'PUT', input, { origin: 'https://example.com' })).status, 403);
  assert.equal((await put('/api/backup', 'PUT', { revision: 0, backup: {} })).status, 400);
  assert.deepEqual(await (await get('/api/progress')).json(), initial);
  const restored = await put('/api/backup', 'PUT', input, { origin });
  assert.equal(restored.status, 200);
  const assessment = await (await get('/api/lessons/day-01/assessment')).json();
  assert.equal(assessment.questions[0].key, undefined);
  assert.equal(assessment.questions[0].explanation, undefined);
  const backup = await get('/api/backup');
  assert.match(backup.headers.get('content-disposition'), /attachment/);
  assert.equal((await backup.json()).state.legacyArchive.extra.length, 1);
  assert.equal((await put('/api/backup', 'PUT', input)).status, 409);
});
