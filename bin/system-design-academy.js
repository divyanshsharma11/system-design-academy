#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const help = `System Design Academy

Usage:
  system-design-academy           Start the local app (Ctrl+C to stop)
  system-design-academy progress  Print the saved learning record
  system-design-academy --version Show the installed version
  system-design-academy --help    Show usage

Environment:
  ACADEMY_PORT  Loopback HTTP port (default 4317)
  ACADEMY_DB    Optional SQLite file path
`;

const [command, ...rest] = process.argv.slice(2);
if (rest.length) {
  console.error(help);
  process.exitCode = 1;
} else {
  switch (command) {
    case undefined:
      await import('../server/index.js');
      break;
    case 'progress':
      await import('../server/progress-cli.js');
      break;
    case '--help':
    case '-h':
      console.log(help);
      break;
    case '--version':
      console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
      break;
    default:
      console.error(help);
      process.exitCode = 1;
  }
}
