import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const packageName = 'system-design-academy';
const npm = process.env.npm_execpath;

function runNpm(cwd, ...args) {
  return execFileSync(process.execPath, [npm, ...args], { cwd, encoding: 'utf8' });
}

async function availablePort() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return port;
}

async function withInstalledServer(cli, cwd, environment, check) {
  const port = await availablePort();
  const origin = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, [cli], {
    cwd, env: { ...environment, ACADEMY_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe']
  });
  let diagnostics = '';
  child.stdout.on('data', chunk => { diagnostics += chunk; });
  child.stderr.on('data', chunk => { diagnostics += chunk; });
  const closed = once(child, 'close');
  try {
    for (let tries = 0; tries < 60; tries++) {
      if (child.exitCode !== null) throw new Error('Installed CLI exited early: ' + diagnostics);
      const response = await fetch(origin + '/api/progress').catch(() => null);
      if (response?.ok) {
        await check(origin, await response.json());
        return;
      }
      await delay(100);
    }
    throw new Error('Installed CLI did not start: ' + diagnostics);
  } finally {
    child.kill();
    await closed;
  }
}

test('npm tarball includes only the distribution and starts with durable per-user progress', { timeout: 120000 }, async t => {
  assert.ok(npm, 'Run this test through npm run test:package.');
  const parent = realpathSync(tmpdir());
  const scratch = mkdtempSync(join(parent, 'academy-package-test-'));
  t.after(() => {
    const resolved = realpathSync(scratch);
    assert.equal(dirname(resolved), parent);
    assert.match(basename(resolved), /^academy-package-test-[a-z0-9]+$/i);
    rmSync(resolved, { recursive: true, force: true });
  });
  const [packed] = JSON.parse(runNpm(process.cwd(), 'pack', '--json', '--pack-destination', scratch));
  const files = packed.files.map(file => file.path);
  assert.deepEqual(files.filter(file => file.endsWith('.md')), ['README.md']);
  for (const required of ['LICENSE', 'package.json', 'bin/system-design-academy.js', 'dist/index.html', 'openapi.json',
    'server/index.js', 'curriculum/lessons/day-01.json', 'curriculum/lessons/day-02.json', 'curriculum/sources.json']) {
    assert.ok(files.includes(required), 'Missing packaged file: ' + required);
  }
  assert.ok(files.every(file => /^(README\.md|LICENSE|package\.json|openapi\.json|(?:bin|dist|server|curriculum|docs\/screenshots)\/.*)$/.test(file)));

  const consumer = join(scratch, 'consumer');
  mkdirSync(consumer);
  runNpm(consumer, 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev', join(scratch, packed.filename));
  const exec = (...args) => runNpm(consumer, 'exec', '--offline', '--', packageName, ...args);
  assert.match(exec('--help'), /Ctrl\+C/);
  assert.equal(exec('--version').trim(), packed.version);

  const installed = join(consumer, 'node_modules', packageName);
  const readme = readFileSync(join(installed, 'README.md'), 'utf8');
  const images = [...readme.matchAll(/!\[[^\]]*\]\(https:\/\/raw\.githubusercontent\.com\/divyanshsharma11\/system-design-academy\/main\/(docs\/screenshots\/[^)]+)\)/g)];
  assert.equal(images.length, 3);
  for (const [, imagePath] of images) {
    assert.ok(files.includes(imagePath), 'Screenshot missing from tarball: ' + imagePath);
    assert.ok(existsSync(join(installed, imagePath)), 'Screenshot missing after installation: ' + imagePath);
  }
  const cli = join(installed, 'bin', packageName + '.js');
  const profile = join(scratch, 'profile');
  const database = join(profile, packageName, 'academy.sqlite');
  const env = { ...process.env };
  delete env.ACADEMY_DB;
  if (process.platform === 'win32') env.LOCALAPPDATA = profile;
  else if (process.platform === 'darwin') env.ACADEMY_DB = database;
  else env.XDG_DATA_HOME = profile;

  await withInstalledServer(cli, consumer, env, async (origin, snapshot) => {
    assert.equal(snapshot.summary.current, 'day-01');
    assert.equal(snapshot.summary.attemptCount, 0);
    assert.ok(existsSync(database));
    assert.ok(!existsSync(join(installed, 'data', 'academy.sqlite')));
    const html = await (await fetch(origin)).text();
    const bundle = html.match(/src="(\/assets\/[^" ]+\.js)"/)?.[1];
    assert.ok(bundle);
    assert.equal((await fetch(origin + bundle)).status, 200);
    assert.equal((await (await fetch(origin + '/api/curriculum')).json()).lessons.length, 2);
    assert.equal((await fetch(origin + '/api/openapi.json')).status, 200);
    const save = await fetch(origin + '/api/progress', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: snapshot.revision, action: { type: 'notes', lessonId: 'day-01', text: 'Synthetic package test note' } })
    });
    assert.equal(save.status, 200);
  });
  await withInstalledServer(cli, consumer, env, async (_origin, snapshot) => {
    assert.equal(snapshot.state.records['day-01'].notes, 'Synthetic package test note');
  });
});
