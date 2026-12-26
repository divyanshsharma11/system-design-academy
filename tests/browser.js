import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.js';
import { openStore } from '../server/database.js';
import { loadCurriculum, publicCurriculum } from '../server/curriculum.js';
import { applyAction } from '../server/progress.js';
import { splitPrompt } from '../frontend/question-layout.js';
import { splitDataRun, splitLabel, splitTerms } from '../frontend/rich-text.js';

const store = openStore(':memory:');
const curriculum = loadCurriculum();
const [day1, day2] = curriculum.lessons;
const [day1Public] = publicCurriculum(curriculum).lessons;
const [, day2Public] = publicCurriculum(curriculum).lessons;
const day2TimingText = 'about ' + day2Public.timing.readMinutes + ' min of reading · ' + day2Public.timing.questions + ' questions';
const timingText = 'about ' + day1Public.timing.readMinutes + ' min of reading · ' + day1Public.timing.questions + ' questions';
const draftKey = 'academy.drafts.v1.day-01';
const totalChecks = day1.path.flatMap(section => section.checks).length;
const server = createApp(store, curriculum).listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;
let browser;
let seeded;
let seededServer;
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
  // Layout: navigation sits in a top bar, and the landing page leads with the current lesson's one main action.
  const boxOf = locator => locator.boundingBox();
  assert.equal(await page.locator('.sidebar').count(), 0, 'navigation lives in the top bar, not a sidebar');
  assert.equal(await page.locator('.welcome-back').count(), 0, 'nothing to resume before any activity');
  const navBox = await boxOf(page.getByRole('navigation', { name: 'Main navigation' }));
  const heroBox = await boxOf(page.locator('.hero'));
  const statsBox = await boxOf(page.locator('.stats'));
  assert.ok(navBox.y < 80 && navBox.y < heroBox.y && heroBox.y < statsBox.y, 'top bar, then the current lesson, then the numbers');
  assert.equal(await page.locator('.hero .button.primary').count(), 1, 'one filled main action');
  // Consistency: every page has the same frame, one page heading with the same style, and the same panel shape.
  const pageLooks = new Set();
  for (const [link, heading] of [['Dashboard', 'Learning dashboard'], ['Curriculum', 'Curriculum'], ['Revision center', 'Revision center'],
    ['Source library', 'Source library'], ['Settings', 'Settings']]) {
    await page.getByRole('link', { name: link, exact: true }).click();
    await page.getByRole('heading', { name: heading, level: 1 }).waitFor();
    assert.equal(await page.locator('main h1').count(), 1, link + ' has one page heading');
    assert.equal(await page.locator('header.site-header [aria-current="page"]').innerText(), link);
    assert.equal(await page.locator('header.site-header').count(), 1);
    pageLooks.add(await page.evaluate(() => {
      const h1 = getComputedStyle(document.querySelector('main h1'));
      const panel = getComputedStyle(document.querySelector('main .panel'));
      return [h1.fontSize, h1.fontWeight, h1.fontFamily, panel.borderRadius, panel.backgroundColor].join('|');
    }));
  }
  assert.equal(pageLooks.size, 1, 'page headings and panels look the same on every page');
  // Theme: system default follows the device, light and dark override it, and the choice is kept in this browser.
  const themeBox = page.getByLabel('Theme');
  const bodyBg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const themeAttr = () => page.evaluate(() => document.documentElement.dataset.theme ?? null);
  const themeKey = () => page.evaluate(() => window.localStorage.getItem('academy.theme.v1'));
  const lightBg = 'rgb(244, 247, 251)';
  const darkBg = 'rgb(0, 0, 0)';
  await page.emulateMedia({ colorScheme: 'light' });
  assert.equal(await themeBox.inputValue(), 'system');
  assert.equal(await bodyBg(), lightBg);
  await page.emulateMedia({ colorScheme: 'dark' });
  assert.equal(await bodyBg(), darkBg, 'system default follows a dark device');
  assert.equal(await themeAttr(), null);
  await themeBox.selectOption('light');
  assert.equal(await bodyBg(), lightBg, 'light overrides a dark device');
  assert.equal(await themeAttr(), 'light');
  await page.emulateMedia({ colorScheme: 'light' });
  await themeBox.selectOption('dark');
  assert.equal(await bodyBg(), darkBg, 'dark overrides a light device');
  await page.reload();
  await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor();
  assert.equal(await themeAttr(), 'dark', 'the choice survives a reload');
  assert.equal(await themeBox.inputValue(), 'dark');
  assert.equal(await themeKey(), 'dark');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'dark theme fits a phone');
  const navEdges = await page.locator('.site-nav a').evaluateAll(links => links.map(link => { const box = link.getBoundingClientRect(); return [Math.round(box.left), Math.round(box.right)]; }));
  assert.equal(navEdges.length, 5);
  assert.ok(navEdges.every(([left, right]) => left >= 0 && right <= 390), 'all five pages stay reachable in the phone top bar, not scrolled out of sight: ' + JSON.stringify(navEdges));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await themeBox.selectOption('system');
  assert.equal(await themeKey(), null, 'system default stores nothing');
  assert.equal(await themeAttr(), null);
  assert.equal(await bodyBg(), lightBg);
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await page.getByRole('heading', { name: 'Learning dashboard' }).waitFor();

  await page.getByRole('link', { name: 'Curriculum', exact: true }).click();
  await page.getByText('Locked', { exact: true }).waitFor();
  await page.getByText(timingText, { exact: false }).waitFor(); // derived time label on the roadmap
  assert.equal(await page.getByText('95 min').count(), 0, 'the old hand-written Day 1 estimate is gone');
  await page.getByText(day2TimingText, { exact: false }).waitFor(); // Day 2 now has a guided path, so its time is derived from the text too
  assert.equal(await page.getByText('105 min').count(), 0, 'the old hand-written Day 2 estimate is gone');
  await page.goto(base + '/#lesson/day-02');
  await page.getByText('Complete the prerequisite lesson first.').waitFor();
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await page.getByRole('link', { name: 'Continue learning' }).click();
  async function answerCorrectly(section, skip = 0) {
    for (const [index, check] of section.checks.entries()) {
      if (index < skip) continue;
      await page.locator('#guided-section fieldset.question').nth(index).getByRole('radio', { name: check.options.find(option => option.id === check.answer).label, exact: true }).check(); // two questions can share an option label
      await page.getByRole('button', { name: 'Check answer' }).first().click();
      await page.locator('fieldset:disabled').nth(index).waitFor(); // wait until the saved correct answer locks this question
    }
  }
  await page.getByRole('heading', { name: 'Your learning path' }).waitFor();
  await page.getByText(timingText, { exact: false }).first().waitFor();
  const firstStep = day1Public.path[0];
  await page.getByText('Foundations · Step 1 of 8 · about ' + firstStep.readMinutes + ' min to read · ' + firstStep.checks.length + ' questions').waitFor();
  await page.getByText('divided by 200 words a minute', { exact: false }).waitFor();
  await page.getByText('0 of 8 steps complete').waitFor();
  const expectNotes = async section => {
    const noted = section.blocks.filter(item => item.note);
    assert.equal(await page.locator('#guided-section .note-banner').count(), noted.length, section.id + ': one banner per note');
    for (const block of noted) {
      const banner = page.locator('#guided-section .note-banner', { hasText: block.note });
      await banner.waitFor();
      assert.equal((await banner.locator('strong').innerText()).trim(), 'Note', 'the banner is labelled Note');
      assert.equal(await banner.getAttribute('role'), 'note');
      const owner = page.locator('#guided-section .block', { has: banner });
      assert.equal((await owner.locator('li, p:not(.note-banner p)').allInnerTexts()).some(text => text.includes(block.note)), false, 'the note is not repeated inside the sentence it used to end');
    }
  };
  const expectQuestions = async section => {
    const boxes = page.locator('#guided-section fieldset.question');
    assert.equal(await boxes.count(), section.checks.length, section.id + ': one box per question');
    for (const [index, check] of section.checks.entries()) {
      const box = boxes.nth(index);
      const { label, scenario, ask } = splitPrompt(check.prompt);
      assert.equal((await box.locator('.q-number').innerText()).trim(), 'Question ' + (index + 1));
      assert.equal(await box.locator('.q-head .pill.difficulty.' + check.level).count(), 1, 'one difficulty tag');
      assert.equal(await box.locator('.q-label').count(), label ? 1 : 0, check.id + ': label tag only when the prompt has one');
      if (label) assert.equal((await box.locator('.q-label').innerText()).trim(), label);
      assert.equal(await box.locator('.q-scenario').count(), scenario ? 1 : 0, check.id + ': scenario only when the prompt has one');
      // textContent is the stored wording, exactly; innerText is what is drawn, which capitalises the first letter after a lifted label.
      const stored = selector => box.locator(selector).first().evaluate(el => el.textContent.trim());
      const drawn = selector => box.locator(selector).first().innerText();
      if (scenario) assert.equal(await stored('.q-scenario'), scenario);
      assert.equal(await stored('.q-ask'), ask);
      const lead = scenario ? '.q-scenario' : '.q-ask';
      const leadText = scenario ?? ask;
      assert.equal((await drawn(lead)).trim()[0], label ? leadText[0].toUpperCase() : leadText[0], check.id + ': first letter');
      assert.equal(await box.locator('.q-lead').count(), label ? 1 : 0, check.id + ': only a prompt that lost a label is capitalised for display');
      const weight = selector => box.locator(selector).first().evaluate(el => Number(getComputedStyle(el).fontWeight));
      assert.ok(await weight('.q-ask') > 500, 'the question is bold');
      if (scenario) assert.ok(await weight('.q-scenario') < 500, 'the scenario is regular weight');
    }
  };
  const expectItems = async section => {
    for (const block of section.blocks) {
      const owner = page.locator('#guided-section .block').filter({ has: page.getByRole('heading', { name: block.heading, level: 3, exact: true }) });
      assert.equal(await owner.count(), 1, section.id + ' / ' + block.heading + ': one block');
      for (const [index, text] of (block.list ?? []).entries()) {
        const item = owner.locator('li').nth(index);
        assert.equal(await item.evaluate(el => el.textContent.trim()), text.replace(/\^(\d+)/g, '$1'), 'bullet wording is unchanged: ' + text.slice(0, 40));
        const data = splitDataRun(text);
        const label = block.labels ? splitLabel(text).label : null;
        assert.equal(await item.locator('code.data-run').count(), data ? 1 : 0, 'data line only for a number run: ' + text.slice(0, 40));
        if (data) assert.equal(await item.locator('code.data-run').evaluate(el => el.textContent), data.run);
        const labelBox = item.locator('strong.item-label');
        assert.equal(await labelBox.count(), !data && label ? 1 : 0, 'bold label only in a block that opts in, and only for a short label: ' + text.slice(0, 40));
        if (!data && label) {
          assert.equal((await labelBox.innerText()).trim(), label + ':');
          assert.ok(await labelBox.evaluate(el => Number(getComputedStyle(el).fontWeight)) > 500, 'the label is bold');
        }
      }
    }
    for (const block of section.blocks) {
      const owner = page.locator('#guided-section .block').filter({ has: page.getByRole('heading', { name: block.heading, level: 3, exact: true }) });
      if (block.list) assert.equal(await owner.locator(block.ordered ? 'ol' : 'ul').count(), 1, block.heading + ': ' + (block.ordered ? 'numbered' : 'bulleted') + ' list');
      if (!block.labels) assert.equal(await owner.locator('strong.item-label').count(), 0, block.heading + ': no bold labels unless the block opts in');
      const terms = block.terms ?? [];
      assert.deepEqual(await owner.locator('p strong.term').allTextContents(), splitTerms(block.text ?? '', terms).filter((_, index) => index % 2), block.heading + ': defined terms are bold, each once');
    }
    const powers = section.blocks.flatMap(block => [block.text, ...(block.list ?? [])]).filter(Boolean).join(' ').match(/\^\d+/g) ?? [];
    assert.equal(await page.locator('#guided-section .block sup').count(), powers.length, section.id + ': each power is raised');
    if (section.refs?.length) {
      assert.equal((await page.locator('#guided-section .refs .refs-label').innerText()).trim(), 'Sources for this step');
      assert.equal(await page.locator('#guided-section .refs li').count(), section.refs.length);
    }
  };
  await expectNotes(day1.path[0]);
  await expectQuestions(day1.path[0]);
  await expectItems(day1.path[0]);
  // The checklist stays in view while a long step scrolls (desktop width).
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const sideBox = await page.locator('.lesson-side').boundingBox();
  assert.ok(sideBox.y >= 0 && sideBox.y < 140, 'the checklist column follows the reader instead of leaving an empty strip: top at ' + sideBox.y);
  await page.evaluate(() => window.scrollTo(0, 0));
  assert.equal(await page.getByRole('checkbox').count(), 0, 'guided tasks are earned, not ticked');
  await page.getByText('Not yet earned. Complete guided step 1.').waitFor();
  await page.getByRole('radio', { name: 'The name of a private variable inside the service.' }).check();
  await page.getByRole('button', { name: 'Check answer' }).first().click();
  await page.getByText('A private variable name is an implementation detail', { exact: false }).waitFor();
  await page.getByText('0 of ' + day1.path[0].checks.length + ' questions correct in this step.').waitFor();
  await page.getByText('0 of ' + totalChecks + ' questions answered correctly').waitFor();
  await page.getByRole('radio', { name: 'The browser sends booking requests to the booking service.' }).check();
  await page.getByRole('button', { name: 'Check answer' }).first().click();
  await page.locator('.feedback.right').waitFor();
  await page.getByText('1 of ' + totalChecks + ' questions answered correctly').waitFor();
  assert.equal(await page.getByText('Step complete.', { exact: false }).count(), 0, 'one correct answer does not complete a step');
  await answerCorrectly(day1.path[0], 1);
  await page.getByText('Step complete. This counts toward the study task "Architecture and design views".').waitFor();
  await page.getByText('Earned: guided steps complete.').waitFor();
  // Next action: a finished step offers the next unfinished step, with its real reading time and question count.
  const nextUp = page.locator('.next-up');
  await nextUp.getByText('Next up').waitFor();
  await nextUp.getByText('Step 2 of 8: ' + day1.path[1].title).waitFor();
  await nextUp.getByText('About ' + day1Public.path[1].readMinutes + ' min to read · ' + day1.path[1].checks.length + ' questions').waitFor();
  assert.equal(await page.locator('#guided-section').getByRole('button', { name: 'Next step' }).count(), 0, 'no second button for the step the next-up block already offers');
  await page.getByText('Still fresh from this step: assignment part 2, ' + day1.assignment.parts[1].title + '.', { exact: false }).waitFor(); // the matching assignment part, offered while the step is fresh
  await page.reload();
  await page.getByRole('heading', { name: day1.path[1].title }).waitFor();
  await page.getByText('1 of 8 steps complete').waitFor();
  await page.getByRole('button', { name: /1\. What system design is/ }).click();
  assert.equal(await page.getByRole('radio', { name: 'The browser sends booking requests to the booking service.' }).isChecked(), true);
  await page.getByRole('button', { name: 'Start step 2' }).click(); // step 1 is done, so its next-up block leads on
  for (const [index, section] of day1.path.entries()) {
    if (index === 0) continue;
    await page.getByRole('heading', { name: section.title, level: 2 }).waitFor();
    await expectNotes(section);
    await expectQuestions(section);
    await expectItems(section);
    await answerCorrectly(section);
    await page.getByText('Step complete.', { exact: false }).waitFor();
    if (index < day1.path.length - 1) await page.getByRole('button', { name: 'Start step ' + (index + 2) }).click();
  }
  // After the last step the next action is the assignment, and there is no dead "Next step" button.
  await nextUp.getByText('Your assignment', { exact: true }).waitFor();
  await nextUp.getByText('All 8 steps are done.', { exact: false }).waitFor();
  await nextUp.getByText('Write it in ' + day1.assignment.parts.length + ' short parts', { exact: false }).waitFor();
  assert.equal(await page.locator('#guided-section').getByRole('button', { name: 'Next step' }).count(), 0, 'the last step has no Next step button');
  await page.getByText('8 of 8 steps complete').waitFor();
  await page.getByText(totalChecks + ' of ' + totalChecks + ' questions answered correctly').waitFor();
  assert.equal(await page.getByText('Earned: guided steps complete.').count(), 3);
  await page.getByText('Unlocks after the study tasks and assignment').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nextUp.getByRole('link', { name: /Start your assignment/ }).click();
  await page.getByRole('heading', { name: day1.assignment.title }).waitFor();
  for (const part of day1.assignment.parts) {
    const card = page.locator('.assignment-part', { has: page.getByRole('heading', { name: new RegExp(part.title) }) });
    assert.equal(await card.locator('ul li').count(), part.items?.length ?? 0, part.id + ': a list only where the part has items');
    if (part.items) assert.deepEqual(await card.locator('ul li').allTextContents(), part.items, part.id + ': the items are listed');
  }
  await page.getByRole('link', { name: 'Learn', exact: true }).click();
  await page.getByText('8 of 8 steps complete').waitFor();
  assert.deepEqual(await page.locator('details p strong.term').allTextContents(), day1.concepts.flatMap(topic => splitTerms(topic.definition, topic.terms ?? []).filter((_, index) => index % 2)), 'concept definitions bold the terms they define');
  // Autosave: unsaved notes survive leaving the lesson and a reload, and never become saved work on their own.
  const draftOf = () => page.evaluate(key => window.localStorage.getItem(key), draftKey);
  const savedRecord = async () => (await (await page.request.get(base + '/api/progress')).json()).state.records['day-01'];
  // One handler answers every dialog: the in-app leave guard and the browser's leave-page warning.
  let dialogAnswer = 'accept';
  page.on('dialog', dialog => dialogAnswer === 'dismiss' ? dialog.dismiss() : dialog.accept());
  const backToLesson = async tab => {
    await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
    await page.getByRole('heading', { name: 'Learning dashboard' }).waitFor();
    await page.getByRole('heading', { name: 'Pick up where you left off' }).waitFor(); // activity exists, and it is from today
    await page.getByText('You studied earlier today.').waitFor();
    await page.getByText('Day 01 so far: 8 of 8 steps done · ' + totalChecks + ' of ' + totalChecks + ' questions correct.').waitFor();
    assert.equal(await page.getByText('Short on time?', { exact: false }).count(), 0, 'no short-session line once every step is finished');
    assert.equal(await page.getByText('A quick one from before').count(), 0, 'no recall question when the learner already studied today');
    await page.goto(base + '/#lesson/day-01/' + tab);
  };
  assert.equal(await draftOf(), null, 'no draft exists before anything is typed');
  await page.getByRole('link', { name: 'Notes', exact: true }).click();
  await page.getByText('Unsaved changes are kept on this device as you type.').waitFor();
  await page.getByRole('textbox', { name: 'Lesson notes' }).fill('Unsaved draft note');
  // The in-app leave guard still asks first: dismissing it keeps the learner on the lesson with the text intact.
  dialogAnswer = 'dismiss';
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: 'Lesson notes' }).inputValue(), 'Unsaved draft note');
  dialogAnswer = 'accept';
  await backToLesson('notes');
  await page.getByRole('textbox', { name: 'Lesson notes' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Lesson notes' }).inputValue(), 'Unsaved draft note');
  await page.getByText('was restored on this device. It is not in your saved record until you press Save.', { exact: false }).waitFor();
  assert.equal((await savedRecord()).notes, '', 'a restored draft is not saved work');
  await page.reload(); // the leave-page warning may appear here; the handler above accepts it
  await page.getByRole('textbox', { name: 'Lesson notes' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Lesson notes' }).inputValue(), 'Unsaved draft note');
  await page.getByRole('textbox', { name: 'Lesson notes' }).fill('Synthetic saved note');
  await page.getByRole('button', { name: 'Save notes' }).click();
  await page.getByText('Notes saved.').waitFor();
  await page.reload();
  await page.getByRole('textbox', { name: 'Lesson notes' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Lesson notes' }).inputValue(), 'Synthetic saved note');
  assert.equal(await draftOf(), null, 'saving removes the draft');
  assert.equal(await page.getByText('was restored on this device', { exact: false }).count(), 0, 'no restore notice once everything is saved');
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  // The assignment is written in saved parts, one per requirement, each counted on its own.
  const parts = day1.assignment.parts;
  const partBox = index => page.getByRole('textbox', { name: 'Part ' + (index + 1) + ': ' + parts[index].title });
  const partForm = index => page.locator('form.assignment-part').nth(index);
  const selfReview = page.getByRole('checkbox', { name: /I have written every part/ });
  await page.getByRole('heading', { name: 'Write it one part at a time' }).waitFor();
  await page.getByText('0 of ' + parts.length + ' parts saved', { exact: true }).waitFor();
  assert.equal(await page.locator('form.assignment-part').count(), parts.length);
  assert.equal(await selfReview.isDisabled(), true, 'self-review waits for every part');
  // An unsaved part draft returns after leaving and is never saved work; it can also be discarded.
  await partBox(1).fill('Unsaved draft design');
  await backToLesson('practice');
  await partBox(1).waitFor();
  assert.equal(await partBox(1).inputValue(), 'Unsaved draft design');
  await partForm(1).getByText('Unsaved changes', { exact: true }).waitFor();
  assert.deepEqual((await savedRecord()).assignmentParts ?? {}, {}, 'a restored draft is not saved work');
  await page.getByText('was restored on this device', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Discard unsaved text' }).click();
  assert.equal(await partBox(1).inputValue(), '');
  assert.equal(await page.getByText('was restored on this device', { exact: false }).count(), 0);
  await page.waitForFunction(key => window.localStorage.getItem(key) === null, draftKey);
  // Save the parts one at a time; each is counted, and the tick only works once all of them are saved.
  for (const [index, part] of parts.entries()) {
    await partBox(index).fill('Test part ' + (index + 1) + ': ' + part.title + ' with a single writer invariant.');
    assert.equal(await selfReview.isDisabled(), true, 'unsaved or missing parts keep self-review disabled');
    await page.getByRole('button', { name: 'Save part ' + (index + 1) }).click();
    await partForm(index).getByText('Part saved.').waitFor();
    await page.getByText((index + 1) + ' of ' + parts.length + ' parts saved', { exact: true }).waitFor();
    const record = await savedRecord();
    assert.equal(Object.keys(record.assignmentParts).length, index + 1);
    assert.equal(record.assignment, '', 'saving a part never writes the combined text');
    assert.equal(record.selfReviewed, false);
  }
  await page.reload();
  await partBox(0).waitFor();
  assert.equal(await partBox(0).inputValue(), 'Test part 1: ' + parts[0].title + ' with a single writer invariant.');
  assert.equal(await selfReview.isDisabled(), false);
  await selfReview.check();
  await page.waitForFunction(async url => (await (await fetch(url)).json()).state.records['day-01'].selfReviewed === true, base + '/api/progress');
  await page.getByText('Self-reviewed', { exact: true }).first().waitFor(); // the sidebar status
  await page.getByText('Record assignment review', { exact: true }).click();
  await page.getByLabel('Rubric verdict').selectOption('demonstrated');
  await page.getByLabel('Tutor feedback').fill('Synthetic evidence for the assignment rubric.');
  await page.getByRole('button', { name: 'Save rubric review' }).click();
  await page.locator('.review-form .notice').getByText('Synthetic evidence for the assignment rubric.', { exact: false }).waitFor();

  await page.getByRole('link', { name: 'Assessment', exact: true }).click();
  const wrongOnes = ['d1-req', 'd1-race', 'd1-rate'];
  async function answer(passes) {
    await page.getByRole('button', { name: passes ? 'Retake assessment' : 'Start assessment' }).click();
    assert.equal(await page.getByText('Expected', { exact: true }).count(), 0);
    await page.locator('fieldset.question').first().waitFor();
    assert.equal(await page.locator('fieldset.question').count(), day1.questions.length);
    for (const [level, name] of [['straightforward', 'Straightforward'], ['intermediate', 'Intermediate'], ['tricky', 'Tricky']]) {
      assert.equal(await page.locator('fieldset.question .pill.' + level).count(), day1.questions.filter(question => question.level === level).length, name + ' labels');
    }
    for (const [index, question] of day1.questions.entries()) {
      const box = page.locator('fieldset.question').nth(index);
      const layout = splitPrompt(question.prompt);
      assert.equal((await box.locator('.q-number').innerText()).trim(), 'Question ' + (index + 1), question.id + ': numbered like the guided questions');
      assert.equal(await box.locator('.q-ask').first().evaluate(el => el.textContent.trim()), layout.ask, question.id + ': the question');
      assert.equal(await box.locator('.q-scenario').count(), layout.scenario ? 1 : 0, question.id + ': scenario shown only when there is one');
      const label = id => question.options.find(option => option.id === id).label;
      const pick = (role, id) => box.getByRole(role, { name: label(id), exact: true }).check();
      if (!passes && wrongOnes.includes(question.id)) {
        if (question.type === 'multiple') await pick('checkbox', question.key[0]);
        else await pick('radio', question.options.find(option => !question.key.includes(option.id)).id);
      } else if (question.type === 'multiple') {
        for (const id of question.key) await pick('checkbox', id);
      } else {
        await pick('radio', question.key[0]);
      }
    }
    for (const field of await page.getByRole('textbox').all()) await field.fill('Synthetic written assessment answer.');
    await page.getByRole('button', { name: 'Submit assessment' }).click();
    const score = Math.round((day1.questions.length - wrongOnes.length) / day1.questions.length * 100);
    await page.getByRole('heading', { name: passes ? 'Result · 100% · Passed' : 'Result · ' + score + '% · Keep practicing' }).waitFor();
    // Each result card uses the question layout: status, then a regular scenario and a bold question; several answers are a list.
    const cards = page.locator('article.result');
    assert.equal(await cards.count(), day1.questions.length, 'one result card per question');
    for (const [index, question] of day1.questions.entries()) {
      const card = cards.nth(index);
      const layout = splitPrompt(question.prompt);
      assert.match((await card.locator('.result-status').innerText()).trim(), /^(Correct|Incorrect)$/, question.id + ': status');
      assert.equal(await card.locator('.q-ask').evaluate(el => el.textContent.trim()), layout.ask, question.id + ': result shows the question');
      assert.equal(await card.locator('.q-scenario').count(), layout.scenario ? 1 : 0, question.id + ': result scenario');
      assert.ok(await card.locator('.q-ask').evaluate(el => Number(getComputedStyle(el).fontWeight)) > 500, 'the question is bold in the result');
      const expected = card.locator('.answer-line', { hasText: 'Expected' });
      assert.equal(await expected.locator('li').count(), question.key.length > 1 ? question.key.length : 0, question.id + ': several expected answers are listed, one stays inline');
    }
  }
  // Unsaved assessment answers come back after leaving, only when still valid, and can be cleared.
  await page.getByRole('button', { name: 'Start assessment' }).click();
  await page.locator('fieldset.question').first().waitFor();
  const firstQuestion = day1.questions[0];
  const firstKey = firstQuestion.options.find(option => option.id === firstQuestion.key[0]).label;
  await page.locator('fieldset.question').first().getByRole('radio', { name: firstKey, exact: true }).check();
  await page.getByRole('textbox').first().fill('Unsaved written answer');
  await backToLesson('assessment');
  await page.getByRole('button', { name: 'Start assessment' }).click();
  await page.locator('fieldset.question').first().waitFor();
  await page.getByText('Your unsaved answers from', { exact: false }).waitFor();
  assert.equal(await page.locator('fieldset.question').first().getByRole('radio', { name: firstKey, exact: true }).isChecked(), true);
  assert.equal(await page.getByRole('textbox').first().inputValue(), 'Unsaved written answer');
  assert.equal((await savedRecord()).attempts.length, 0, 'restored answers are not a submitted attempt');
  await page.getByRole('button', { name: 'Clear restored answers' }).click();
  assert.equal(await page.locator('fieldset.question').first().getByRole('radio', { name: firstKey, exact: true }).isChecked(), false);
  await page.waitForFunction(key => window.localStorage.getItem(key) === null, draftKey);
  await backToLesson('assessment');
  await answer(false);
  await page.waitForFunction(key => window.localStorage.getItem(key) === null, draftKey); // submitting removes the draft
  assert.equal(await page.locator('article.result.incorrect .result-status').filter({ hasText: /^Incorrect$/ }).count(), wrongOnes.length);
  await page.getByRole('link', { name: 'Revision center', exact: true }).click();
  await page.getByRole('heading', { name: 'Topics to revisit' }).waitFor();
  await page.getByText('The constraint forbids a second committed row', { exact: false }).waitFor();
  await page.goto(base + '/#lesson/day-01/assessment');
  await answer(true);
  // Passing the lesson: the finished block offers the next lesson, which is unlocked.
  await page.getByRole('link', { name: 'Learn', exact: true }).click();
  await nextUp.getByText('You have finished this lesson', { exact: false }).waitFor();
  await nextUp.getByText('Day 02 is open: ' + day2.title + '.', { exact: false }).waitFor();
  assert.equal(await nextUp.getByRole('link', { name: /Start Day 02/ }).getAttribute('href'), '#lesson/day-02');
  await nextUp.getByRole('link', { name: /Start Day 02/ }).click();
  await page.getByRole('heading', { name: day2.title }).waitFor();
  assert.deepEqual(await page.locator('details p strong.term').allTextContents(), day2.concepts.flatMap(topic => splitTerms(topic.definition, topic.terms ?? []).filter((_, index) => index % 2)), 'Day 2 concept definitions bold the terms they define');
  // Day 2 now has a guided path: each of its 8 steps shows its notes, question layout and list formatting from the stored data.
  await page.getByText('0 of ' + day2.path.length + ' steps complete').waitFor();
  for (const [index, section] of day2.path.entries()) {
    await page.locator('nav[aria-label="Guided steps"] button').nth(index).click();
    await page.getByRole('heading', { name: section.title, level: 2 }).waitFor();
    await expectNotes(section);
    await expectQuestions(section);
    await expectItems(section);
  }
  await page.locator('nav[aria-label="Guided steps"] button').first().click();
  await page.getByRole('heading', { name: day2.path[0].title, level: 2 }).waitFor();
  // Answer all 8 steps. Day 2 has steps but a single-box assignment, a combination Day 1 (four parts) never runs.
  for (const [index, section] of day2.path.entries()) {
    await page.getByRole('heading', { name: section.title, level: 2 }).waitFor();
    await answerCorrectly(section);
    await page.getByText('Step complete.', { exact: false }).waitFor();
    assert.equal(await page.getByText('Still fresh from this step').count(), 0, 'no assignment-part offer without parts');
    if (index < day2.path.length - 1) await page.getByRole('button', { name: 'Start step ' + (index + 2) }).click();
  }
  await page.getByText('8 of 8 steps complete').waitFor();
  const day2Next = page.locator('#guided-section .next-up');
  await day2Next.getByText('All 8 steps are done. Write your design and check it against the rubric.').waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(), /parts (written|saved)|short parts/, 'no part counts for a single-box assignment');
  await day2Next.getByRole('link', { name: 'Start your assignment' }).click();
  await page.getByRole('heading', { name: day2.assignment.title }).waitFor();
  assert.equal(await page.locator('textarea').count(), 1, 'one assignment box');
  await page.getByRole('link', { name: 'Learn', exact: true }).click();
  await page.goto(base + '/#lesson/day-01');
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
  // A learner returning on a later day sees where they left off and one optional earlier question; nothing is saved.
  seeded = openStore(':memory:');
  const seededRow = seeded.read();
  const early = '2026-12-01T03:00:00.000Z';
  for (const check of day1.path[0].checks) {
    applyAction(curriculum, seededRow.state, { type: 'guided-practice', lessonId: 'day-01', practiceId: check.id, answer: check.answer }, early);
  }
  // This learner also saved one combined assignment text, self-reviewed it and recorded a review before the parts existed.
  applyAction(curriculum, seededRow.state, { type: 'assignment', lessonId: 'day-01', text: 'Earlier combined text from before the parts.', selfReviewed: true }, early);
  applyAction(curriculum, seededRow.state, { type: 'review', lessonId: 'day-01', verdict: 'demonstrated', feedback: 'Synthetic earlier feedback.' }, early);
  assert.ok(seeded.write(seededRow.revision, seededRow.state));
  seededServer = createApp(seeded, curriculum).listen(0, '127.0.0.1');
  await once(seededServer, 'listening');
  const base2 = 'http://127.0.0.1:' + seededServer.address().port;
  const returning = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await returning.route('**/*', route => route.request().url().startsWith(base2 + '/') ? route.continue() : route.abort());
  const back = await returning.newPage();
  back.on('pageerror', error => errors.push(error.message));
  await back.goto(base2);
  await back.getByRole('heading', { name: 'Good to see you again' }).waitFor();
  // The landing page leads with the resume card, then the current lesson, then the numbers; one filled action, on the first screen.
  const resumeBox = await back.locator('.welcome-back').boundingBox();
  const lessonBox = await back.locator('.hero').boundingBox();
  const numbersBox = await back.locator('.stats').boundingBox();
  assert.ok(resumeBox.y < lessonBox.y && lessonBox.y < numbersBox.y, 'resume card, then current lesson, then the numbers');
  const pickUp = await back.getByRole('link', { name: 'Pick up at step 2' }).boundingBox();
  assert.ok(pickUp.y + pickUp.height < 1000, 'the main action is on the first screen');
  assert.equal(await back.locator('.hero .button.primary').count(), 0, 'only one filled action while a resume card is shown');
  const card = back.locator('.welcome-back');
  await card.getByText('Last time was', { exact: false }).waitFor();
  await card.getByText('step 2 of 8, ' + day1.path[1].title, { exact: false }).waitFor();
  await card.getByText('Start whenever you like.', { exact: false }).waitFor();
  await card.getByText('Day 01 so far: 1 of 8 steps done · ' + day1.path[0].checks.length + ' of ' + totalChecks + ' questions correct.', { exact: true }).waitFor();
  await card.getByText('Short on time? Even one question counts. It’s saved and adds today to your days studied.', { exact: true }).waitFor();
  // The tile counts total days studied, so a long gap shows the earlier day, never a zero or a lost streak.
  await back.getByText('Days you’ve studied', { exact: true }).waitFor();
  await back.getByText('1 day', { exact: true }).waitFor();
  await back.getByText('Total so far. Days off don’t reset it.', { exact: true }).waitFor();
  assert.equal(await back.getByText('Study streak').count(), 0, 'the old streak tile is gone');
  assert.equal(await back.getByText('0 days', { exact: true }).count(), 0, 'a gap never shows a zero');
  assert.doesNotMatch(await card.innerText(), /streak|missed|behind|lost|days ago/i, 'no guilt or gap-counting wording');
  const progress = async () => (await (await back.request.get(base2 + '/api/progress')).json());
  const before = await progress();
  const recall = day1.path[0].checks.find(check => check.id === before.summary.resume.recall.checkId);
  assert.ok(recall, 'the recall question comes from a finished step');
  await card.getByText('A quick one from before', { exact: false }).click(); // the optional question is folded away until asked for
  const wrong = recall.options.find(option => option.id !== recall.answer);
  await card.getByRole('radio', { name: wrong.label, exact: true }).check();
  await card.getByRole('button', { name: 'Check answer' }).click();
  await card.getByText('Not quite.').waitFor();
  await card.getByRole('radio', { name: recall.options.find(option => option.id === recall.answer).label, exact: true }).check();
  await card.getByRole('button', { name: 'Check answer' }).click();
  await card.locator('.feedback.right').waitFor();
  const after = await progress();
  assert.equal(after.revision, before.revision, 'answering the recall question saves nothing');
  assert.deepEqual(after.state, before.state);
  await back.setViewportSize({ width: 390, height: 844 });
  assert.equal(await back.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await back.setViewportSize({ width: 1440, height: 1000 });
  await card.getByRole('link', { name: 'Pick up at step 2' }).click();
  await back.getByRole('heading', { name: day1.path[1].title, level: 2 }).waitFor();
  // An earlier combined assignment keeps counting, and saving a part never overwrites it or deletes its review.
  await back.goto(base2 + '/#lesson/day-01/practice');
  await back.getByRole('heading', { name: 'Write it one part at a time' }).waitFor();
  await back.getByText('0 of ' + day1.assignment.parts.length + ' parts saved', { exact: true }).waitFor();
  await back.getByText('Your earlier combined draft', { exact: true }).click();
  assert.equal(await back.getByRole('textbox', { name: 'Earlier combined draft' }).inputValue(), 'Earlier combined text from before the parts.');
  const tick = back.getByRole('checkbox', { name: /I have written every part/ });
  assert.equal(await tick.isDisabled(), false, 'the earlier text counts, so self-review is available');
  assert.equal(await tick.isChecked(), true, 'the earlier self-review is kept');
  await back.getByRole('textbox', { name: 'Part 1: ' + day1.assignment.parts[0].title }).fill('First part, written after the split.');
  await back.getByRole('button', { name: 'Save part 1' }).click();
  await back.getByText('1 of ' + day1.assignment.parts.length + ' parts saved', { exact: true }).waitFor();
  await back.getByText('Some parts were saved after the recorded review', { exact: false }).waitFor();
  const kept = (await progress()).state.records['day-01'];
  assert.equal(kept.assignment, 'Earlier combined text from before the parts.', 'the earlier text is untouched');
  assert.equal(kept.review.verdict, 'demonstrated', 'the recorded review is kept');
  assert.equal(kept.selfReviewed, false, 'changed work asks for a fresh self-review');
  assert.equal(await tick.isChecked(), false);
  assert.equal(await tick.isDisabled(), false, 'the earlier text still counts');
  await returning.close();
  assert.deepEqual(errors, []);
  console.log('Edge passed desktop and mobile navigation, notes reload, assignment review, failed attempt, revision, retake, unlock, sources, backup and restore.');
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
  if (seededServer) await new Promise(resolve => seededServer.close(resolve));
  seeded?.close();
  store.close();
}
