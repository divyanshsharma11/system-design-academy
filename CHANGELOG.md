# Changelog

## 0.2.0

Ported from the design work done in the separate working copy. Progress saved by 0.1.x opens unchanged and no database migration is needed. Version 1 and 0.1.x backups still restore.

- Guided lessons. Day 1 and Day 2 now have an in-app path of eight steps each, with a plain-language explanation, a worked example, a common-mistake note and check questions with explanations for wrong answers. Study tasks are earned automatically when every check in their steps is answered correctly. Earlier manual ticks still count.
- Day 1 assessment grows from 5 to 13 objective questions, ordered from straightforward to tricky and labelled by difficulty, including select-all-that-apply. The original five keep their IDs and wording. The Day 1 assessment revision is now 2, so an assessment opened before updating must be reopened before it can be submitted. Existing attempts are kept.
- Day 1 assignment is written in four saved parts, one per requirement. A combined draft saved earlier still counts.
- Autosaved drafts for notes, assignment parts and assessment answers, kept in this browser's local storage until saved. They are not in backups. The leave-page warning for unsaved lesson changes remains.
- Dashboard: welcome-back card with the next unfinished step, a "Next up" block after each step, and "Days you've studied" in place of the study streak.
- Visual redesign with a teal accent, a top navigation bar, and a System, Light or Dark theme choice that is kept in this browser only.
- Lesson text shows reading time derived from the text instead of hand-written estimates.
- README and screenshots updated to the new design. The screenshots show made-up progress.
- Two new curriculum fields: `path` (guided steps) and `assignment.parts`. Day 2 gains four optional sources and Day 1 gains the PostgreSQL transaction-isolation reference.

## 0.1.3

- Update the npm installation instructions.
- Add Node.js and CI badges.
- Run the build and automated tests in GitHub Actions.

## Existing features

Features already present before these changes:

- Two lessons on system design fundamentals and the HTTPS request lifecycle.
- Study checklists, assignments and quizzes.
- Local progress storage in SQLite, with JSON backup and restore.
- npm CLI and browser-based learning interface.

See the [commit history](https://github.com/divyanshsharma11/system-design-academy/commits/main/) for earlier changes.
