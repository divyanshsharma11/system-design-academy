import { randomUUID } from 'node:crypto';
import { isObject, isId, isText, isList, unique } from './curriculum.js';

export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export const assert = (condition, message, status) => {
  if (!condition) throw new InputError(message, status);
};
export const scoreValid = value => Number.isInteger(value) && value >= 0 && value <= 100;
export const validText = value => typeof value === 'string' && value.length <= 50000;
export const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
export const emptyRecord = () => ({ tasks: [], notes: '', assignment: '', selfReviewed: false, attempts: [], completedAt: null, review: null });
export const getRecord = (state, id) => state.records[id] ?? emptyRecord();
export const isUnlocked = (lesson, state) => Boolean(getRecord(state, lesson.id).completedAt)
  || lesson.requires.every(id => Boolean(getRecord(state, id).completedAt));
export const isReady = (lesson, record) => lesson.tasks.every(task => record.tasks.includes(task.id))
  && isText(record.assignment) && record.selfReviewed;
export const bestScore = record => record.attempts.length ? Math.max(...record.attempts.map(attempt => attempt.score)) : null;

function studyDate(value) {
  const date = new Date(value);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function priorDate(day) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function streak(activity, now) {
  const days = new Set(activity.map(item => studyDate(item.at)));
  let day = studyDate(now);
  if (!days.has(day)) day = priorDate(day);
  let count = 0;
  while (days.has(day)) {
    count++;
    day = priorDate(day);
  }
  return count;
}

export function summarize(curriculum, state, now = new Date()) {
  let scoreTotal = 0;
  let attemptCount = 0;
  const topics = [];
  const lessons = curriculum.lessons.map(lesson => {
    const record = getRecord(state, lesson.id);
    const unlocked = isUnlocked(lesson, state);
    const latest = record.attempts.at(-1);
    const evidence = new Map(lesson.concepts.map(concept => [concept.id, {
      id: concept.id, title: concept.title, lessonId: lesson.id, correct: 0, total: 0, open: new Map()
    }]));
    for (const attempt of record.attempts) {
      scoreTotal += attempt.score;
      attemptCount++;
      for (const item of attempt.items ?? []) {
        const topic = evidence.get(item.topic);
        if (!topic) continue;
        topic.total++;
        if (item.correct) {
          topic.correct++;
          topic.open.delete(item.id);
        } else {
          topic.open.set(item.id, { prompt: item.prompt, explanation: item.explanation, refs: item.refs });
        }
      }
    }
    for (const topic of evidence.values()) {
      if (topic.total) topics.push({ ...topic, open: [...topic.open.values()] });
    }
    const completed = Boolean(record.completedAt);
    const ready = isReady(lesson, record);
    const attemptPass = record.attempts.some(attempt => attempt.passed);
    const latestPassingAttempt = record.attempts.findLast(attempt => attempt.passed);
    const reviewed = record.review?.verdict === 'demonstrated'
      && latestPassingAttempt?.review?.verdict === 'demonstrated';
    return {
      id: lesson.id, day: lesson.day, completed, unlocked, ready, attemptPass,
      demonstrated: ready && reviewed, best: bestScore(record), latest: latest?.score ?? null,
      attemptCount: record.attempts.length, tasksDone: lesson.tasks.filter(task => record.tasks.includes(task.id)).length
    };
  });
  const tracks = Object.fromEntries(['HLD', 'LLD'].map(track => {
    const matches = curriculum.lessons.filter(lesson => lesson.tracks.includes(track));
    return [track, { total: matches.length, completed: matches.filter(lesson => lessons.find(row => row.id === lesson.id).completed).length }];
  }));
  return {
    lessons, tracks, current: lessons.find(lesson => lesson.unlocked && !lesson.completed)?.id ?? null,
    completed: lessons.filter(lesson => lesson.completed).length,
    available: lessons.filter(lesson => lesson.unlocked).length,
    total: lessons.length, attemptCount,
    average: attemptCount ? Math.round(scoreTotal / attemptCount) : null,
    streak: streak(state.activity, now),
    topics: topics.sort((a, b) => b.open.length - a.open.length || b.total - a.total),
    history: [...state.activity].sort((a, b) => b.at.localeCompare(a.at))
  };
}

export function assessmentFor(lesson) {
  return {
    revision: lesson.revision,
    questions: lesson.questions.map(({ id, type, prompt, options }) => ({ id, type, prompt, options })),
    written: lesson.written
  };
}

function grade(lesson, action, threshold, now) {
  assert(action.assessmentRevision === lesson.revision, 'The assessment was updated. Start a new attempt.', 409);
  assert(isObject(action.answers) && Object.keys(action.answers).length === lesson.questions.length, 'Answer all objective questions.');
  assert(isObject(action.written) && Object.keys(action.written).length === lesson.written.length, 'Answer all written questions.');
  const items = lesson.questions.map(({ id, topic, prompt, options, key, explanation, refs, type }) => {
    const selected = action.answers[id];
    assert(isList(selected, isId) && unique(selected) && selected.length
      && (type === 'multiple' || selected.length === 1)
      && selected.every(choice => options.some(option => option.id === choice)), 'Invalid answer for ' + id + '.');
    const correct = key.length === selected.length && key.every(choice => selected.includes(choice));
    const labels = choices => choices.map(choice => options.find(option => option.id === choice).label);
    return { id, topic, prompt, selected: labels(selected), expected: labels(key), correct, explanation, refs };
  });
  const written = lesson.written.map(question => {
    const answer = action.written[question.id];
    assert(validText(answer) && isText(answer), 'Write a response for each rubric question.');
    return { ...question, answer };
  });
  const correct = items.filter(item => item.correct).length;
  const score = Math.round(correct / items.length * 100);
  return { id: randomUUID(), at: now, assessmentRevision: lesson.revision, threshold, score, correct,
    total: items.length, passed: correct * 100 >= threshold * items.length, items, written, review: null };
}

export function applyAction(curriculum, state, action, now = new Date().toISOString()) {
  assert(isObject(action), 'Invalid progress action.');
  if (action.type === 'settings') {
    assert(scoreValid(action.passingScore) && action.passingScore > 0, 'Set a passing score from 1 to 100.');
    state.settings.passingScore = action.passingScore;
    return;
  }
  const lesson = curriculum.lessons.find(lesson => lesson.id === action.lessonId);
  assert(lesson, 'Unknown lesson.', 404);
  assert(isUnlocked(lesson, state), 'Complete the prerequisite lesson first.', 409);
  const record = state.records[lesson.id] ??= emptyRecord();
  const event = { lessonId: lesson.id, at: now, type: action.type };
  switch (action.type) {
    case 'task': {
      assert(lesson.tasks.some(task => task.id === action.taskId) && typeof action.checked === 'boolean', 'Invalid study task.');
      if (record.tasks.includes(action.taskId) === action.checked) return;
      record.tasks = action.checked ? [...record.tasks, action.taskId] : record.tasks.filter(id => id !== action.taskId);
      break;
    }
    case 'notes':
      assert(validText(action.text), 'Notes are too long or invalid.');
      if (record.notes === action.text) return;
      record.notes = action.text;
      break;
    case 'assignment':
      assert(validText(action.text) && typeof action.selfReviewed === 'boolean'
        && (!action.selfReviewed || isText(action.text)), 'Write the assignment before confirming self-review.');
      if (record.assignment === action.text && record.selfReviewed === action.selfReviewed) return;
      if (record.assignment !== action.text) record.review = null;
      record.assignment = action.text;
      record.selfReviewed = action.selfReviewed;
      break;
    case 'attempt': {
      assert(isReady(lesson, record), 'Finish the study checklist and save your self-reviewed assignment first.', 409);
      const result = grade(lesson, action, state.settings.passingScore, now);
      record.attempts.push(result);
      event.score = result.score;
      break;
    }
    case 'review': {
      assert(validText(action.feedback) && isText(action.feedback) && ['demonstrated', 'revise'].includes(action.verdict), 'Enter feedback and a rubric verdict.');
      const target = action.attemptId ? record.attempts.find(attempt => attempt.id === action.attemptId && attempt.written?.length) : record;
      assert(target && (target !== record || isText(record.assignment)), 'Save the work to review first.');
      target.review = { at: now, verdict: action.verdict, feedback: action.feedback };
      break;
    }
    default:
      throw new InputError('Unknown progress action.');
  }
  state.activity.push(event);
  if (!record.completedAt && isReady(lesson, record) && record.attempts.some(attempt => attempt.passed)) {
    record.completedAt = now;
    state.activity.push({ at: now, lessonId: lesson.id, type: 'complete' });
  }
}
