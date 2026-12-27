// `pnpm check:quick` — kurze Prüfung dessen, was sich gegenüber `origin/main` geändert hat, gleich womit es geschrieben
// wurde. Meldet alle Funde auf einmal. Tests laufen hier keine, die betroffenen fährt `pnpm test:affected`.
//
// Ohne Angabe zählt der Ordner samt allem, was noch nicht eingecheckt ist. `--push <commit> …` prüft die Commits, die
// hochgeladen werden; so ruft der Hook .claude/hooks/pre-push-check.mjs auf. `--contents <commit> …` sucht dort nur
// verbotene Inhalte und braucht keine Werkzeuge im Ordner. Endcodes: .claude/hooks/lib/quick-check.mjs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createBranch } from '../../.claude/hooks/lib/branch.mjs';
import { LOCAL_RULES } from '../../.claude/hooks/lib/high-risk.mjs';
import { EXIT, LIMIT_MS } from '../../.claude/hooks/lib/quick-check.mjs';
import { LOCAL_REVIEWERS, requiredReviews } from '../../.claude/hooks/lib/reviews.mjs';
import {
  baseOf,
  changedContent,
  changedPaths,
  commitAdditions,
  commitOf,
  pushedMessages,
  rootOf,
  uncommittedPaths,
} from './changes.mjs';
import { commitFindings, contentFindings, messageFindings } from './content.mjs';
import { planChecks } from './plan.mjs';
import { runJobs } from './runner.mjs';

const MAX_LINES = 40;
/** @param {string} text */
const say = (text) => process.stdout.write(`${text}\n`);
/** @param {number} ms */
const seconds = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;

/**
 * @param {string} output
 * @param {string} script
 */
function shorten(output, script) {
  const lines = output.trim().split(/\r?\n/);
  if (lines.length <= MAX_LINES) return lines;
  return [
    ...lines.slice(0, MAX_LINES),
    `… ${lines.length - MAX_LINES} weitere Zeilen, vollständig: pnpm ${script}`,
  ];
}

/** @param {string[]} lines */
const indent = (lines) => lines.map((line) => `  ${line}`).join('\n');

const MODES = new Set(['--push', '--contents']);

/**
 * `names`: was hochgeladen wird (Commits oder Tags); `null` heißt der Ordner.
 * @param {string[]} args
 */
function parseArgs([mode, ...names]) {
  if (mode === undefined) return { names: null, withTools: true };
  if (!MODES.has(mode) || names.length === 0) {
    throw new Error(
      'Aufruf: pnpm check:quick, vor dem Hochladen: --push <commit> …, nur Inhalte: --contents <commit> …',
    );
  }
  return { names, withTools: mode === '--push' };
}

/**
 * @param {string} root
 * @param {string[] | null} names
 */
function contentsOf(root, names) {
  if (names === null) return contentFindings(changedContent(root, baseOf(root)));
  const tips = [...new Set(names.map((name) => commitOf(root, name)))];
  const files = tips.flatMap((tip) => changedContent(root, baseOf(root, tip), tip));
  return [
    ...new Set([
      ...contentFindings(files),
      ...commitFindings(commitAdditions(root, tips)),
      ...messageFindings(pushedMessages(root, names)),
    ]),
  ];
}

/**
 * Typen, Lint und die übrigen Werkzeuge lesen den Ordner, also nur den ausgecheckten Stand.
 * @param {string} root
 * @param {string[] | null} names
 * @returns {{ checkedOut: boolean, notes: string[] }}
 */
function toolScope(root, names) {
  if (names === null) return { checkedOut: true, notes: [] };
  const head = commitOf(root, 'HEAD');
  const tips = names.map((name) => commitOf(root, name));
  const checkedOut = tips.includes(head);
  const notes = [];
  if (tips.some((tip) => tip !== head)) {
    notes.push(
      'Ein Zweig, der hochgeladen wird, ist nicht ausgecheckt: Von ihm sind nur die Inhalte geprüft.',
    );
  }
  if (checkedOut && uncommittedPaths(root).length > 0) {
    notes.push(
      'Im Ordner liegt etwas, das nicht eingecheckt ist: Typen, Lint und Format sind mit dieser Fassung geprüft.',
    );
  }
  return { checkedOut, notes };
}

