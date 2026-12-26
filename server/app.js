import express from 'express';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { publicCurriculum } from './curriculum.js';
import {
  applyAction,
  assessmentFor,
  assert,
  getRecord,
  InputError,
  isReady,
  isUnlocked,
  summarize
} from './progress.js';
import { makeBackup, parseBackup } from './backup.js';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const contract = readFileSync(new URL('../openapi.json', import.meta.url), 'utf8');

export function createApp(store, curriculum) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const allowed = ['127.0.0.1', 'localhost'].map(host => host + ':' + req.socket.localPort);
    const host = req.headers.host;
    if (!allowed.includes(host)) {
      return res.status(403).json({ error: 'Use the local Academy address.' });
    }
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    next();
  });
  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD'].includes(req.method)) {
      const origin = req.headers.origin;
      assert(!origin || origin === 'http://' + req.headers.host, 'Cross-origin writes are forbidden.', 403);
      assert(req.is('application/json'), 'Send the request as JSON.', 415);
    }
    next();
  });
  api.use(express.json({ limit: '16mb' }));

  const snapshot = row => {
    const { legacyArchive, ...state } = row.state;
    return {
      revision: row.revision, state, summary: summarize(curriculum, state),
      legacy: legacyArchive ? { extra: legacyArchive.extra.map(({ id, title }) => ({ day: id, title })) } : null
    };
  };

  const mutate = (req, res, change) => {
    const row = store.read();
    assert(Number.isSafeInteger(req.body?.revision) && req.body.revision >= 0, 'Provide the saved progress revision.');
    assert(req.body.revision === row.revision, 'Progress changed elsewhere. Reload this page and retry.', 409);
    const saved = store.write(row.revision, change(row.state));
    assert(saved, 'Progress changed elsewhere. Reload this page and retry.', 409);
    res.json(snapshot(saved));
  };

  api.get('/curriculum', (_req, res) => res.json(publicCurriculum(curriculum)));
  api.get('/progress', (_req, res) => res.json(snapshot(store.read())));
  api.post('/progress', (req, res) => mutate(req, res, state => {
    applyAction(curriculum, state, req.body.action);
    return state;
  }));
  api.get('/lessons/:id/assessment', (req, res) => {
    const lesson = curriculum.lessons.find(item => item.id === req.params.id);
    assert(lesson, 'Unknown lesson.', 404);
    const { state } = store.read();
    assert(isUnlocked(lesson, state) && isReady(lesson, getRecord(state, lesson.id)),
      'Finish the study checklist and save your self-reviewed assignment first.', 409);
    res.json(assessmentFor(lesson));
  });
  api.get('/backup', (_req, res) => {
    res.attachment('system-design-progress.json').json(makeBackup(store.read().state));
  });
  api.put('/backup', (req, res) => mutate(req, res, () => parseBackup(req.body.backup, curriculum)));
  api.get('/openapi.json', (_req, res) => res.type('json').send(contract));
  api.use((_req, res) => res.status(404).json({ error: 'Unknown API route.' }));
  app.use('/api', api);
  app.get('/demo/appointments/:id', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.query.simulate === 'error') return res.status(500).json({ error: 'Simulated processing failure' });
    if (req.params.id !== '42') return res.status(404).json({ error: 'Appointment not found' });
    res.json({ id: 42, slot: '09:00', status: 'confirmed', example: true });
  });
  app.use(express.static(dist));
  app.use((_req, res) => res.status(404).send('Academy page not found.'));
  app.use((error, _req, res, _next) => {
    if (error instanceof InputError) return res.status(error.status).json({ error: error.message });
    if (error.status === 400) return res.status(400).json({ error: 'Invalid JSON request.' });
    if (error.status === 413) return res.status(413).json({ error: 'The backup exceeds the 16 MB request limit.' });
    console.error(error);
    res.status(500).json({ error: 'The Academy could not process the request. Check the server console.' });
  });
  return app;
}
