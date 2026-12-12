import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.js';
import { openStore } from '../server/database.js';
import { loadCurriculum } from '../server/curriculum.js';

const store = openStore(':memory:');
const server = createApp(store, loadCurriculum()).listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch(process.env.ACADEMY_EDGE_PATH
    ? { executablePath: process.env.ACADEMY_EDGE_PATH } : { channel: 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.getByRole('heading', { name: 'Learning dashboard' }).waitFor();
  mkdirSync('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/dashboard.png', fullPage: true });
  assert.equal(await page.getByText('No attempt', { exact: true }).count(), 2);

  await page.getByRole('link', { name: 'Curriculum', exact: true }).click();
  await page.getByText('Locked', { exact: true }).waitFor();
  await page.goto(base + '/#lesson/day-02');
  await page.getByText('Complete the prerequisite lesson first.').waitFor();
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await page.getByRole('link', { name: 'Continue learning' }).click();
  await page.getByRole('heading', { name: 'Study checklist' }).waitFor();
  for (const title of ['Architecture and design views', 'Requirements and performance', 'Trade-offs and invariants']) {
    await page.getByRole('checkbox', { name: new RegExp(title) }).check();
  }
  await page.getByRole('link', { name: 'Notes', exact: true }).click();
  await page.getByRole('textbox', { name: 'Lesson notes' }).fill('Unsaved note');
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: 'Lesson notes' }).inputValue(), 'Unsaved note');
  await page.getByRole('textbox', { name: 'Lesson notes' }).fill('Synthetic saved note');
  await page.getByRole('button', { name: 'Save notes' }).click();
  await page.getByText('Notes saved.').waitFor();
  await page.reload();
  await page.getByRole('textbox', { name: 'Lesson notes' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Lesson notes' }).inputValue(), 'Synthetic saved note');
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  await page.getByRole('textbox', { name: 'Assignment response' }).fill('Test design with a single writer invariant.');
  await page.getByRole('checkbox', { name: /I finished the assignment/ }).check();
  await page.getByRole('button', { name: 'Save assignment' }).click();
  await page.getByText('Assignment saved.').waitFor();
  await page.getByText('Record assignment review', { exact: true }).click();
  await page.getByLabel('Rubric verdict').selectOption('demonstrated');
  await page.getByLabel('Tutor feedback').fill('Synthetic evidence for the assignment rubric.');
  await page.getByRole('button', { name: 'Save rubric review' }).click();
  await page.getByText('Synthetic evidence for the assignment rubric.', { exact: false }).waitFor();

  await page.getByRole('link', { name: 'Assessment', exact: true }).click();
  async function answer(passes) {
    await page.getByRole('button', { name: passes ? 'Retake assessment' : 'Start assessment' }).click();
    assert.equal(await page.getByText('Expected', { exact: true }).count(), 0);
    const radio = name => page.getByRole('radio', { name, exact: true }).check();
    await radio('A diagram showing browser, service and storage');
    await page.getByRole('checkbox', { name: 'A patient can list slots', exact: true }).check();
    if (passes) await page.getByRole('checkbox', { name: 'A patient can reserve an open slot', exact: true }).check();
    await radio('60 requests/s');
    await radio('False');
    await radio(passes ? 'An enforced unique constraint on slot ID' : 'A prior availability read');
    for (const field of await page.getByRole('textbox').all()) await field.fill('Synthetic written assessment answer.');
    await page.getByRole('button', { name: 'Submit assessment' }).click();
    await page.getByRole('heading', { name: passes ? 'Result · 100% · Passed' : 'Result · 60% · Keep practicing' }).waitFor();
  }
  await answer(false);
  assert.equal(await page.getByRole('heading', { name: /Incorrect ·/ }).count(), 2);
  await page.getByRole('link', { name: 'Revision center', exact: true }).click();
  await page.getByRole('heading', { name: 'Topics to revisit' }).waitFor();
  await page.getByText('The constraint forbids a second committed row', { exact: false }).waitFor();
  await page.goto(base + '/#lesson/day-01/assessment');
  await answer(true);
  await page.getByRole('link', { name: 'Next lesson' }).click();
  await page.getByRole('heading', { name: 'Client–Server Architecture and Request–Response Lifecycle' }).waitFor();
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  assert.equal(await page.getByRole('link', { name: '404 · Missing' }).getAttribute('href'), '/demo/appointments/99');

  await page.getByRole('link', { name: 'Source library', exact: true }).click();
  await page.getByRole('heading', { name: 'Source library' }).waitFor();
  await page.getByText('Verified ·', { exact: false }).first().waitFor();
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const [backup] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('link', { name: 'Download backup' }).click()
  ]);
  await page.getByLabel('Passing score (%)').fill('90');
  await page.getByRole('button', { name: 'Save setting' }).click();
  await page.getByText('Passing score saved.').waitFor();
  await page.getByLabel('Choose backup').setInputFiles(await backup.path());
  await page.getByRole('button', { name: 'Confirm restore' }).click();
  await page.getByText('Backup restored.').waitFor();
  assert.equal(await page.getByLabel('Passing score (%)').inputValue(), '80');

  const reference = process.env.ACADEMY_REFERENCE_HTML;
  if (reference && existsSync(reference)) {
    const oldContext = await browser.newContext();
    const old = await oldContext.newPage();
    await old.goto(pathToFileURL(reference).href);
    const [legacyBackup] = await Promise.all([
      old.waitForEvent('download'), old.getByRole('button', { name: 'Export progress' }).click()
    ]);
    await page.getByLabel('Choose backup').setInputFiles(await legacyBackup.path());
    await page.getByRole('button', { name: 'Confirm restore' }).click();
    await page.getByText(/Reference progress was imported/).waitFor();
    await page.getByLabel('Choose backup').setInputFiles(await backup.path());
    await page.getByRole('button', { name: 'Confirm restore' }).click();
    await page.getByText('Backup restored.').waitFor();
    await oldContext.close();
    console.log('Reference HTML export imported in its own browser context.');
  }
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await page.getByRole('heading', { name: 'Learning dashboard' }).waitFor();
  await page.getByText('Best 100% · Latest 100%', { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/dashboard-mobile.png', fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.getByRole('link', { name: 'Continue learning' }).click();
  await page.getByRole('heading', { name: 'Client–Server Architecture and Request–Response Lifecycle' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(errors, []);
  console.log('Edge passed desktop and mobile navigation, notes reload, assignment review, failed attempt, revision, retake, unlock, sources, backup and restore.');
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
  store.close();
}