/**
 * Nur ein Hinweis: Ob die Prüfer da waren, prüft der Merge-Wächter. Deshalb hält hier auch ein Fehler nicht an.
 * @param {string} root
 * @param {string[]} names
 */
async function reviewerNotes(root, names) {
  try {
    // Kurz, damit ein hängendes Git das Hochladen nicht über die Zeitgrenze des Hooks hinaus aufhält.
    const branch = createBranch(root, { timeoutMs: 10_000 });
    const changes = [];
    for (const name of names) {
      const tip = commitOf(root, name);
      changes.push(...(await branch.changes(baseOf(root, tip), tip)));
    }
    const required = requiredReviews({ changes, reviewers: LOCAL_REVIEWERS, areas: LOCAL_RULES });
    if (required.length === 0) return [];
    return [
      `Vorgesehene Prüfer: ${required.map(({ reviewer }) => reviewer).join(', ')}. Vor dem Hochladen nötig, beim ersten Mal mit Code immer auch security-reviewer; Ablauf: node tools/review-proof/cli.mjs plan`,
    ];
  } catch (error) {
    return [`Vorgesehene Prüfer nicht ermittelt (${error.message}).`];
  }
}

/**
 * @param {string} root
 * @returns {import('./plan.mjs').Scripts}
 */
const scriptsOf = (root) => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts;

async function main() {
  const begin = performance.now();
  const root = rootOf(process.cwd());
  const { names, withTools } = parseArgs(process.argv.slice(2));
  const contents = contentsOf(root, names);
  const { checkedOut, notes } = withTools
    ? toolScope(root, names)
    : { checkedOut: false, notes: [] };
  const changed = checkedOut ? changedPaths(root, baseOf(root)) : [];
  const plan =
    changed.length > 0
      ? planChecks({ changed, scripts: scriptsOf(root) })
      : { jobs: [], notes: [] };
  notes.push(
    ...plan.notes,
    ...(withTools && names !== null ? await reviewerNotes(root, names) : []),
  );
  const results = await runJobs(plan.jobs, {
    root,
    limitMs: Math.max(0, Math.round(LIMIT_MS - (performance.now() - begin))),
  });

  if (contents.length > 0)
    say(
      `ROT · Verbotene Inhalte\n${indent(contents)}\n  Reparieren: Stelle ändern, einchecken. Fehlalarm nicht umgehen, sondern Sirat melden.`,
    );
  results.forEach(({ state, name, reason, output }, i) => {
    const { script, repair } = plan.jobs[i];
    if (state === 'red')
      say(`ROT · ${name}\n${indent(shorten(output, script))}\n  Reparieren: ${repair}`);
    if (state === 'incomplete') say(`NICHT GEPRÜFT · ${name}: ${reason}`);
  });
  for (const note of notes) say(`Hinweis: ${note}`);

  const red = results.filter(({ state }) => state === 'red').length + (contents.length > 0 ? 1 : 0);
  const open = results.filter(({ state }) => state === 'incomplete').length;
  const duration = seconds(performance.now() - begin);
  if (red > 0) say(`Kurzprüfung rot: ${red} von ${results.length + 1} Prüfungen (${duration}).`);
  else if (open > 0)
    say(
      `Kurzprüfung nicht vollständig: ${open} von ${results.length + 1} Prüfungen offen (${duration}).`,
    );
  else if (changed.length === 0 && names === null) say('Keine Änderung gegenüber origin/main.');
  else
    say(
      `Kurzprüfung grün: ${results.length + 1} Prüfungen (${duration}). Tests dazu: \`pnpm test:affected\`, alle am Pull Request.`,
    );
  if (red > 0) return EXIT.findings;
  return open > 0 ? EXIT.incomplete : EXIT.green;
}

try {
  process.exitCode = await main();
} catch (error) {
  // Ein eigener Fehler ist weder grün noch ein Fund.
  process.stderr.write(`Kurzprüfung abgebrochen: ${error.message}\n`);
  process.exitCode = 1;
}
