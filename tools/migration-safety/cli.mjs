// Teil von `pnpm check`: bricht ab, sobald eine Migration die vorige Programmfassung brechen kann.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LEGACY_EXCEPTIONS } from './legacy-exceptions.mjs';
import { MIGRATIONS_DIR, checkMigrations, describeViolation } from './migration-safety.mjs';

const dir = fileURLToPath(new URL(`../../${MIGRATIONS_DIR}/`, import.meta.url));
const files = readdirSync(dir)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((file) => ({ file, text: readFileSync(`${dir}${file}`, 'utf8') }));
const violations = checkMigrations(files, LEGACY_EXCEPTIONS);

if (files.length === 0) {
  console.error(`Keine Migrationen in ${MIGRATIONS_DIR} gefunden.`);
  process.exitCode = 1;
} else if (violations.length > 0) {
  for (const violation of violations) console.error(`${describeViolation(violation)}\n`);
  console.error(
    `${violations.length} Stelle(n) in ${MIGRATIONS_DIR}: Umbauten der Datenbank nur hinzufügend. Ein Rückroll tauscht ` +
      'nur das Programm, nie die Datenbank (ADR 0064 §2, docs/entwicklung.md „Umbauten nur hinzufügend“).',
  );
  process.exitCode = 1;
} else {
  process.stdout.write(
    `${files.length} Migrationen nur hinzufügend (${LEGACY_EXCEPTIONS.length} begründete alte Ausnahmen).\n`,
  );
}
