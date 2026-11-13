// Erzeugt frozen-limits.mjs neu: ein ESLint-Lauf mit den allgemeinen Grenzen über das ganze Repo,
// je Datei der Höchstwert. Gedacht für den Moment nach einer Zerlegung, damit die Werte sinken.
// Aufruf: `node tools/lint-limits/measure.mjs`. Bewusst kein Teil von `pnpm check` — die Liste wird
// von Hand eingecheckt, damit ein gestiegener Wert im Diff auffällt.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { frozenLimitsFromResults, renderFrozenLimits, sizeLimitConfig } from './lint-limits.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const listFile = fileURLToPath(new URL('./frozen-limits.mjs', import.meta.url));
const SIZE_RULES = ['complexity', 'max-lines-per-function'];

const eslint = new ESLint({
  cwd: root,
  ruleFilter: ({ ruleId }) => SIZE_RULES.includes(ruleId),
  overrideConfig: [
    // Steht hinter den eingefrorenen Dateien und setzt sie für die Messung auf die allgemeinen
    // Grenzen zurück — sonst bliebe jede Datei unsichtbar, die unter ihrem alten Wert liegt.
    sizeLimitConfig(),
    // Die beiden Regeln brauchen keine Typen; ohne Projektdienst dauert der Lauf Sekunden.
    {
      files: ['**/*.{ts,mts,cts,tsx}'],
      languageOptions: { parserOptions: { projectService: false } },
    },
  ],
});

const results = await eslint.lintFiles(['.']);
const unreadable = results.filter((result) => result.messages.some((m) => m.fatal));
if (unreadable.length > 0) {
  for (const result of unreadable) console.error(`nicht lesbar: ${result.filePath}`);
  throw new Error('Messung abgebrochen: ESLint konnte nicht jede Datei lesen.');
}

const frozen = frozenLimitsFromResults(results, root);
writeFileSync(listFile, renderFrozenLimits(frozen));
process.stdout.write(`${Object.keys(frozen).length} Dateien eingefroren → ${listFile}\n`);
