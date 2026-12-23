import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { loadCurriculum, publicCurriculum, validateCurriculum } from '../server/curriculum.js';
import { freshState, openStore } from '../server/database.js';
import { applyAction, assessmentFor, guidedChecks, summarize } from '../server/progress.js';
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
  assert.equal(safe.lessons[0].quiz.objectiveCount, day1.questions.length);
  assert.equal(safe.lessons[0].questions, undefined);
  assert.equal(safe.lessons[0].written, undefined);
  assert.ok(Object.values(safe.sources).every(s => s.status === 'Verified' && s.verifiedOn));
  const initial = summarize(curriculum, freshState(), now);
  assert.deepEqual(initial.lessons.map(l => l.unlocked), [true, false]);
  assert.equal(initial.average, null);
  assert.equal(initial.attemptCount, 0);
  assert.equal(initial.streak, 0);
  assert.equal(initial.daysStudied, 0);
});

const guided = (lesson, practiceId, answer) => ({ type: 'guided-practice', lessonId: lesson.id, practiceId, answer });
const sectionsFor = (lesson, taskId) => lesson.path.filter(section => section.taskId === taskId);
function answerSection(state, lesson, section, right = true) {
  for (const check of section.checks) {
    const wrong = check.options.find(option => option.id !== check.answer).id;
    applyAction(curriculum, state, guided(lesson, check.id, right ? check.answer : wrong), now);
  }
}

test('guided practice persists through backups and a wrong or lone answer earns nothing', () => {
  const state = freshState();
  const action = guided(day1, 'requirements-basics', 'speed');
  assert.throws(() => applyAction(curriculum, state, { ...action, answer: 'unknown' }, now), /Invalid guided/);
  assert.throws(() => applyAction(curriculum, state, { ...action, practiceId: 'unknown' }, now), /Invalid guided/);
  applyAction(curriculum, state, action, now);
  assert.equal(state.records[day1.id].guidedPractice['requirements-basics'].answer, 'speed');
  let summary = summarize(curriculum, state, now).lessons[0];
  assert.equal(summary.tasksDone, 0);
  assert.equal(summary.attemptCount, 0);
  assert.equal(summary.completed, false);
  assert.deepEqual(summary.guided, { sections: 8, sectionsComplete: 0, checks: guidedChecks(day1).length, attempted: 1, correct: 0 });
  const restored = parseBackup(JSON.parse(JSON.stringify(makeBackup(state))), curriculum);
  assert.deepEqual(restored, state);
  applyAction(curriculum, restored, { ...action, answer: 'reserve' }, now);
  assert.equal(restored.records[day1.id].guidedPractice['requirements-basics'].answer, 'reserve');
  summary = summarize(curriculum, restored, now).lessons[0];
  assert.deepEqual([summary.guided.attempted, summary.guided.correct, summary.guided.sectionsComplete, summary.tasksDone], [1, 1, 0, 0]);
  assert.throws(() => parseBackup({ ...makeBackup(restored), state: { ...restored, records: { [day1.id]: { ...restored.records[day1.id], guidedPractice: { bad: { answer: 42, at: now } } } } } }, curriculum), /Malformed/);
});

test('a correct guided answer is kept so earned credit cannot be lost to a later guess', () => {
  const state = freshState();
  applyAction(curriculum, state, guided(day1, 'requirements-basics', 'reserve'), now);
  const before = structuredClone(state);
  applyAction(curriculum, state, guided(day1, 'requirements-basics', 'speed'), '2026-12-13T10:00:00.000Z');
  assert.deepEqual(state, before);
});

test('guided steps earn their study tasks only when every check is answered correctly', () => {
  const state = freshState();
  const [views] = sectionsFor(day1, 'views');
  answerSection(state, day1, views, false);
  assert.equal(summarize(curriculum, state, now).lessons[0].tasksDone, 0);
  answerSection(state, day1, views);
  assert.equal(summarize(curriculum, state, now).lessons[0].tasksDone, 1);
  const requirements = sectionsFor(day1, 'requirements');
  assert.ok(requirements.length > 1);
  answerSection(state, day1, requirements[0]);
  assert.equal(summarize(curriculum, state, now).lessons[0].tasksDone, 1, 'one of several mapped sections is not enough');
  for (const section of requirements.slice(1)) answerSection(state, day1, section);
  assert.equal(summarize(curriculum, state, now).lessons[0].tasksDone, 2);
  assert.deepEqual(state.records[day1.id].tasks, [], 'derived credit does not rewrite the manual checklist');
  assert.equal(summarize(curriculum, state, now).lessons[0].ready, false, 'the assignment is still required');
});

test('a lesson completes from guided steps, a self-reviewed assignment and a passing assessment', () => {
  const state = freshState();
  for (const section of day1.path) answerSection(state, day1, section);
  let summary = summarize(curriculum, state, now).lessons[0];
  assert.equal(summary.tasksDone, day1.tasks.length);
  assert.deepEqual(summary.guided, { sections: 8, sectionsComplete: 8, checks: guidedChecks(day1).length, attempted: guidedChecks(day1).length, correct: guidedChecks(day1).length });
  assert.equal(summary.completed, false, 'explanations and practice alone never complete a lesson');
  assert.throws(() => applyAction(curriculum, state, submit(day1), now), /study checklist/);
  applyAction(curriculum, state, { type: 'assignment', lessonId: day1.id, text: assignment, selfReviewed: true }, now);
  applyAction(curriculum, state, submit(day1), now);
  summary = summarize(curriculum, state, now);
  assert.equal(summary.lessons[0].completed, true);
  assert.equal(summary.lessons[1].unlocked, true);
});

test('earlier manual checklist ticks keep counting alongside the guided path', () => {
  const state = freshState();
  work(state, day1);
  const summary = summarize(curriculum, state, now).lessons[0];
  assert.equal(summary.tasksDone, day1.tasks.length);
  assert.equal(summary.ready, true);
  assert.equal(summary.guided.attempted, 0);
});

