// Teil von `pnpm check`: bricht ab, sobald Code oder Tests Prozess-Prosa tragen.
import { fileURLToPath } from 'node:url';
import { SCAN_ROOTS, scanRepo } from './process-traces.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const traces = scanRepo(root);

if (traces.length > 0) {
  for (const t of traces) console.error(`${t.file}:${t.line}  „${t.match}"  ${t.content.slice(0, 120)}`);
  console.error(
    `\n${traces.length} Prozess-Spur(en) in ${SCAN_ROOTS.join(', ')}. Kommentare und Testnamen tragen nur das ` +
      'technische Warum (.claude/rules/typescript.md); Verweise auf ADR, Qn, FA/TU und Migrationen sind erlaubt.',
  );
  process.exitCode = 1;
} else {
  process.stdout.write(`Keine Prozess-Spuren in ${SCAN_ROOTS.join(', ')}.\n`);
}
