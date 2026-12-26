import { randomUUID } from 'node:crypto';
import { freshState } from './database.js';
import { isId, isList, isObject, isText, positive, unique } from './curriculum.js';
import { assert, emptyRecord, isReady, scoreValid, validDate, validText } from './progress.js';

export const makeBackup = state => ({ format: 'system-design-academy', version: 2, exportedAt: new Date().toISOString(), state });

const texts = value => isList(value, isText);
const nullableReview = review => review === null || (isObject(review) && validDate(review.at)
  && ['demonstrated', 'revise'].includes(review.verdict) && validText(review.feedback) && isText(review.feedback));
const itemValid = item => isObject(item) && isId(item.id) && isId(item.topic) && isText(item.prompt)
  && typeof item.correct === 'boolean' && texts(item.selected) && item.selected.length > 0
  && texts(item.expected) && item.expected.length > 0 && isText(item.explanation) && isList(item.refs, isId);
const writtenValid = item => isObject(item) && isId(item.id) && isText(item.prompt)
  && validText(item.answer) && isText(item.answer) && texts(item.rubric) && item.rubric.length > 0;
const legacyRecord = record => isObject(record) && isList(record.tasks, i => Number.isSafeInteger(i) && i >= 0)
  && validText(record.notes) && validText(record.assignment) && typeof record.reviewed === 'boolean'
  && isList(record.attempts, a => isObject(a) && scoreValid(a.score) && validDate(a.date));
const legacyLesson = (lesson, index) => isObject(lesson) && lesson.id === index + 3 && isText(lesson.title)
  && isText(lesson.description) && Number.isFinite(lesson.time) && isText(lesson.assignment) && isText(lesson.rubric)
  && isList(lesson.tasks, t => isObject(t) && isText(t.title) && isText(t.body) && isText(t.source)
    && typeof t.url === 'string' && t.url.startsWith('https://') && Number.isFinite(t.minutes))
  && lesson.tasks.length > 0 && isList(lesson.questions, q => Array.isArray(q) && isText(q[0])
    && texts(q[1]) && q[1].length === 4 && Number.isInteger(q[2]) && q[2] >= 0 && q[2] < 4 && isText(q[3]))
  && lesson.questions.length >= 5;
const isLegacy = data => isObject(data) && data.version === 1 && isObject(data.records)
  && Array.isArray(data.extra) && data.extra.every(legacyLesson) && Object.entries(data.records)
    .every(([id, r]) => /^[1-9]\d*$/.test(id) && legacyRecord(r));

function attemptValid(attempt) {
  if (!isObject(attempt) || !isId(attempt.id) || !validDate(attempt.at)
    || !scoreValid(attempt.score) || !scoreValid(attempt.threshold) || attempt.threshold < 1
    || typeof attempt.passed !== 'boolean' || !nullableReview(attempt.review)) return false;
  if (attempt.legacy === true) {
    return attempt.threshold === 80 && attempt.passed === (attempt.score >= 80)
      && Array.isArray(attempt.written) && attempt.written.length === 0
      && Array.isArray(attempt.items) && attempt.items.length === 0;
  }
  if (!positive(attempt.assessmentRevision) || !positive(attempt.total)
    || !isList(attempt.items, itemValid) || attempt.items.length !== attempt.total
    || !unique(attempt.items.map(item => item.id)) || !isList(attempt.written, writtenValid)
    || !attempt.written.length || !unique(attempt.written.map(item => item.id))) return false;
  const correct = attempt.items.filter(item => item.correct).length;
  return attempt.correct === correct && attempt.score === Math.round(correct / attempt.total * 100)
    && attempt.passed === (correct * 100 >= attempt.threshold * attempt.total);
}

function recordValid(record) {
  return isObject(record) && isList(record.tasks, isId) && unique(record.tasks)
    && (record.guidedPractice === undefined || (isObject(record.guidedPractice)
      && Object.entries(record.guidedPractice).every(([id, item]) => isId(id) && isObject(item)
        && isId(item.answer) && validDate(item.at))))
    && (record.assignmentParts === undefined || (isObject(record.assignmentParts)
      && Object.entries(record.assignmentParts).every(([id, item]) => isId(id) && isObject(item)
        && isText(item.text) && validText(item.text) && validDate(item.at))))
    && validText(record.notes) && validText(record.assignment) && typeof record.selfReviewed === 'boolean'
    && (!record.selfReviewed || isText(record.assignment) || (isObject(record.assignmentParts)
      && Object.keys(record.assignmentParts).length > 0)) && nullableReview(record.review)
    && isList(record.attempts, attemptValid) && unique(record.attempts.map(attempt => attempt.id))
    && (record.completedAt === null || (validDate(record.completedAt) && record.attempts.some(attempt => attempt.passed)));
}

const eventValid = event => isObject(event) && validDate(event.at) && isId(event.lessonId)
  && ['task', 'notes', 'assignment', 'assignment-part', 'assignment-review', 'attempt', 'review', 'complete', 'guided-practice'].includes(event.type)
  && (event.type !== 'attempt' || scoreValid(event.score));

function importLegacy(data, curriculum) {
  const state = freshState();
  state.legacyArchive = data;
  for (const lesson of curriculum.lessons) {
    if (!['day-01', 'day-02'].includes(lesson.id)) continue;
    const old = data.records[lesson.day];
    if (!old) continue;
    const record = emptyRecord();
    // Legacy positional tasks have an explicit map that survives future reordering.
    const map = lesson.id === 'day-01' ? ['views', 'requirements', 'invariant'] : ['resolve', 'messages', 'state'];
    record.tasks = [...new Set(old.tasks.flatMap(index => map[index] ? [map[index]] : []))];
    record.notes = old.notes;
    record.assignment = old.assignment;
    record.selfReviewed = old.reviewed && isText(old.assignment);
    record.attempts = old.attempts.map(attempt => ({
      id: randomUUID(), at: new Date(attempt.date).toISOString(), score: attempt.score,
      threshold: 80, passed: attempt.score >= 80, legacy: true, items: [], written: [], review: null
    })).sort((a, b) => a.at.localeCompare(b.at));
    if (isReady(lesson, record)) record.completedAt = record.attempts.find(attempt => attempt.passed)?.at ?? null;
    state.records[lesson.id] = record;
    for (const attempt of record.attempts) state.activity.push({ at: attempt.at, lessonId: lesson.id, type: 'attempt', score: attempt.score });
  }
  return state;
}

export function parseBackup(data, curriculum) {
  if (isLegacy(data)) return importLegacy(data, curriculum);
  assert(isObject(data) && data.format === 'system-design-academy' && data.version === 2 && isObject(data.state), 'Unsupported or malformed backup.');
  const { settings, records, activity, legacyArchive } = data.state;
  assert(isObject(settings) && scoreValid(settings.passingScore) && settings.passingScore > 0
    && isObject(records) && Object.entries(records).every(([id, record]) => isId(id) && recordValid(record))
    && isList(activity, eventValid) && (legacyArchive === undefined || isLegacy(legacyArchive)), 'Malformed backup; progress was not changed.');
  const state = { settings: { passingScore: settings.passingScore }, records, activity };
  if (legacyArchive) state.legacyArchive = legacyArchive;
  return state;
}
