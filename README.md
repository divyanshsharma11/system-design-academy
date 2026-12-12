# System Design Academy

A local-first System Design workbook. This foundations preview includes two source-reviewed lessons, written assignments, assessments, revision, and portable SQLite progress. The app runs on loopback and requires Node.js 24 or later.

## Screenshots

Captured from the running app with sample progress.

**Dashboard** · See the current lesson, completion, assessment scores, and design tracks.

![Learning dashboard showing Day 2 unlocked after completing Day 1](docs/screenshots/dashboard.png)

**Lesson** · Work through learning objectives, a study checklist, and the interactive HTTPS request walkthrough.

![Day 2 lesson showing the HTTPS request walkthrough and study checklist](docs/screenshots/lesson.png)

**Assessment** · Take the daily quiz and submit written responses for rubric review.

![Day 1 assessment before submission with objective questions and lesson progress](docs/screenshots/assessment.png)

## Run from source

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:4317>. Press **Ctrl+C** in the terminal to stop the app. On Windows PowerShell, use `npm.cmd` if your execution policy blocks the `npm` script.

## Run the npm package

After registry publication, run `npx system-design-academy`. To try a local build, run `npm pack` and then `npm exec --package ./system-design-academy-0.1.0.tgz -- system-design-academy`. `npm pack` builds the web assets before creating the tarball. Downloading npm dependencies and opening external readings require internet access. The installed app and its local database work offline.

## Progress and backups

Day 1 covers design fundamentals. Day 2 traces a client–server request and unlocks after the required activities and a passing assessment. Written reviews are recorded separately from objective scores.

The app stores progress in `system-design-academy/academy.sqlite` under your local data directory. The defaults are `%LOCALAPPDATA%` on Windows, `~/Library/Application Support` on macOS, and `$XDG_DATA_HOME` or `~/.local/share` on Linux. Set `ACADEMY_DB` for a custom database path and `ACADEMY_PORT` for a custom port. `system-design-academy progress` prints the local record for tutor review and includes saved learner text.

Use **Settings → Download backup** before switching installations. In the new installation, select the JSON backup and confirm restore. The app also accepts the version 1 progress export from the original reference HTML.

## Development

- `npm test` runs the assessment, persistence, source, and API checks.
- `npm run test:browser` runs the Edge smoke test after building.
- `npm run test:package` builds a tarball, checks its contents, installs it in an isolated directory, and tests startup and progress across restarts.
- Source records live in `curriculum/sources.json` and are visible in the app. The local API specification is available at `/api/openapi.json`.

Released under the [MIT License](LICENSE).
