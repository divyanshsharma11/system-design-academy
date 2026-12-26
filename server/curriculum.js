import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const isId = value => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  && !['constructor', 'prototype'].includes(value);
export const isText = value => typeof value === 'string' && value.trim().length > 0;
export const isList = (value, check) => Array.isArray(value) && value.every(check);
export const positive = value => Number.isSafeInteger(value) && value > 0;
export const unique = value => new Set(value).size === value.length;
const nonempty = (value, check) => isList(value, check) && value.length > 0;
const ids = value => isList(value, isId) && unique(value);
const rows = (value, check) => nonempty(value, row => isObject(row) && isId(row.id) && check(row))
  && unique(value.map(row => row.id));
export const difficulties = ['straightforward', 'intermediate', 'tricky'];
const levelOk = row => row.level === undefined || difficulties.includes(row.level);
const hasText = (row, fields) => fields.every(field => isText(row[field]));

export function loadCurriculum(directory = fileURLToPath(new URL('../curriculum/', import.meta.url))) {
  const read = filename => JSON.parse(readFileSync(join(directory, filename), 'utf8'));
  const sources = read('sources.json');
  const lessons = readdirSync(join(directory, 'lessons')).filter(name => name.endsWith('.json'))
    .map(name => read(join('lessons', name)));
  validateCurriculum(lessons, sources);
  return { lessons: lessons.sort((a, b) => a.day - b.day), sources };
}

export function validateCurriculum(lessons, sources) {
  const date = /^\d{4}-\d{2}-\d{2}$/;
  const sourceValid = (id, source) => isId(id) && isObject(source) && source.id === id
    && hasText(source, ['title', 'publisher', 'url', 'section', 'why', 'verifiedOn'])
    && URL.canParse(source.url) && new URL(source.url).protocol === 'https:'
    && source.status === 'Verified' && date.test(source.verifiedOn)
    && positive(source.minutes) && typeof source.required === 'boolean';
  if (!isObject(sources) || !Object.entries(sources).every(([id, source]) => sourceValid(id, source))) {
    throw new Error('Invalid curriculum source registry.');
  }
  if (!rows(lessons, lesson => positive(lesson.day)) || !unique(lessons.map(lesson => lesson.day))) {
    throw new Error('Invalid or duplicate curriculum lesson IDs or day numbers.');
  }
  const days = new Map(lessons.map(lesson => [lesson.id, lesson.day]));
  for (const lesson of lessons) {
    const inSources = refs => ids(refs) && refs.length > 0 && refs.every(id => Object.hasOwn(sources, id));
    const refs = value => inSources(value) && value.every(id => lesson.resources.includes(id));
    const topics = value => ids(value) && value.length > 0
      && value.every(id => lesson.concepts.some(concept => concept.id === id));
    const rubric = value => nonempty(value, isText);
    // Optional assignment parts: each has a stable ID, a title and a prompt, and may name the guided step it follows.
    const assignmentParts = value => value === undefined || rows(value, part => hasText(part, ['title', 'prompt']) && (part.items === undefined || nonempty(part.items, isText))
      && (part.afterStep === undefined || (Array.isArray(lesson.path) && lesson.path.some(section => section.id === part.afterStep))));
    const question = row => topics([row.topic]) && hasText(row, ['prompt', 'explanation']) && refs(row.refs)
      && ['single', 'multiple', 'truefalse'].includes(row.type)
      && rows(row.options, option => isText(option.label)) && row.options.length >= 2
      && ids(row.key) && row.key.every(id => row.options.some(option => option.id === id))
      && (row.type === 'multiple' ? row.key.length >= 2 : row.key.length === 1)
      && (row.type !== 'truefalse' || row.options.length === 2) && levelOk(row);
    const check = row => hasText(row, ['prompt', 'feedback'])
      && rows(row.options, option => isText(option.label) && (option.why === undefined || isText(option.why)))
      && row.options.length >= 2 && row.options.some(option => option.id === row.answer) && levelOk(row);
    // Display hints. The lesson says which words are defined terms; each must really appear in the text it belongs to.
    const termsOk = (row, text) => row.terms === undefined || (isText(text) && nonempty(row.terms, term => isText(term) && text.includes(term)));
    const flag = value => value === undefined || typeof value === 'boolean';
    const block = row => isObject(row) && isText(row.heading) && (row.kind === undefined || ['example', 'watch'].includes(row.kind))
      && (isText(row.text) || nonempty(row.list, isText)) && (row.text === undefined || isText(row.text))
      && (row.note === undefined || isText(row.note)) && flag(row.labels) && flag(row.ordered) && termsOk(row, row.text);
    const section = row => ['foundations', 'applying', 'advanced'].includes(row.level) && hasText(row, ['title', 'goal'])
      && (row.taskId === undefined || (Array.isArray(lesson.tasks) && lesson.tasks.some(task => task.id === row.taskId)))
      && nonempty(row.blocks, block) && rows(row.checks, check) && refs(row.refs);
    const validPath = lesson.path === undefined || (rows(lesson.path, section)
      && unique(lesson.path.flatMap(item => item.checks.map(row => row.id))));
    // A guided lesson derives its reading time from its text, so it needs no authored `minutes`; other lessons still do.
    const minutesOk = lesson.path !== undefined ? lesson.minutes === undefined || positive(lesson.minutes) : positive(lesson.minutes);
    const valid = validPath && positive(lesson.revision) && minutesOk && hasText(lesson, ['title', 'summary'])
      && ids(lesson.requires) && lesson.requires.every(id => days.has(id) && days.get(id) < lesson.day)
      && nonempty(lesson.tracks, track => ['HLD', 'LLD'].includes(track)) && unique(lesson.tracks)
      && nonempty(lesson.objectives, isText) && inSources(lesson.resources)
      && rows(lesson.concepts, row => hasText(row, ['title', 'definition', 'mechanism', 'example', 'tradeoffs', 'use', 'avoid', 'misconception']) && refs(row.refs) && termsOk(row, row.definition))
      && rows(lesson.tasks, row => hasText(row, ['label', 'description']) && topics(row.topics))
      && isObject(lesson.diagram) && isText(lesson.diagram.caption) && nonempty(lesson.diagram.steps, isText)
      && isObject(lesson.assignment) && hasText(lesson.assignment, ['title', 'brief'])
      && rubric(lesson.assignment.rubric) && rubric(lesson.assignment.requirements) && assignmentParts(lesson.assignment.parts)
      && rows(lesson.questions, question) && rows(lesson.written, row => isText(row.prompt) && rubric(row.rubric));
    if (!valid) throw new Error('Invalid content or prerequisites in ' + lesson.id + '.');
  }
}

