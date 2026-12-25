import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { loadCases } from './load-cases.js';
import { runCli } from './run-cli.js';

// `pnpm voice:bench`: verdrahtet den Befehl mit Bildschirm, Dateien, Uhr und Netz. Anleitung: retell-ai/pruefstand/README.md.

assertNoLegacyEnv(process.env);

const ROOT = fileURLToPath(new URL('../../../retell-ai/pruefstand/', import.meta.url));
const REPORTS = join(ROOT, 'laeufe');

const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const abort = new AbortController();
// Der erste Abbruch lässt den laufenden Schwung zu Ende kommen; bezahlt ist er schon. Der zweite beendet sofort.
process.once('SIGINT', () => {
  print('Abbruch: Der laufende Schwung kommt noch zu Ende. Noch einmal Strg+C beendet sofort.');
  abort.abort();
});

process.exitCode = await runCli(process.argv.slice(2), {
  print,
  readCases: () => loadCases(join(ROOT, 'faelle')),
  readKey: () => process.env['RETELL_API_KEY'],
  fetch,
  now: Date.now,
  sleep: (ms) => sleep(ms),
  signal: abort.signal,
  writeReport: (name, text) => {
    mkdirSync(REPORTS, { recursive: true });
    const path = join(REPORTS, name);
    writeFileSync(path, text, 'utf8');
    return path;
  },
});
