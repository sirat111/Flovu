// Ein- und Ausgabe für die Abläufe ci.yml und e2e.yml; die Regeln stehen in merge-gate.mjs.
//
//   node tools/merge-gate/cli.mjs decide
//     Liest MERGE_GATE_EVENT, MERGE_GATE_BASE_REF und MERGE_GATE_DEFAULT_BRANCH, bildet bei einem Pull Request
//     die Dateiliste aus dem ausgecheckten Merge-Commit im Arbeitsverzeichnis und schreibt `check=…` und
//     `e2e=…` nach $GITHUB_OUTPUT. Ist die Liste nicht zu bilden, läuft alles.
//   node tools/merge-gate/cli.mjs gate
//     Liest MERGE_GATE_CHANGES, MERGE_GATE_RUN und MERGE_GATE_NEEDED und endet mit 0 (grün) oder 1.
//
// Ohne Abhängigkeiten, damit die Jobs nur auschecken und den Node des Runners nehmen müssen.
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { decideRuns, gateVerdict } from './merge-gate.mjs';

/**
 * Git mit festen Argumenten im Arbeitsverzeichnis; undefined, wenn der Aufruf scheitert.
 * @param {string[]} args
 */
function git(args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  return result.error === undefined && result.status === 0 ? result.stdout : undefined;
}

/**
 * Die Änderung des Merge-Commits gegenüber seinem ersten Elternteil (dem Stand des Ziel-Zweigs): genau das,
 * woran das Ergebnis dieses Laufs hängt. Ohne Umbenennungserkennung kommen alter und neuer Name einzeln;
 * NUL-getrennt, ohne trim, weil Dateinamen Leerzeichen und Zeilenumbrüche enthalten dürfen.
 */
function changedFiles() {
  if (git(['rev-parse', '--verify', '--quiet', 'HEAD^2']) === undefined) return null;
  const diff = git(['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD']);
  if (diff === undefined) return null;
  return diff.split('\0').filter((name) => name !== '');
}

function decide() {
  const eventName = process.env['MERGE_GATE_EVENT'];
  const files = eventName === 'pull_request' ? changedFiles() : null;
  const { check, e2e } = decideRuns({
    eventName,
    baseRef: process.env['MERGE_GATE_BASE_REF'],
    defaultBranch: process.env['MERGE_GATE_DEFAULT_BRANCH'],
    files,
  });
  const output = process.env['GITHUB_OUTPUT'];
  if (output) appendFileSync(output, `check=${check}\ne2e=${e2e}\n`);
  const listed = files === null ? 'keine Dateiliste' : `${files.length} geänderte Dateien`;
  console.log(`Ereignis ${eventName || 'unbekannt'}, ${listed} → check=${check}, e2e=${e2e}`);
  return 0;
}

function gate() {
  const verdict = gateVerdict({
    changes: process.env['MERGE_GATE_CHANGES'],
    run: process.env['MERGE_GATE_RUN'],
    needed: process.env['MERGE_GATE_NEEDED'],
  });
  (verdict.ok ? console.log : console.error)(verdict.reason);
  return verdict.ok ? 0 : 1;
}

const [command] = process.argv.slice(2);
if (command === 'decide') process.exit(decide());
if (command === 'gate') process.exit(gate());
console.error('Aufruf: cli.mjs decide | cli.mjs gate');
process.exit(2);