// Planning assumption, not a measurement: explanation text is read at this speed. Answering time is not estimated.
export const readingWordsPerMinute = 200;
const wordCount = text => (text.match(/\S+/g) ?? []).length;
const minutesFor = words => Math.max(1, Math.ceil(words / readingWordsPerMinute));

// Words the learner reads in a guided section: its goal, block headings, paragraphs, list items and notes (not the questions).
export function explanationWords(section) {
  return wordCount(section.goal) + section.blocks.reduce((total, block) => total + wordCount(block.heading)
    + (block.text ? wordCount(block.text) : 0) + (block.list ?? []).reduce((sum, item) => sum + wordCount(item), 0)
    + (block.note ? wordCount(block.note) : 0), 0);
}

function withTiming(lesson) {
  if (!lesson.path) return lesson;
  const words = lesson.path.map(explanationWords);
  return {
    ...lesson,
    path: lesson.path.map((section, index) => ({ ...section, readMinutes: minutesFor(words[index]) })),
    timing: {
      readMinutes: minutesFor(words.reduce((sum, count) => sum + count, 0)), steps: lesson.path.length,
      questions: lesson.path.reduce((sum, section) => sum + section.checks.length, 0), wordsPerMinute: readingWordsPerMinute
    }
  };
}

export function publicCurriculum({ lessons, sources }) {
  return {
    sources,
    lessons: lessons.map(({ questions, written, ...lesson }) => ({
      ...withTiming(lesson),
      quiz: { objectiveCount: questions.length, writtenCount: written.length }
    }))
  };
}
