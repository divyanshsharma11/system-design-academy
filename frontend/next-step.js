// Guided-step answers and "what comes next". Pure functions (no React), so the unit tests can run them.
export const savedAnswer = (record, check) => record.guidedPractice?.[check.id];
export const isRight = (record, check) => savedAnswer(record, check)?.answer === check.answer;
export const sectionDone = (section, record) => section.checks.every(check => isRight(record, check));

// The one thing to offer after the step at index `current`. It is the next step that is not complete, looking
// forward first and then back to any earlier gap. When every step is complete it is the first unfinished thing
// after the steps: the assignment, the remaining study tasks, then the assessment. `back` is true when the
// step offered comes before the current one. `row` is the lesson's row from the progress summary.
export function nextAfterStep(lesson, record, row, current) {
  const path = lesson.path ?? [];
  for (let offset = 1; offset < path.length; offset++) {
    const index = (current + offset) % path.length;
    if (!sectionDone(path[index], record)) return { kind: 'step', index, back: index < current };
  }
  // `row.assignment` is present when the lesson splits its assignment into parts; `earlier` is text saved before the split.
  const parts = row.assignment?.parts ?? 0;
  const written = row.assignment?.written ?? 0;
  const earlier = Boolean((record.assignment ?? '').trim());
  const complete = earlier || (parts > 0 && written === parts);
  if (!(record.selfReviewed && complete)) return { kind: 'assignment', started: earlier || written > 0, parts, written };
  if (!row.ready) return { kind: 'tasks' };
  if (!row.attemptPass) return { kind: 'assessment', attempted: row.attemptCount > 0 };
  return { kind: 'finished' };
}
