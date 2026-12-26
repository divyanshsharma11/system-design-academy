# System Design Academy

Learn system design on your computer. The first two lessons cover design fundamentals and what happens between an HTTPS request and its response. Each lesson is a guided path of short steps with check questions, followed by an assignment and a quiz. Light and dark themes, autosaved drafts, and a welcome-back card help you pick up after a break. Progress is saved locally in SQLite.

[![npm version](https://img.shields.io/npm/v/system-design-academy)](https://www.npmjs.com/package/system-design-academy)
[![npm downloads](https://img.shields.io/npm/dm/system-design-academy)](https://www.npmjs.com/package/system-design-academy)
[![ Downloads ](https://img.shields.io/npm/d18m/system-design-academy?color=blue)](https://npm-stat.com/charts.html?package=system-design-academy)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node.js](https://img.shields.io/node/v/system-design-academy)](https://nodejs.org/)
[![CI](https://github.com/divyanshsharma11/system-design-academy/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/divyanshsharma11/system-design-academy/actions/workflows/ci.yml)


## Screenshots

Screenshots from a sample study session with made-up progress, shown in dark mode. The app also has a light theme.

![Learning dashboard with a welcome-back card, Day 1 completed and Day 2 in progress](https://raw.githubusercontent.com/divyanshsharma11/system-design-academy/main/docs/screenshots/dashboard.png)

![Day 2 lesson showing the eight-step guided learning path and the study checklist](https://raw.githubusercontent.com/divyanshsharma11/system-design-academy/main/docs/screenshots/lesson.png)

![Day 1 daily assessment with objective questions ordered from straightforward to tricky](https://raw.githubusercontent.com/divyanshsharma11/system-design-academy/main/docs/screenshots/assessment.png)

## Run from source

Use Node.js 24 or later.

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:4317>. Press **Ctrl+C** to stop the app. If PowerShell blocks `npm`, use `npm.cmd` for the commands above.

## Run the npm package

Use Node.js 24 or later.

```sh
npx system-design-academy
```

To test the package from this repo, run `npm pack` and use the filename it prints. For example, if the filename is `system-design-academy-0.2.0.tgz`:

```sh
npm pack
npm exec --package ./system-design-academy-0.2.0.tgz -- system-design-academy
```

`npm pack` builds the frontend. After installation, the app works offline. External readings still need an internet connection.

## Progress and backups

Day 2 unlocks when you finish Day 1: answer the check questions in its guided steps, write the four parts of the assignment and tick the self-review, then pass the assessment. You can also save written feedback using the assignment rubric.

Notes, assignment text and assessment answers you have typed but not saved are kept as drafts in your browser's local storage until you save or submit them. Drafts are not part of backups. The dashboard shows where you left off and how many days you have studied. Use the theme menu in the top bar to choose System default, Light or Dark.

The database is `system-design-academy/academy.sqlite` under your local data directory. On Windows that's `%LOCALAPPDATA%`, on macOS it's `~/Library/Application Support`, and on Linux it's `$XDG_DATA_HOME` or `~/.local/share`. Set `ACADEMY_DB` to use a different database file or `ACADEMY_PORT` to use a different port. `system-design-academy progress` prints your saved progress, including written work.

Use **Settings → Download backup** to export your progress as JSON. To restore it, choose the file in Settings and confirm. The app also accepts version 1 progress exports from the original HTML app.

## Development

- `npm test` runs the assessment, persistence, source, and API checks.
- `npm run test:browser` runs the Edge smoke test after building.
- `npm run test:package` builds a tarball, checks its contents, installs it in an isolated directory, and tests startup and progress across restarts.
- Source records live in `curriculum/sources.json` and are visible in the app. The local API specification is available at `/api/openapi.json`.

Released under the [MIT License](LICENSE).
