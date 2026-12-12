import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { loadCurriculum } from './curriculum.js';
import { databasePath, freshState } from './database.js';
import { summarize } from './progress.js';

const curriculum = loadCurriculum();
const filename = databasePath();
let state = freshState();
if (existsSync(filename)) {
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    state = JSON.parse(db.prepare('SELECT payload FROM learner WHERE id = 1').get().payload);
  } finally {
    db.close();
  }
}
const { legacyArchive, ...learning } = state;
console.log(JSON.stringify({ persisted: existsSync(filename), current: summarize(curriculum, state), learning }, null, 2));
