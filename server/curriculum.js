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
    const question = row => topics([row.topic]) && hasText(row, ['prompt', 'explanation']) && refs(row.refs)
      && ['single', 'multiple', 'truefalse'].includes(row.type)
      && rows(row.options, option => isText(option.label)) && row.options.length >= 2
      && ids(row.key) && row.key.every(id => row.options.some(option => option.id === id))
      && (row.type === 'multiple' ? row.key.length >= 2 : row.key.length === 1)
      && (row.type !== 'truefalse' || row.options.length === 2);
    const valid = positive(lesson.revision) && positive(lesson.minutes) && hasText(lesson, ['title', 'summary'])
      && ids(lesson.requires) && lesson.requires.every(id => days.has(id) && days.get(id) < lesson.day)
      && nonempty(lesson.tracks, track => ['HLD', 'LLD'].includes(track)) && unique(lesson.tracks)
      && nonempty(lesson.objectives, isText) && inSources(lesson.resources)
      && rows(lesson.concepts, row => hasText(row, ['title', 'definition', 'mechanism', 'example', 'tradeoffs', 'use', 'avoid', 'misconception']) && refs(row.refs))
      && rows(lesson.tasks, row => hasText(row, ['label', 'description']) && topics(row.topics))
      && isObject(lesson.diagram) && isText(lesson.diagram.caption) && nonempty(lesson.diagram.steps, isText)
      && isObject(lesson.assignment) && hasText(lesson.assignment, ['title', 'brief'])
      && rubric(lesson.assignment.rubric) && rubric(lesson.assignment.requirements)
      && rows(lesson.questions, question) && rows(lesson.written, row => isText(row.prompt) && rubric(row.rubric));
    if (!valid) throw new Error('Invalid content or prerequisites in ' + lesson.id + '.');
  }
}

export function publicCurriculum({ lessons, sources }) {
  return {
    sources,
    lessons: lessons.map(({ questions, written, ...lesson }) => ({
      ...lesson,
      quiz: { objectiveCount: questions.length, writtenCount: written.length }
    }))
  };
}
