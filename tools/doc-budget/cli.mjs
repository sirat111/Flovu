// Teil von `pnpm check`: bricht ab, sobald eine Datei über ihre Wortgrenze wächst.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBudgets } from './doc-budget.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

function readText(file) {
  const path = join(root, file);
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
}

const violations = checkBudgets(readText);

if (violations.length > 0) {
  for (const v of violations) {
    console.error(v.words === null ? `${v.file}: fehlt` : `${v.file}: ${v.words} Wörter, Grenze ${v.limit}`);
  }
  console.error('\nKürzen statt die Grenze anheben: Verlauf gehört in Git, hier steht nur der heutige Stand.');
  process.exitCode = 1;
} else {
  process.stdout.write('Doku innerhalb der Wortgrenzen.\n');
}
