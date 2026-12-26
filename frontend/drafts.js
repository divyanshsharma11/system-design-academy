// Unsaved drafts live in this browser's localStorage, one entry per lesson. They are kept apart from the saved
// learner record on purpose: a draft never counts as a saved assignment, a self-review or an assessment answer.
// localStorage belongs to one browser profile and one address (127.0.0.1 and the port), so drafts are not part of
// backups or exports and do not follow the learner to another browser.
const prefix = 'academy.drafts.v1.';
const keyFor = lessonId => prefix + lessonId;
const isPlain = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function draftsAvailable() {
  try {
    const probe = prefix + 'probe';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

export function readDraft(lessonId) {
  try {
    const value = JSON.parse(window.localStorage.getItem(keyFor(lessonId)));
    return isPlain(value) ? value : {};
  } catch {
    return {};
  }
}

// Merge a patch into a lesson's draft. A field set to undefined is removed; when nothing is left, the entry is removed.
export function updateDraft(lessonId, patch) {
  try {
    const next = { ...readDraft(lessonId), ...patch };
    delete next.at;
    for (const field of Object.keys(next)) if (next[field] === undefined) delete next[field];
    if (Object.keys(next).length === 0) window.localStorage.removeItem(keyFor(lessonId));
    else window.localStorage.setItem(keyFor(lessonId), JSON.stringify({ ...next, at: new Date().toISOString() }));
    return true;
  } catch {
    return false;
  }
}

// The text to start from: the stored draft when it is text, otherwise the saved value.
export const restoredText = (draftValue, savedValue) => typeof draftValue === 'string' ? draftValue : savedValue;

// Keep only answers that still match the loaded assessment (same revision, known questions and options).
export function restoredQuiz(draft, assessment) {
  const stored = draft?.quiz;
  const none = { answers: {}, written: {}, restored: false };
  if (!isPlain(stored) || stored.revision !== assessment.revision) return none;
  const answers = {};
  for (const question of assessment.questions) {
    const picked = stored.answers?.[question.id];
    if (!Array.isArray(picked)) continue;
    const valid = picked.filter(id => question.options.some(option => option.id === id));
    if (valid.length) answers[question.id] = question.type === 'multiple' ? valid : valid.slice(0, 1);
  }
  const written = {};
  for (const question of assessment.written) {
    const text = stored.written?.[question.id];
    if (typeof text === 'string' && text) written[question.id] = text;
  }
  return { answers, written, restored: Object.keys(answers).length > 0 || Object.keys(written).length > 0 };
}
