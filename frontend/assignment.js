// Assignment parts (pure, so the unit tests can run them). A lesson may split its assignment into saved parts
// (`lesson.assignment.parts`, saved in `record.assignmentParts`). Text saved before the split stays in
// `record.assignment` as an earlier combined draft and still counts.
export const partsOf = lesson => lesson.assignment.parts ?? [];
export const partText = (record, part) => record.assignmentParts?.[part.id]?.text ?? '';
export const partSavedAt = (record, part) => record.assignmentParts?.[part.id]?.at ?? null;
export const writtenParts = (lesson, record) => partsOf(lesson).filter(part => partText(record, part).trim());

// The whole answer as one text, for the "download for review" file: written parts in order, then any earlier draft.
export function answerForReview(lesson, record) {
  const parts = partsOf(lesson);
  if (!parts.length) return record.assignment;
  const sections = parts.flatMap((part, index) => partText(record, part).trim()
    ? ['## Part ' + (index + 1) + ': ' + part.title + '\n\n' + partText(record, part)] : []);
  if (record.assignment.trim()) sections.push('## Earlier combined draft\n\n' + record.assignment);
  return sections.join('\n\n');
}

// The unwritten part that follows the given guided step, to offer while that step is fresh. Nothing is offered
// to a learner who already has an earlier combined draft, because that draft already counts.
export function partAfterStep(lesson, record, section) {
  if (record.assignment?.trim()) return null;
  const parts = partsOf(lesson);
  const index = parts.findIndex(part => part.afterStep === section.id && !partText(record, part).trim());
  return index === -1 ? null : { part: parts[index], number: index + 1 };
}

// True when a part was saved after the recorded review, so the review does not cover it.
export const reviewMissesParts = (lesson, record) => Boolean(record.review) && partsOf(lesson)
  .some(part => (partSavedAt(record, part) ?? '') > record.review.at);