test('every guided check accepts its own answers and the original pilot answer id is retained', () => {
  const ids = guidedChecks(day1).map(check => check.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ['system-design-views', 'requirements-basics', 'measurable-targets', 'latency-throughput',
    'percentile-latency', 'scaling', 'booking-invariant']) assert.ok(ids.includes(id), id);
  const state = freshState();
  applyAction(curriculum, state, guided(day1, 'requirements-basics', 'reserve'), now);
  const prior = structuredClone(state.records[day1.id].guidedPractice['requirements-basics']);
  for (const check of guidedChecks(day1)) applyAction(curriculum, state, guided(day1, check.id, check.answer), now);
  assert.deepEqual(state.records[day1.id].guidedPractice['requirements-basics'], prior);
  assert.equal(Object.keys(state.records[day1.id].guidedPractice).length, ids.length);
  assert.deepEqual(parseBackup(JSON.parse(JSON.stringify(makeBackup(state))), curriculum), state);
});

test('curriculum validation rejects malformed guided paths', () => {
  const bad = change => {
    const copy = structuredClone(day1);
    change(copy);
    assert.throws(() => validateCurriculum([copy, day2], curriculum.sources), /Invalid/);
  };
  bad(copy => { copy.path[0].checks[0].answer = 'missing'; });
  bad(copy => { copy.path[0].level = 'expert'; });
  bad(copy => { copy.path[0].taskId = 'unknown-task'; });
  bad(copy => { copy.path[0].blocks = []; });
  bad(copy => { copy.path[0].blocks[0] = { heading: 'No body' }; });
  bad(copy => { copy.path[0].blocks[0].note = '   '; });
  bad(copy => { copy.path[0].blocks[0].note = ['not text']; });
  bad(copy => { copy.path[0].blocks[0].labels = 'yes'; });
  bad(copy => { copy.path[0].blocks[0].ordered = 1; });
  bad(copy => { copy.path[0].blocks[0].terms = ['a phrase that is not in the paragraph']; });
  bad(copy => { copy.concepts[0].terms = ['a phrase that is not in the definition']; });
  bad(copy => { copy.path[0].refs = ['not-a-source']; });
  bad(copy => { copy.path[1].checks[0].id = copy.path[0].checks[0].id; });
  bad(copy => { copy.path[0].checks[0].options[1].why = ''; });
});

test('grading uses exact answer sets, checks prerequisites, tracks mistakes and unlocks on a pass', () => {
  const state = freshState();
  assert.throws(() => applyAction(curriculum, state, submit(day1), now), /study checklist/);
  assert.throws(() => applyAction(curriculum, state, submit(day2), now), /prerequisite/);
  work(state, day1);
  const action = submit(day1);
  action.answers['d1-req'] = ['1'];
  action.answers['d1-race'] = ['1'];
  action.answers['d1-rate'] = ['1'];
  applyAction(curriculum, state, action, now);
  const first = state.records[day1.id].attempts[0];
  assert.equal(first.score, Math.round((first.total - 3) / first.total * 100));
  assert.equal(first.items.find(item => item.id === 'd1-req').correct, false);
  let summary = summarize(curriculum, state, now);
  assert.equal(summary.lessons[1].unlocked, false);
  assert.equal(summary.topics.filter(topic => topic.open.length).length, 3);
  const retake = submit(day1);
  retake.answers['d1-req'] = ['3', '1'];
  applyAction(curriculum, state, retake, now);
  summary = summarize(curriculum, state, now);
  assert.equal(summary.lessons[0].best, 100);
  assert.equal(summary.average, Math.round((first.score + 100) / 2));
  assert.equal(summary.streak, 1);
  assert.equal(summary.daysStudied, 1, 'one calendar day of saved actions');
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
  assert.throws(() => applyAction(curriculum, state, submit(day1, { assessmentRevision: day1.revision + 1 }), now), /updated/);
  assert.throws(() => applyAction(curriculum, state, submit(day1, { written: {} }), now), /written questions/);
  assert.equal(state.records[day1.id].attempts.length, 0);
});

