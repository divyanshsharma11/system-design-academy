import { existsSync } from 'node:fs';
import { loadCurriculum } from './curriculum.js';
import { databasePath, openStore } from './database.js';
import { createApp } from './app.js';

const port = Number(process.env.ACADEMY_PORT ?? 4317);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ACADEMY_PORT must be a valid TCP port.');
if (!existsSync(new URL('../dist/index.html', import.meta.url))) throw new Error('Build the frontend with npm run build first.');
const curriculum = loadCurriculum();
const store = openStore(databasePath());
const server = createApp(store, curriculum).listen(port, '127.0.0.1', () => {
  console.log('System Design Academy is running at http://127.0.0.1:' + port);
});
server.once('error', error => {
  console.error(error.message);
  store.close();
  process.exitCode = 1;
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => store.close()));
}
