import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

function userDataDirectory() {
  const home = homedir();
  if (process.platform === 'win32') {
    const appData = process.env.LOCALAPPDATA;
    return appData && isAbsolute(appData) ? appData : join(home, 'AppData', 'Local');
  }
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support');
  const xdg = process.env.XDG_DATA_HOME;
  return xdg && isAbsolute(xdg) ? xdg : join(home, '.local', 'share');
}

export function databasePath() {
  if (process.env.ACADEMY_DB) return resolve(process.env.ACADEMY_DB);
  return join(userDataDirectory(), 'system-design-academy', 'academy.sqlite');
}

export const freshState = () => ({ settings: { passingScore: 80 }, records: {}, activity: [] });

const migrations = [
  'CREATE TABLE learner (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL CHECK (json_valid(payload)))',
  'ALTER TABLE learner ADD COLUMN revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)'
];

export function openStore(filename) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename, { timeout: 5000 });
  try {
    db.exec('BEGIN IMMEDIATE');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version > migrations.length) throw new Error('This database requires a newer Academy version.');
    for (let index = version; index < migrations.length; index++) {
      db.exec(migrations[index]);
      db.exec('PRAGMA user_version = ' + (index + 1));
    }
    db.prepare('INSERT OR IGNORE INTO learner (id, payload) VALUES (1, ?)').run(JSON.stringify(freshState()));
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  return {
    read() {
      const { revision, payload } = db.prepare('SELECT revision, payload FROM learner WHERE id = 1').get();
      return { revision, state: JSON.parse(payload) };
    },
    write(revision, state) {
      const result = db.prepare('UPDATE learner SET payload = ?, revision = revision + 1 WHERE id = 1 AND revision = ?')
        .run(JSON.stringify(state), revision);
      return result.changes === 1 ? { revision: revision + 1, state } : null;
    },
    close: () => db.close()
  };
}