test('threshold setting applies prospectively and rubric evidence is separate from completion', () => {
  const state = freshState();
  applyAction(curriculum, state, { type: 'settings', passingScore: 90 }, now);
  work(state, day1);
  const action = submit(day1);
  action.answers['d1-race'] = ['1'];
  action.answers['d1-req'] = ['1'];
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

test('assessment and guided questions are labelled, ordered by difficulty and keep every original ID', () => {
  const rank = { straightforward: 0, intermediate: 1, tricky: 2 };
  assert.ok(day1.questions.every(item => item.level in rank), 'every assessment question has a level');
  const ranks = day1.questions.map(item => rank[item.level]);
  assert.deepEqual(ranks, [...ranks].sort());
  for (const level of Object.keys(rank)) assert.ok(day1.questions.some(item => item.level === level), level);
  assert.ok(day1.questions.some(item => item.type === 'multiple') && day1.questions.some(item => item.type === 'truefalse'));
  for (const id of ['d1-view', 'd1-req', 'd1-rate', 'd1-tail', 'd1-race']) assert.ok(day1.questions.some(item => item.id === id), id);
  assert.equal(day1.revision, 2, 'changed assessment questions need a new assessment revision');
  for (const section of [...day1.path, ...day2.path]) {
    assert.ok(section.checks.every(check => check.level), section.id + ' checks are labelled');
    assert.equal(section.checks.at(-1).level, 'tricky', section.id + ' ends with a tricky check');
  }
  assert.equal(assessmentFor(day1).questions[0].level, day1.questions[0].level);
  assert.equal(assessmentFor(day1).questions.some(item => 'key' in item), false, 'keys stay on the server');
  const bad = structuredClone(day1);
  bad.questions[0].level = 'impossible';
  assert.throws(() => validateCurriculum([bad, day2], curriculum.sources), /Invalid/);
  const badCheck = structuredClone(day1);
  badCheck.path[0].checks[0].level = 'impossible';
  assert.throws(() => validateCurriculum([badCheck, day2], curriculum.sources), /Invalid/);
});

test('answer positions are balanced and correct options are not conspicuously longer', () => {
  const share = (counts, total) => Math.max(...Object.values(counts)) / total;
  for (const lesson of [day1, day2]) {
  const guided = guidedChecks(lesson);
  const positions = {};
  let skewed = 0;
  for (const check of guided) {
    const index = check.options.findIndex(option => option.id === check.answer);
    positions[index] = (positions[index] ?? 0) + 1;
    const lengths = check.options.map(option => option.label.length);
    const others = lengths.filter((_, i) => i !== index);
    if (lengths[index] / (others.reduce((a, b) => a + b, 0) / others.length) > 1.3) skewed++;
  }
  assert.ok(share(positions, guided.length) <= 0.4, lesson.id + ': no single position holds more than 40% of the correct guided answers: ' + JSON.stringify(positions));
  assert.ok(Object.keys(positions).length === 3, lesson.id + ': correct guided answers appear in every position');
  assert.ok(skewed <= 2, lesson.id + ': ' + skewed + ' guided checks have a correct option more than 1.3x longer than the others');
  }
  const keyed = {};
  for (const question of day1.questions) for (const key of question.key) {
    const index = question.options.findIndex(option => option.id === key);
    keyed[index] = (keyed[index] ?? 0) + 1;
  }
  assert.ok(share(keyed, Object.values(keyed).reduce((a, b) => a + b, 0)) <= 0.4, 'assessment key positions are spread: ' + JSON.stringify(keyed));
  const truth = day1.questions.filter(question => question.type === 'truefalse').map(question => question.options.findIndex(option => option.id === question.key[0]));
  assert.ok(new Set(truth).size > 1, 'true/false answers are not all in the same position');
});

test('guided lessons derive honest reading times from their text and keep no hand-written minutes', () => {
  const safe = publicCurriculum(curriculum);
  const [first, second] = safe.lessons;
  const words = text => text.split(/\s+/).filter(Boolean).length; // counted independently of the server code
  const sectionWords = section => words(section.goal) + section.blocks.reduce((sum, block) => sum + words(block.heading)
    + (block.text ? words(block.text) : 0) + (block.list ?? []).reduce((n, item) => n + words(item), 0) + (block.note ? words(block.note) : 0), 0);
  let total = 0;
  for (const [index, section] of day1.path.entries()) {
    total += sectionWords(section);
    assert.equal(first.path[index].readMinutes, Math.max(1, Math.ceil(sectionWords(section) / 200)), section.id);
    assert.equal(section.minutes, undefined, section.id + ' has no authored minutes that could go stale');
  }
  assert.equal(day1.minutes, undefined, 'Day 1 has no authored lesson minutes');
  assert.deepEqual(first.timing, {
    readMinutes: Math.ceil(total / 200), steps: day1.path.length, questions: guidedChecks(day1).length, wordsPerMinute: 200
  });
  assert.ok(first.timing.readMinutes > 0 && first.timing.questions === day1.path.length * 4);
  assert.equal(day2.minutes, undefined, 'Day 2 has no authored lesson minutes either');
  let total2 = 0;
  for (const [index, section] of day2.path.entries()) {
    total2 += sectionWords(section);
    assert.equal(second.path[index].readMinutes, Math.max(1, Math.ceil(sectionWords(section) / 200)), section.id);
  }
  assert.deepEqual(second.timing, { readMinutes: Math.ceil(total2 / 200), steps: day2.path.length, questions: guidedChecks(day2).length, wordsPerMinute: 200 });
  assert.equal(second.timing.questions, day2.path.length * 4);
  // A lesson without a guided path still keeps an authored estimate (kept working for any future lesson written that way).
  const legacy = structuredClone(day2);
  delete legacy.path;
  legacy.minutes = 30;
  const shownLegacy = publicCurriculum({ ...curriculum, lessons: [day1, legacy] }).lessons[1];
  assert.equal(shownLegacy.timing, undefined, 'a lesson without a guided path keeps its authored estimate');
  assert.equal(shownLegacy.minutes, 30);
  assert.equal(day1.path[0].blocks[0].heading, first.path[0].blocks[0].heading, 'the public path keeps its content');
  const noMinutes = structuredClone(legacy);
  delete noMinutes.minutes;
  assert.throws(() => validateCurriculum([day1, noMinutes], curriculum.sources), /Invalid/);
});

test('saved drafts restore only answers that still match the loaded assessment', async () => {
  const { restoredQuiz, restoredText } = await import('../frontend/drafts.js');
  const assessment = {
    revision: 2,
    questions: [
      { id: 'q1', type: 'single', options: [{ id: 'a' }, { id: 'b' }] },
      { id: 'q2', type: 'multiple', options: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }
    ],
    written: [{ id: 'w1' }]
  };
  const draft = { quiz: { revision: 2, answers: { q1: ['a', 'zzz'], q2: ['a', 'c', 'nope'], gone: ['a'] }, written: { w1: 'text', old: 'x' } } };
  assert.deepEqual(restoredQuiz(draft, assessment), { answers: { q1: ['a'], q2: ['a', 'c'] }, written: { w1: 'text' }, restored: true });
  assert.equal(restoredQuiz({ quiz: { ...draft.quiz, revision: 1 } }, assessment).restored, false, 'a draft for another revision is ignored');
  assert.deepEqual(restoredQuiz({}, assessment), { answers: {}, written: {}, restored: false });
  assert.equal(restoredQuiz({ quiz: { revision: 2, answers: { q1: [] }, written: { w1: '' } } }, assessment).restored, false);
  assert.equal(restoredText('draft', 'saved'), 'draft');
  assert.equal(restoredText('', 'saved'), '', 'an emptied field is a real draft');
  assert.equal(restoredText(undefined, 'saved'), 'saved');
  assert.equal(restoredText(42, 'saved'), 'saved');
});

test('the welcome-back summary says where the learner left off and offers one earlier question without writing anything', () => {
  const early = '2026-12-10T03:00:00.000Z';
  const day = offset => new Date(Date.parse('2026-12-12T03:00:00.000Z') + offset * 86400000).toISOString();
  const guidedAt = (state, check, at) => applyAction(curriculum, state, guided(day1, check.id, check.answer), at);
  const state = freshState();
  assert.equal(summarize(curriculum, state, day(0)).resume, null, 'no card before any saved activity');

  applyAction(curriculum, state, { type: 'notes', lessonId: day1.id, text: 'A first note.' }, early);
  assert.deepEqual(summarize(curriculum, state, day(0)).resume, {
    lastAt: early, returning: true, lessonId: day1.id,
    step: { index: 0, number: 1, total: day1.path.length, title: day1.path[0].title }, recall: null
  }); // nothing finished yet, so there is nothing to recall

  for (const check of day1.path[0].checks) guidedAt(state, check, early);
  guidedAt(state, day1.path[1].checks[0], early); // part of step 2 only
  const first = summarize(curriculum, state, day(0)).resume;
  assert.equal(first.step.index, 1);
  assert.equal(first.step.title, day1.path[1].title);
  const finished = new Set(day1.path[0].checks.map(check => check.id));
  const picks = [0, 1, 2, 3].map(offset => summarize(curriculum, state, day(offset)).resume.recall);
  assert.ok(picks.every(pick => pick.lessonId === day1.id && finished.has(pick.checkId)), 'only checks from finished steps are offered');
  assert.equal(new Set(picks.map(pick => pick.checkId)).size, finished.size, 'the question rotates through the finished checks on consecutive days');
  assert.deepEqual(summarize(curriculum, state, day(0)).resume.recall, summarize(curriculum, state, new Date(Date.parse(day(0)) + 3600000)).resume.recall, 'the same day gives the same question');

  const before = structuredClone(state);
  summarize(curriculum, state, day(0));
  assert.deepEqual(state, before, 'building the summary changes nothing');

  applyAction(curriculum, state, { type: 'notes', lessonId: day1.id, text: 'Studied today.' }, day(0));
  const today = summarize(curriculum, state, new Date(Date.parse(day(0)) + 60000)).resume;
  assert.equal(today.returning, false);
  assert.equal(today.recall, null, 'no recall question when the learner already studied today');
  assert.equal(today.lastAt, day(0));

  const done = freshState();
  for (const section of day1.path) answerSection(done, day1, section);
  applyAction(curriculum, done, { type: 'assignment', lessonId: day1.id, text: assignment, selfReviewed: true }, early);
  applyAction(curriculum, done, submit(day1), early);
  const next = summarize(curriculum, done, day(2)).resume; // answerSection stamps 2026-12-12, so check a later day
  assert.equal(next.lessonId, day2.id);
  assert.deepEqual(next.step, { index: 0, number: 1, total: day2.path.length, title: day2.path[0].title }, 'Day 2 resumes at its first step');
  assert.ok(next.recall && next.recall.lessonId === day1.id, 'earlier finished steps can still be recalled');
});

test('the next action after a guided step is the next unfinished step, then the assignment, the assessment and the end', async () => {
  const { nextAfterStep } = await import('../frontend/next-step.js');
  const last = day1.path.length - 1;
  const rowOf = state => summarize(curriculum, state, now).lessons[0];
  const state = freshState();
  const record = () => state.records[day1.id];
  for (const index of [0, 1]) answerSection(state, day1, day1.path[index]);
  assert.deepEqual(nextAfterStep(day1, record(), rowOf(state), 1), { kind: 'step', index: 2, back: false });
  assert.deepEqual(nextAfterStep(day1, record(), rowOf(state), 0), { kind: 'step', index: 2, back: false }, 'a finished step is skipped over');

  const gapState = freshState();
  for (const [index, section] of day1.path.entries()) if (index !== 2) answerSection(gapState, day1, section);
  assert.deepEqual(nextAfterStep(day1, gapState.records[day1.id], rowOf(gapState), last), { kind: 'step', index: 2, back: true }, 'an earlier gap is offered, labelled as going back');
  assert.deepEqual(nextAfterStep(day1, gapState.records[day1.id], rowOf(gapState), 1), { kind: 'step', index: 2, back: false });

  for (const section of day1.path) answerSection(state, day1, section);
  assert.deepEqual(nextAfterStep(day1, record(), rowOf(state), last), { kind: 'assignment', started: false, parts: 4, written: 0 });
  applyAction(curriculum, state, { type: 'assignment', lessonId: day1.id, text: assignment, selfReviewed: false }, now);
  assert.deepEqual(nextAfterStep(day1, record(), rowOf(state), last), { kind: 'assignment', started: true, parts: 4, written: 0 }, 'saved text that is not self-reviewed still points at the assignment');
  applyAction(curriculum, state, { type: 'assignment', lessonId: day1.id, text: assignment, selfReviewed: true }, now);
  assert.equal(rowOf(state).ready, true);
  assert.deepEqual(nextAfterStep(day1, record(), rowOf(state), last), { kind: 'assessment', attempted: false });
  assert.deepEqual(nextAfterStep(day1, record(), { ready: true, attemptPass: false, attemptCount: 2 }, last), { kind: 'assessment', attempted: true }, 'constructed row: a failed earlier attempt');
  assert.deepEqual(nextAfterStep(day1, record(), { ready: false, attemptPass: false, attemptCount: 0 }, last), { kind: 'tasks' }, 'constructed row: a study task is still open');
  applyAction(curriculum, state, submit(day1), now);
  assert.equal(rowOf(state).attemptPass, true);
  assert.deepEqual(nextAfterStep(day1, record(), rowOf(state), last), { kind: 'finished' });
  // Day 2: guided steps with a single-box assignment (no parts). Day 1 is passed above, so Day 2 is open.
  const day2Record = () => state.records[day2.id];
  const day2Last = day2.path.length - 1;
  const day2Row = () => summarize(curriculum, state, now).lessons[1];
  for (const check of day2.path.flatMap(section => section.checks)) applyAction(curriculum, state, guided(day2, check.id, check.answer), now);
  assert.deepEqual(nextAfterStep(day2, day2Record(), day2Row(), day2Last), { kind: 'assignment', started: false, parts: 0, written: 0 });
  applyAction(curriculum, state, { type: 'assignment', lessonId: day2.id, text: assignment, selfReviewed: true }, now);
  assert.deepEqual(nextAfterStep(day2, day2Record(), day2Row(), day2Last), { kind: 'assessment', attempted: false });
});

test('days studied counts each calendar day once and does not reset after a gap, while the streak does', () => {
  const state = freshState();
  const at = day => '2026-12-' + day + 'T09:00:00.000Z';
  applyAction(curriculum, state, { type: 'notes', lessonId: day1.id, text: 'one' }, at('01'));
  applyAction(curriculum, state, { type: 'notes', lessonId: day1.id, text: 'two' }, '2026-12-01T09:30:00.000Z');
  applyAction(curriculum, state, { type: 'notes', lessonId: day1.id, text: 'three' }, at('02'));
  applyAction(curriculum, state, { type: 'notes', lessonId: day1.id, text: 'four' }, at('05'));
  const soon = summarize(curriculum, state, at('05'));
  assert.equal(soon.daysStudied, 3, 'two saves on one day are one day studied');
  assert.equal(soon.streak, 1);
  const later = summarize(curriculum, state, at('18'));
  assert.equal(later.streak, 0, 'the consecutive streak resets after a gap');
  assert.equal(later.daysStudied, 3, 'the total does not');
  applyAction(curriculum, state, { type: 'notes', lessonId: day1.id, text: 'one' }, at('01'));
  applyAction(curriculum, state, { type: 'notes', lessonId: day1.id, text: 'one' }, at('01'));
  assert.equal(summarize(curriculum, state, at('18')).daysStudied, 3, 'more saves on a day already counted add no day');
});

test('an assignment split into parts saves each part, counts earlier combined text and unlocks only when complete', () => {
  const parts = day1.assignment.parts;
  assert.equal(parts.length, day1.assignment.requirements.length, 'one part per assignment requirement');
  assert.ok(parts.every(part => day1.path.some(section => section.id === part.afterStep)), 'every part names a real step');
  const part = (state, index, text = 'Written part ' + index) => applyAction(curriculum, state,
    { type: 'assignment-part', lessonId: day1.id, partId: parts[index].id, text }, now);
  const row = state => summarize(curriculum, state, now).lessons[0];
  const reviewTick = (state, selfReviewed) => applyAction(curriculum, state, { type: 'assignment-review', lessonId: day1.id, selfReviewed }, now);
  const stepsDone = state => { for (const section of day1.path) answerSection(state, day1, section); };

  const state = freshState();
  stepsDone(state);
  assert.deepEqual(row(state).assignment, { parts: parts.length, written: 0, earlierDraft: false });
  assert.throws(() => reviewTick(state, true), /Write every part/, 'nothing written yet');
  assert.throws(() => applyAction(curriculum, state, { type: 'review', lessonId: day1.id, verdict: 'revise', feedback: 'Too early.' }, now), /Save the work/);
  for (const index of [0, 1, 2]) part(state, index);
  assert.equal(row(state).assignment.written, 3);
  assert.throws(() => reviewTick(state, true), /Write every part/, 'three of four parts is not enough');
  const events = state.activity.length;
  part(state, 2); // same text again
  assert.equal(state.activity.length, events, 'saving an unchanged part records nothing');
  part(state, 3, '   '); // blank, nothing there yet
  assert.equal(state.activity.length, events, 'a blank part that was never written records nothing');
  part(state, 3);
  assert.equal(row(state).ready, false, 'not ready until self-reviewed');
  reviewTick(state, true);
  assert.equal(row(state).ready, true);
  assert.equal(state.records[day1.id].assignment, '', 'parts never write the combined text');
  part(state, 0, 'Changed my requirements.');
  assert.equal(state.records[day1.id].selfReviewed, false, 'changing a part asks for a fresh self-review');
  part(state, 3, '');
  assert.equal(row(state).assignment.written, 3, 'clearing a part removes it');
  assert.equal(state.records[day1.id].assignmentParts[parts[3].id], undefined);
  assert.throws(() => applyAction(curriculum, state, { type: 'assignment-part', lessonId: day1.id, partId: 'nope', text: 'x' }, now), /Invalid assignment part/);
  assert.equal(day2.assignment.parts, undefined, 'Day 2 keeps its single assignment box');
  const review = { type: 'review', lessonId: day1.id, verdict: 'revise', feedback: 'Synthetic rubric evidence.' };
  applyAction(curriculum, state, review, now);
  assert.equal(state.records[day1.id].review.verdict, 'revise', 'work in parts can be reviewed');

  const legacy = freshState();
  stepsDone(legacy);
  applyAction(curriculum, legacy, { type: 'assignment', lessonId: day1.id, text: assignment, selfReviewed: true }, now);
  applyAction(curriculum, legacy, { ...review, verdict: 'demonstrated' }, now);
  assert.equal(row(legacy).ready, true, 'a combined text saved before the parts existed still unlocks the assessment');
  assert.deepEqual(row(legacy).assignment, { parts: parts.length, written: 0, earlierDraft: true });
  part(legacy, 0);
  const kept = legacy.records[day1.id];
  assert.equal(kept.assignment, assignment, 'the earlier combined text is untouched');
  assert.equal(kept.review.verdict, 'demonstrated', 'the recorded review is kept');
  assert.equal(kept.selfReviewed, false);
  reviewTick(legacy, true);
  assert.equal(row(legacy).ready, true, 'the earlier text still counts with only one part written');

  const backup = JSON.parse(JSON.stringify(makeBackup(state)));
  assert.deepEqual(parseBackup(backup, curriculum), state, 'parts survive a backup round trip');
  backup.state.records[day1.id].assignmentParts[parts[0].id].text = 7;
  assert.throws(() => parseBackup(backup, curriculum), /Malformed/);
  const onlyParts = freshState();
  stepsDone(onlyParts);
  for (const index of parts.keys()) part(onlyParts, index);
  reviewTick(onlyParts, true);
  assert.deepEqual(parseBackup(JSON.parse(JSON.stringify(makeBackup(onlyParts))), curriculum), onlyParts, 'a self-review that rests on parts alone is a valid backup');
});

test('curriculum validation rejects malformed assignment parts', () => {
  const bad = change => {
    const copy = structuredClone(day1);
    change(copy);
    assert.throws(() => validateCurriculum([copy, day2], curriculum.sources), /Invalid/);
  };
  bad(copy => { copy.assignment.parts[0].afterStep = 'not-a-step'; });
  bad(copy => { copy.assignment.parts[1].id = copy.assignment.parts[0].id; });
  bad(copy => { copy.assignment.parts[0].prompt = ''; });
  bad(copy => { copy.assignment.parts[0].items = []; });
  bad(copy => { copy.assignment.parts[0].items = ['fine', '   ']; });
  bad(copy => { copy.assignment.parts = []; });
  const noSteps = structuredClone(day2);
  noSteps.assignment.parts = [{ id: 'only', title: 'Only', prompt: 'Write it.', afterStep: 'x' }];
  assert.throws(() => validateCurriculum([day1, noSteps], curriculum.sources), /Invalid/, 'afterStep needs a guided path');
});

test('assignment part helpers compose the review text, offer a part after its step and flag a review that misses parts', async () => {
  const { answerForReview, partAfterStep, reviewMissesParts, writtenParts } = await import('../frontend/assignment.js');
  const { nextAfterStep } = await import('../frontend/next-step.js');
  const parts = day1.assignment.parts;
  const save = (state, index, text, at = now) => applyAction(curriculum, state, { type: 'assignment-part', lessonId: day1.id, partId: parts[index].id, text }, at);
  const state = freshState();
  for (const section of day1.path) answerSection(state, day1, section);
  const record = () => state.records[day1.id];
  const row = () => summarize(curriculum, state, now).lessons[0];

  assert.equal(answerForReview(day1, record()), '', 'nothing written yet');
  assert.equal(partAfterStep(day1, record(), day1.path[0]).part.id, parts[1].id, 'the component view follows step 1');
  assert.equal(partAfterStep(day1, record(), day1.path[0]).number, 2);
  const last = day1.path.find(section => section.id === 'booking-invariant');
  assert.equal(partAfterStep(day1, record(), last).part.id, parts[2].id, 'the first unwritten part for a step with two');
  save(state, 2, 'The contract.');
  assert.equal(partAfterStep(day1, record(), last).part.id, parts[3].id, 'a written part is no longer offered');
  assert.equal(partAfterStep(day1, record(), day1.path[7]), null, 'step 8 has no part');
  save(state, 1, 'The components.');
  assert.equal(answerForReview(day1, record()), '## Part 2: ' + parts[1].title + '\n\nThe components.\n\n## Part 3: ' + parts[2].title + '\n\nThe contract.');
  assert.deepEqual(writtenParts(day1, record()).map(part => part.id), [parts[1].id, parts[2].id]);
  assert.deepEqual(nextAfterStep(day1, record(), row(), 7), { kind: 'assignment', started: true, parts: 4, written: 2 });

  applyAction(curriculum, state, { type: 'review', lessonId: day1.id, verdict: 'revise', feedback: 'Synthetic.' }, '2026-12-12T11:00:00.000Z');
  assert.equal(reviewMissesParts(day1, record()), false, 'every part was saved before the review');
  save(state, 0, 'Later requirements.', '2026-12-12T12:00:00.000Z');
  assert.equal(reviewMissesParts(day1, record()), true, 'a part saved after the review is not covered by it');

  const earlier = freshState();
  applyAction(curriculum, earlier, { type: 'assignment', lessonId: day1.id, text: 'Earlier combined text.', selfReviewed: false }, now);
  assert.equal(partAfterStep(day1, earlier.records[day1.id], day1.path[0]), null, 'nothing is offered when an earlier draft already counts');
  assert.equal(answerForReview(day1, earlier.records[day1.id]), '## Earlier combined draft\n\nEarlier combined text.');
  assert.equal(answerForReview(day2, { assignment: 'Plain text', assignmentParts: {} }), 'Plain text', 'a lesson without parts sends its single text');
});

test('lesson bullets: short labels, number runs and powers are drawn without changing a word, and no bullet packs several results', async () => {
  const { splitLabel, splitDataRun, splitPowers } = await import('../frontend/rich-text.js');
  const items = curriculum.lessons.flatMap(lesson => (lesson.path ?? []).flatMap(section => section.blocks.flatMap(block =>
    (block.list ?? []).map(text => ({ where: lesson.id + ' / ' + section.id + ' / ' + block.heading, text })))));
  assert.ok(items.length >= 40, 'bullets from the guided lessons were checked');
  for (const { where, text } of items) {
    const { label, rest } = splitLabel(text);
    if (label) {
      assert.equal(label + ': ' + rest, text, where + ': label and rest rebuild the bullet');
      assert.ok(label.split(/\s+/).length <= 5 && !/[.?!]/.test(label), where + ': a label is short and is not a sentence');
    }
    const data = splitDataRun(text);
    if (data) assert.equal(data.lead + data.run, text, where + ': lead and number run rebuild the bullet');
    assert.doesNotMatch(text, /\bp\d+:[^]*\bp\d+:/, where + ': one bullet per result, not several results in one bullet');
  }
  assert.equal(items.filter(({ text }) => splitDataRun(text)).length, 1, 'the one sorted data list is drawn as a number run');
  assert.equal(splitLabel('Average: the times add up to 4,925.').label, 'Average');
  assert.equal(splitLabel('Better (illustrative): a sentence.').label, 'Better (illustrative)');
  assert.equal(splitLabel('A reliable routine is: measure, change one thing, measure again.').label, null, 'a sentence that happens to contain a colon');
  assert.equal(splitLabel('Takes a long time to explain why this is not a label: it is a whole sentence.').label, null, 'too long to be a label');
  assert.equal(splitLabel('No colon here at all.').label, null);
  assert.deepEqual(splitPowers('chance is 1 − 0.95^20, about 64%'), ['chance is 1 − 0.95', '20', ', about 64%']);
  assert.deepEqual(splitPowers('no powers here'), ['no powers here']);
});

test('every question prompt is laid out as label, scenario and question without losing or changing a word', async () => {
  const { splitPrompt } = await import('../frontend/question-layout.js');
  const prompts = curriculum.lessons.flatMap(lesson => [
    ...(lesson.path ?? []).flatMap(section => section.checks.map(check => [lesson.id + ' ' + check.id, check.prompt])),
    ...(lesson.questions ?? []).map(question => [lesson.id + ' ' + question.id, question.prompt])
  ]);
  assert.ok(prompts.length >= day1.path.length * 4 + day1.questions.length, 'every guided and assessment prompt was checked');
  const unsplit = [];
  for (const [id, prompt] of prompts) {
    const { label, scenario, ask } = splitPrompt(prompt);
    assert.equal([label && label + ':', scenario, ask].filter(Boolean).join(' '), prompt.replace(/\s+/g, ' ').trim(), id + ': no word lost, added or reordered');
    assert.ok(ask.length > 0, id + ' has a question to ask');
    if (!scenario && /[.?!]['"’”]?\s+[A-Z0-9]/.test(ask)) unsplit.push(id);
  }
  assert.deepEqual(unsplit, [], 'a multi-sentence prompt the layout could not split: either reword it or extend question-layout.js');
  assert.deepEqual(splitPrompt('Illustrative: Service A is slow. Service B is fast. Which is the stronger lead?'),
    { label: 'Illustrative', scenario: 'Service A is slow. Service B is fast.', ask: 'Which is the stronger lead?' });
  assert.deepEqual(splitPrompt('A table has a rule. Select all statements that are true.'),
    { label: null, scenario: 'A table has a rule.', ask: 'Select all statements that are true.' });
  assert.deepEqual(splitPrompt('What does p95 mean?'), { label: null, scenario: null, ask: 'What does p95 mean?' });
  assert.equal(splitPrompt('It takes 0.2 seconds, e.g. a slow call. Why?').scenario, 'It takes 0.2 seconds, e.g. a slow call.', 'decimals and e.g. do not end a sentence');
});

test('a lesson never hides a "made up" or "not a measurement" disclaimer inside a sentence; it is a note banner', () => {
  const inline = /made up|invented|illustrative assumption|independence assumption|not (?:a )?(?:real )?measure(?:d|ments?)\b|not a benchmark/i;
  const notes = [];
  for (const lesson of curriculum.lessons) for (const section of lesson.path ?? []) for (const block of section.blocks) {
    for (const [where, text] of [['text', block.text], ...(block.list ?? []).map((item, i) => ['list ' + (i + 1), item])]) {
      if (text) assert.doesNotMatch(text, inline, lesson.id + ' / ' + section.id + ' / ' + block.heading + ' (' + where + '): put the disclaimer in the block "note"');
    }
    if (block.note) notes.push(block.note);
  }
  assert.ok(notes.length >= 5, 'the Day 1 disclaimers are kept as notes, not deleted');
  assert.ok(notes.every(note => note.trim().length > 0 && note.length < 200), 'a note is one short statement');
  const shown = publicCurriculum(curriculum).lessons[0].path.flatMap(section => section.blocks).filter(block => block.note);
  assert.equal(shown.length, notes.length, 'notes reach the learner through the public curriculum');
});

test('the stylesheet keeps readable contrast in both themes, defines dark once for two selectors, and has no purple', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../frontend/style.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const vars = block => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map(match => [match[1], match[2]]));
  const light = vars(css.match(/:root \{([\s\S]*?)\n\}/)[1]);
  const dark = vars(css.match(/:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/)[1]);
  const system = vars(css.match(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme\]\) \{([\s\S]*?)\n  \}/)[1]);
  assert.deepEqual(Object.keys(dark).sort(), Object.keys(system).sort(), 'both dark blocks define the same variables');
  for (const name of Object.keys(dark)) assert.equal(system[name], dark[name], 'both dark blocks agree on --' + name);
  const channel = value => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const luminance = hex => [1, 3, 5].map(i => channel(parseInt(hex.slice(i, i + 2), 16))).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const pairs = [
    ['text', 'bg'], ['text', 'panel'], ['text', 'surface'], ['text', 'accent-soft'],
    ['muted', 'bg'], ['muted', 'panel'], ['muted', 'surface'], ['muted', 'accent-soft'],
    ['accent', 'bg'], ['accent', 'panel'], ['accent', 'surface'], ['accent', 'accent-soft'],
    ['green', 'green-soft'], ['green', 'panel'], ['red', 'red-soft'], ['red', 'panel'], ['amber', 'amber-soft'],
    ['accent-2', 'panel'], ['on-accent', 'btn-from'], ['on-accent', 'btn-to']
  ];
  for (const [name, theme] of [['light', light], ['dark', dark]]) {
    for (const [fg, bg] of pairs) {
      assert.ok(ratio(theme[fg], theme[bg]) >= 4.5, name + ': --' + fg + ' on --' + bg + ' is ' + ratio(theme[fg], theme[bg]).toFixed(2) + ':1');
    }
  }
  for (const [name, theme] of [['light', light], ['dark', dark]]) for (const end of ['hero-from', 'hero-to']) assert.ok(ratio('#ffffff', theme[end]) >= 4.5, name + ': white text on --' + end);
  const hue = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d < 0.08) return null; // greys and near-greys have no hue
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  };
  const purples = [...new Set(css.match(/#[0-9a-fA-F]{6}/g))].filter(color => { const h = hue(color); return h !== null && h >= 255 && h <= 330; });
  assert.deepEqual(purples, [], 'no purple or violet colours in the stylesheet');
  const source = ['views.jsx', 'lesson.jsx', 'main.jsx'].map(name => readFileSync(new URL('../frontend/' + name, import.meta.url), 'utf8')).join('\n');
  assert.doesNotMatch(css + source, /purple|violet/i, 'no purple names left');
});

test('the theme choice accepts only system, light or dark', async () => {
  const { normalizeTheme, themes } = await import('../frontend/theme.js');
  assert.deepEqual(themes.map(([id]) => id), ['system', 'light', 'dark']);
  for (const id of ['system', 'light', 'dark']) assert.equal(normalizeTheme(id), id);
  for (const bad of [undefined, null, '', 'purple', 'DARK', 7]) assert.equal(normalizeTheme(bad), 'system');
});

test('bold labels, defined terms and numbered lists are stated in the lesson, never guessed from punctuation', async () => {
  const { splitLabel, splitTerms } = await import('../frontend/rich-text.js');
  const { splitPrompt } = await import('../frontend/question-layout.js');
  const blocks = curriculum.lessons.flatMap(lesson => (lesson.path ?? []).flatMap(section => section.blocks.map(block => ({ where: lesson.id + ' / ' + section.id + ' / ' + block.heading, block }))));
  const labelled = block => (block.list ?? []).filter(text => splitLabel(text).label).length;
  const optedIn = blocks.filter(({ block }) => block.labels);
  assert.equal(optedIn.filter(({ where }) => where.startsWith('day-01 / ')).length, 9, 'the nine Label: lists in Day 1 opt in');
  assert.ok(optedIn.some(({ where }) => where.startsWith('day-02 / ')), 'Day 2 has labelled lists too');
  for (const { where, block } of optedIn) assert.ok(labelled(block) >= 2 && labelled(block) * 2 > block.list.length, where + ': most bullets of a labelled list really are labels');
  // Bullets that merely contain a colon must never be bold, in any list.
  for (const start of ['Work out the rank', 'Illustrative scenario', 'Request A reads slot 42', 'Request B reads slot 42', 'A reliable routine is']) {
    const owners = blocks.filter(({ block }) => (block.list ?? []).some(text => text.startsWith(start)));
    assert.equal(owners.length, 1, start + ' is in one list');
    assert.ok(!owners[0].block.labels, owners[0].where + ': "' + start + '" must not be drawn as a bold label');
  }
  const ordered = blocks.filter(({ block }) => block.ordered);
  assert.deepEqual(ordered.map(({ block }) => block.heading), ['How to calculate one (nearest-rank method)', 'The race, step by step (no protection)', 'The cold sequence']);
  for (const { where, block } of ordered) assert.ok(block.list.length >= 3, where + ': a numbered list is a real sequence');

  const owners = [...blocks.map(({ where, block }) => ({ where, text: block.text, terms: block.terms })),
    ...curriculum.lessons.flatMap(lesson => lesson.concepts.map(topic => ({ where: lesson.id + ' concept ' + topic.id, text: topic.definition, terms: topic.terms })))].filter(item => item.terms);
  assert.ok(owners.length >= 14, 'the guided paragraphs and concept definitions that define several terms name them: ' + owners.length);
  for (const { where, text, terms } of owners) {
    assert.ok(terms.length >= 2, where + ': terms are marked only where two or more are defined together');
    assert.equal(new Set(terms).size, terms.length, where + ': no repeated term');
    const parts = splitTerms(text, terms);
    assert.equal(parts.join(''), text, where + ': no word lost or changed');
    assert.equal(parts.filter((_, index) => index % 2).length, terms.length, where + ': every term is found and none overlaps');
  }
  assert.deepEqual(splitTerms('A plain b and c.', ['b', 'c']), ['A plain ', 'b', ' and ', 'c', '.']);
  assert.deepEqual(splitTerms('no terms here'), ['no terms here']);
  assert.deepEqual(splitTerms('abc', ['bc', 'ab']), ['', 'ab', 'c'], 'an overlapping term is skipped instead of drawn twice');

  // A closing quote can end a sentence, so a quoted draft is a scenario and the question after it stays the bold line.
  const prompts = Object.fromEntries(day1.path.flatMap(section => section.checks).map(check => [check.id, check.prompt]));
  for (const id of ['requirements-split', 'target-missing-detail']) {
    const { scenario, ask } = splitPrompt(prompts[id]);
    assert.ok(scenario && scenario.startsWith('A draft says') && ask.endsWith('?'), id + ': scenario then question');
  }
});

test('a step never states a question count that is wrong, and the assignment parts that list required items do so as items', () => {
  const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
  for (const lesson of curriculum.lessons) for (const section of lesson.path ?? []) {
    const text = section.blocks.flatMap(block => [block.text, ...(block.list ?? [])]).filter(Boolean).join(' ');
    for (const [, word] of text.matchAll(/\b(one|two|three|four|five|six|seven|eight) questions\b/gi)) {
      assert.equal(words[word.toLowerCase()], section.checks.length, lesson.id + ' / ' + section.id + ': the text says "' + word + ' questions" but the step has ' + section.checks.length);
    }
  }
  const part = day1.assignment.parts.find(item => item.id === 'requirements');
  assert.deepEqual(part.items, ['operation', 'measurement location', 'workload', 'time window', 'threshold']);
  assert.ok(part.prompt.endsWith(':'), 'the prompt introduces the list');
  const how = day1.path[7].blocks.find(block => block.heading === 'How to work through it');
  assert.doesNotMatch(how.text, /\b(?:three|four) questions\b/, 'step 8 does not state a count that can drift');
});
