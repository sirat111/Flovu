// Teil von `pnpm check`: bricht ab, sobald Code oder Tests Prozess-Prosa tragen oder eine Mobilnummer, die jemandem
// gehören kann.
import { fileURLToPath } from 'node:url';
import { findUnreservedMobiles, isStillOpen } from './phone-numbers.mjs';
import { NUMBER_ROOTS, SCAN_ROOTS, scanRepo } from './process-traces.mjs';

const root = process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url));

/**
 * @param {ReturnType<typeof scanRepo>} findings
 * @param {string} advice
 */
function report(findings, advice) {
  if (findings.length === 0) return;
  for (const f of findings) console.error(`${f.file}:${f.line}  „${f.match}"  ${f.content.slice(0, 120)}`);
  console.error(`\n${advice}\n`);
  process.exitCode = 1;
}

const traces = scanRepo(root);
report(
  traces,
  `${traces.length} Prozess-Spur(en) in ${SCAN_ROOTS.join(', ')}. Kommentare und Testnamen tragen nur das technische Warum ` +
    '(.claude/rules/typescript.md); Verweise auf ADR, Qn, FA/TU und Migrationen sind erlaubt.',
);

const mobiles = scanRepo(root, findUnreservedMobiles, NUMBER_ROOTS).filter((found) => !isStillOpen(found));
report(
  mobiles,
  `${mobiles.length} Mobilnummer(n) in ${NUMBER_ROOTS.join(', ')}, die jemandem gehören können. Nur reservierte Nummern nehmen: ` +
    'mobil 0171 39200 00 bis 99, Festnetz 030 23125 000 bis 999 (Liste: tools/process-traces/phone-numbers.mjs).',
);

if (process.exitCode === undefined) {
  process.stdout.write(`Keine Prozess-Spuren und keine vergebbaren Mobilnummern in ${NUMBER_ROOTS.join(', ')}.\n`);
}
