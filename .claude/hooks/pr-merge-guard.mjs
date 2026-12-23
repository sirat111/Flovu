// PostToolUse (Bash|PowerShell), im Hintergrund: Nach `gh pr create` oder `gh pr ready` wartet der Wächter auf
// die CI und mergt den Pull Request, sobald alles grün ist (Regeln: lib/pr-merge.mjs, rules/git.md). Exit 2
// weckt die Sitzung mit dem Ergebnis (`asyncRewake`). Er lebt nur, solange die Sitzung offen ist.
//
// Von Hand, etwa nach einer Korrektur:  node .claude/hooks/pr-merge-guard.mjs <Nummer>
import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { readInput } from './lib.mjs';
import { REPO, createGitHub, pullRequestFromHook, watchPullRequest } from './lib/pr-merge.mjs';

const run = promisify(execFile);

async function gh(...args) {
  try {
    const { stdout } = await run('gh', args, {
      timeout: 60_000,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, GH_PROMPT_DISABLED: '1' },
    });
    return stdout;
  } catch (error) {
    const reason = String(error.stderr || error.message).trim().split('\n')[0].slice(0, 300);
    throw new Error(reason, { cause: error });
  }
}

const github = createGitHub(gh);

function reasonList(reasons) {
  const byReason = Map.groupBy(reasons, (entry) => entry.reason);
  return [...byReason].map(([reason, entries]) => {
    const paths = [...new Set(entries.map((entry) => entry.path))];
    const more = paths.length > 3 ? ` und ${paths.length - 3} weitere` : '';
    return `${reason} (${paths.slice(0, 3).join(', ')}${more})`;
  }).join('; ');
}

const AGAIN = (number) => `Danach den Wächter neu starten (im Hintergrund): node .claude/hooks/pr-merge-guard.mjs ${number}`;
const TEXT = {
  merged: (r) =>
    (r.byGuard ? 'CI grün, gemergt.' : 'Bereits gemergt, nicht durch den Wächter.') +
    ' Sirat kurz melden; Aufräumen nach rules/git.md.',
  red: (r) => `NICHT gemergt, rot: ${r.failed.join(', ')}. Ursache beheben und pushen. ${AGAIN(r.number)}`,
  conflict: (r) => `NICHT gemergt: Konflikt mit main. Auflösen und pushen. ${AGAIN(r.number)}`,
  protected: (r) =>
    `CI grün, aber NICHT gemergt, Stufe „hoch“: ${reasonList(r.reasons)}. Sirat in Alltagssprache sagen, was sich dort ändert, und ihn selbst mergen lassen. Liegt es nur an der Fassung des Wächters: aus einem Ordner auf aktuellem main neu starten.`,
  draft: () => 'Entwurf, wird nicht gemergt. `gh pr ready` startet den Wächter.',
  closed: () => 'Ohne Merge geschlossen, Wächter beendet.',
  fork: () => 'Kommt aus einem fremden Repo, wird nie automatisch gemergt.',
  'other-base': () => 'Zielt nicht auf main, wird nicht automatisch gemergt.',
  'not-new': (r) => `Nicht gerade erst erstellt, deshalb nicht angefasst. Wenn gewollt: node .claude/hooks/pr-merge-guard.mjs ${r.number}`,
  'always-behind': (r) => `NICHT gemergt: main war nach ${r.updates} Aktualisierungen wieder neuer. ${AGAIN(r.number)}`,
  'merge-refused': (r) => `NICHT gemergt, GitHub lehnt ab: ${r.detail}`,
  stuck: (r) => `NICHT gemergt: alles grün, GitHub gibt den Merge aber nicht frei (${r.detail}). Seite des Pull Requests ansehen.`,
  'github-error': (r) => `NICHT gemergt: GitHub dauerhaft nicht erreichbar (${r.detail}). ${AGAIN(r.number)}`,
  timeout: (r) => `NICHT gemergt: Die CI wurde in knapp drei Stunden nicht fertig. ${AGAIN(r.number)}`,
};

function finish(text, code) {
  process.stderr.write(`Merge-Wächter: ${text}\n`);
  process.exitCode = code;
}

async function watch(number, justCreated, mergedCode) {
  const result = await watchPullRequest({ number, github, sleep, now: Date.now, justCreated });
  const updated = result.updates > 0 ? ' main wurde in den Zweig geholt; lokal erst `git pull`.' : '';
  finish(`${REPO}#${number} — ${TEXT[result.outcome](result)}${updated}`, result.outcome === 'merged' ? mergedCode : 2);
}

const [manual] = process.argv.slice(2);
if (manual !== undefined) {
  if (/^[1-9]\d*$/.test(manual)) await watch(Number(manual), false, 0);
  else finish('Aufruf: node .claude/hooks/pr-merge-guard.mjs <Nummer des Pull Requests>', 2);
} else {
  const target = pullRequestFromHook(readInput());
  if (target?.unclear) {
    finish('Nummer des Pull Requests nicht erkannt, es läuft kein Wächter. Starten: node .claude/hooks/pr-merge-guard.mjs <Nummer>', 2);
  } else if (target) {
    await watch(target.number, target.created, 2);
  }
}
