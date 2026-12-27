// PostToolUse (Bash|PowerShell), im Hintergrund: Nach `gh pr create` oder `gh pr ready` wartet der Wächter auf
// die CI und mergt den Pull Request, sobald alles grün ist (Regeln: lib/pr-merge.mjs, rules/git.md). Exit 2
// weckt die Sitzung mit dem Ergebnis (`asyncRewake`). Einen Entwurf mergt er nie, meldet aber Rot und Grün. Er lebt nur,
// solange die Sitzung offen ist.
//
// Von Hand, etwa nach einer Korrektur:  node .claude/hooks/pr-merge-guard.mjs <Nummer>
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { readInput } from './lib.mjs';
import { createBranch } from './lib/branch.mjs';
import { gh } from './lib/gh.mjs';
import {
  REPO,
  againText,
  createGitHub,
  heldText,
  pullRequestFromHook,
  startText,
  watchPullRequest,
} from './lib/pr-merge.mjs';

const github = createGitHub(gh);
const branch = createBranch(fileURLToPath(new URL('../..', import.meta.url)));

/**
 * @import { WatchResult } from './lib/pr-merge.mjs'
 * @type {{ [Outcome in WatchResult['outcome']]: (result: WatchResult & { outcome: Outcome }) => string }}
 */
const TEXT = {
  merged: (r) =>
    (r.byGuard ? 'CI grün, gemergt.' : 'Bereits gemergt, nicht durch den Wächter.') +
    ' Sirat kurz melden; Aufräumen nach rules/git.md.',
  red: (r) =>
    `${r.draft ? 'Entwurf' : 'NICHT gemergt'}, rot: ${r.failed.join(', ')}. Ursache beheben und pushen. ${againText(r.number)}`,
  conflict: (r) => `NICHT gemergt: Konflikt mit main. Auflösen und pushen. ${againText(r.number)}`,
  protected: heldText,
  unreviewed: heldText,
  draft: (r) =>
    `Entwurf, alle Prüfungen grün, nicht gemergt. Nach weiterem Hochladen den Wächter ${startText(r.number)}. Darf der Pull Request gemergt werden (Vorführung bestätigt): \`gh pr ready\`, dann mergt er.`,
  released: (r) =>
    `Entwurf wurde freigegeben, diese Beobachtung endet. Kam das nicht von \`gh pr ready\` hier, den Wächter ${startText(r.number)}`,
  closed: () => 'Ohne Merge geschlossen, Wächter beendet.',
  fork: () => 'Kommt aus einem fremden Repo, wird nie automatisch gemergt.',
  'other-base': () => 'Zielt nicht auf main, wird nicht automatisch gemergt.',
  'not-new': (r) =>
    `Nicht gerade erst erstellt, deshalb nicht angefasst. Wenn gewollt: node .claude/hooks/pr-merge-guard.mjs ${r.number}`,
  'always-behind': (r) =>
    `NICHT gemergt: main war nach ${r.updates} Aktualisierungen wieder neuer. ${againText(r.number)}`,
  'merge-refused': (r) => `NICHT gemergt, GitHub lehnt ab: ${r.detail}`,
  stuck: (r) =>
    `NICHT gemergt: alles grün, GitHub gibt den Merge aber nicht frei (${r.detail}). Seite des Pull Requests ansehen.`,
  'github-error': (r) =>
    `NICHT gemergt, der Wächter kommt nicht weiter: ${r.detail}. ${againText(r.number)} Kommt es wieder, Sirat melden.`,
  timeout: (r) =>
    `NICHT gemergt: Die CI wurde in knapp drei Stunden nicht fertig. ${againText(r.number)}`,
};

/**
 * @param {string} text
 * @param {number} code
 */
function finish(text, code) {
  process.stderr.write(`Merge-Wächter: ${text}\n`);
  process.exitCode = code;
}

/**
 * @param {number} number
 * @param {boolean} justCreated
 * @param {number} mergedCode
 */
async function watch(number, justCreated, mergedCode) {
  const result = await watchPullRequest({
    number,
    github,
    branch,
    sleep,
    now: Date.now,
    justCreated,
  });
  const updated =
    result.updates > 0 ? ' main wurde in den Zweig geholt; lokal erst `git pull`.' : '';
  finish(
    `${REPO}#${number} — ${/** @type {(result: WatchResult) => string} */ (TEXT[result.outcome])(result)}${updated}`,
    result.outcome === 'merged' ? mergedCode : 2,
  );
}

/** @param {string[]} args */
async function main([manual]) {
  if (manual !== undefined) {
    if (/^[1-9]\d*$/.test(manual)) await watch(Number(manual), false, 0);
    else finish('Aufruf: node .claude/hooks/pr-merge-guard.mjs <Nummer des Pull Requests>', 2);
    return;
  }
  const target = pullRequestFromHook(readInput());
  if (target?.unclear) {
    finish(
      'Nummer des Pull Requests nicht erkannt, es läuft kein Wächter. Starten: node .claude/hooks/pr-merge-guard.mjs <Nummer>',
      2,
    );
  } else if (target) {
    await watch(target.number, target.created, 2);
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  // Nur Exit 2 weckt die Sitzung. Dass sich der Hook überhaupt laden lässt, prüft der Sitzungsstart.
  finish(`abgestürzt, es läuft kein Wächter: ${error.message}. Sirat melden.`, 2);
}
