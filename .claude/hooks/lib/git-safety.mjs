// Git-Befehle, die Prüfungen umgehen oder Arbeit vernichten. Wo es darauf ankommt, wird nachgesehen: Ein
// `git restore .` in einem sauberen Ordner verliert nichts und bleibt erlaubt.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolvePath } from './shell-command.mjs';

/**
 * @import { Call } from './shell-command.mjs'
 * @param {string} dir
 * @param {...string} args
 */
const git = (dir, ...args) =>
  spawnSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });

const SAVE_FIRST = 'Erst sichern (Zwischen-Commit auf dem Zweig) oder einzelne Dateien nennen.';
// Größere neue Dateien sind keine Texte, in denen ein Geheimnis steckt (Bilder, Archive).
const MAX_TEXT_BYTES = 1024 * 1024;
const WHOLE_TREE = new Set(['.', './', ':/', ':/.', '*', '/']);
/**
 * @param {string[]} args
 * @param {...string} names
 */
const has = (args, ...names) => args.some((arg) => names.includes(arg));
/**
 * @param {string[]} args
 * @param {string} letter
 */
const shortFlag = (args, letter) =>
  args.some((arg) => new RegExp(`^-(?!-)[a-zA-Z]*${letter}`).test(arg));
/** @param {string[]} args */
const values = (args) => args.filter((arg) => !arg.startsWith('-'));

/**
 * Ob in `dir` etwas verloren ginge; ein unbekannter oder unlesbarer Ordner zählt als ja.
 * @param {string | null} dir
 * @param {{ untracked?: string, path?: string }} [options]
 */
export function hasUnsavedWork(dir, { untracked = 'no', path = '.' } = {}) {
  if (dir === null) return true;
  const result = git(
    dir,
    'status',
    '--porcelain',
    `--untracked-files=${untracked}`,
    '--',
    path === '.' ? ':/' : path,
  );
  return result.status !== 0 || result.stdout.trim() !== '';
}

/**
 * @param {string} command
 * @param {string[]} args
 */
function discardsWholeTree(command, args) {
  if (command === 'switch')
    return has(args, '--discard-changes', '--force') || shortFlag(args, 'f');
  if (command === 'checkout' && (has(args, '--force') || shortFlag(args, 'f'))) return true;
  const onlyIndex = command === 'restore' && (has(args, '--staged') || shortFlag(args, 'S'));
  if (onlyIndex && !has(args, '--worktree') && !shortFlag(args, 'W')) return false;
  return args.some((arg) => WHOLE_TREE.has(arg));
}

/**
 * Zweige, deren letzter Commit in keinem Zweig steckt, der übrig bliebe (lokal oder entfernt).
 * @param {string | null} dir
 * @param {string[]} names
 */
function unsavedBranches(dir, names) {
  if (dir === null) return names;
  const doomed = new Set(names.map((name) => `refs/heads/${name}`));
  return names.filter((name) => {
    const own = `refs/heads/${name}`;
    if (git(dir, 'rev-parse', '--verify', '--quiet', own).status !== 0) return false;
    const refs = git(
      dir,
      'for-each-ref',
      '--contains',
      own,
      '--format=%(refname)',
      'refs/heads',
      'refs/remotes',
    );
    return (
      refs.status !== 0 || refs.stdout.split(/\r?\n/).every((ref) => ref === '' || doomed.has(ref))
    );
  });
}

/** @param {string[]} args */
function pushFinding(args) {
  const refs = values(args).slice(1);
  if (has(args, '--force') || shortFlag(args, 'f') || refs.some((ref) => ref.startsWith('+'))) {
    return 'git push --force ist gesperrt. Wenn es wirklich nötig ist, macht Sirat das selbst.';
  }
  const targets = refs.map((ref) => (ref.split(':').at(-1) ?? '').replace(/^refs\/heads\//, ''));
  return targets.includes('main')
    ? 'Nie direkt auf main hochladen: Zweig hochladen und Pull Request öffnen (rules/git.md).'
    : null;
}

/** @param {string[]} args */
function stashFinding(args) {
  const named = args.slice(1).some((arg) => /^stash@\{|^\d+$/.test(arg));
  if (args[0] !== 'clear' && (named || !['drop', 'pop'].includes(args[0]))) return null;
  return 'Alle Arbeitsordner teilen sich einen Stash-Stapel, das träfe womöglich eine andere Sitzung. Den eigenen Eintrag über seine Marke suchen und mit `git stash apply <SHA>` holen.';
}

/**
 * @param {string[]} args
 * @param {string | null} dir
 */
function branchFinding(args, dir) {
  const deletes = has(args, '--delete') || shortFlag(args, 'd');
  const forced =
    shortFlag(args, 'D') || (deletes && (has(args, '--force') || shortFlag(args, 'f')));
  if (!forced || shortFlag(args, 'r')) return null;
  const lost = unsavedBranches(dir, values(args));
  return lost.length > 0
    ? `Zweig ${lost.join(', ')} hat Commits, die sonst nirgends stehen. Erst hochladen oder Sirat fragen.`
    : null;
}

/**
 * @param {string[]} args
 * @param {string | null} dir
 */
function worktreeFinding(args, dir) {
  if (args[0] !== 'remove' || !(has(args, '--force') || shortFlag(args, 'f'))) return null;
  const target = resolvePath(dir, values(args)[1]);
  if (target !== null && !existsSync(target)) return null;
  return hasUnsavedWork(target, { untracked: 'normal' })
    ? `Im Arbeitsordner liegen ungesicherte Änderungen. ${SAVE_FIRST}`
    : null;
}

/**
 * @param {string[]} words
 * @param {string | null} dir
 */
function findingFor([command, ...args], dir) {
  if (['commit', 'push', 'merge', 'rebase'].includes(command) && has(args, '--no-verify')) {
    return '--no-verify umgeht die Prüfungen. Ursache beheben statt Hooks überspringen (rules/git.md).';
  }
  switch (command) {
    case 'commit':
      return args.some((arg) => /^-[aeipqsv]*n/.test(arg))
        ? '-n umgeht die Prüfungen wie --no-verify (rules/git.md).'
        : null;
    case 'push':
      return pushFinding(args);
    case 'reset':
      return has(args, '--hard')
        ? 'Dieser Befehl verwirft Arbeit unwiederbringlich. Erst Sirat fragen.'
        : null;
    case 'clean':
      return (has(args, '--force') || shortFlag(args, 'f')) &&
        !has(args, '--dry-run') &&
        !shortFlag(args, 'n')
        ? 'Dieser Befehl löscht Dateien, die in keinem Commit stehen. Erst Sirat fragen.'
        : null;
    case 'restore':
    case 'checkout':
    case 'switch':
      return discardsWholeTree(command, args) && hasUnsavedWork(dir)
        ? `Im Ordner liegen ungesicherte Änderungen, der Befehl verwirft sie alle. ${SAVE_FIRST}`
        : null;
    case 'stash':
      return stashFinding(args);
    case 'branch':
      return branchFinding(args, dir);
    case 'worktree':
      return worktreeFinding(args, dir);
    default:
      return null;
  }
}

/**
 * Meldungen zu allen Git-Aufrufen aus `parseCommand`.
 * @param {Call[]} calls
 */
export function gitFindings(calls) {
  return calls
    .filter((call) => call.name === 'git')
    .map((call) => findingFor(call.args, call.dir))
    .filter((finding) => finding !== null);
}

/**
 * Was ein Commit in diesem Befehl mitnähme: je Ordner die Dateinamen und die neuen Zeilen. Dazu gehört auch, was
 * derselbe Befehl erst vormerkt (`git add … && git commit`). `error` steht, wenn sich das nicht feststellen lässt.
 * @param {Call[]} calls
 * @returns {PendingCommit[]}
 */
export function pendingCommits(calls) {
  /** @type {PendingCommit[]} */
  const commits = [];
  /** @type {Map<string | null, string[]>} */
  const added = new Map();
  for (const { name, args, dir } of calls) {
    if (name !== 'git') continue;
    if (args[0] === 'add')
      added.set(dir, [...(added.get(dir) ?? []), ...addedPaths(args.slice(1))]);
    if (args[0] !== 'commit') continue;
    if (dir === null) {
      commits.push({
        error:
          'Der Ordner des Commits ist nicht erkennbar. Den Pfad ausschreiben statt eine Variable zu nehmen.',
      });
      continue;
    }
    const all = args.some((arg) => arg === '--all' || /^-(?!-)[a-zA-Z]*a/.test(arg));
    commits.push(changesIn(dir, { all, added: added.get(dir) ?? [] }));
  }
  return commits;
}

/**
 * Pfade hinter `git add`; ohne lesbaren Pfad (`-A`, Variable) zählt der ganze Arbeitsordner.
 * @param {string[]} args
 */
function addedPaths(args) {
  const paths = values(args);
  const whole =
    paths.length === 0 || has(args, '-A', '--all') || paths.some((path) => /[$`]/.test(path));
  return whole ? [':/'] : paths;
}

/**
 * @typedef {{ error: string, files?: undefined, text?: undefined } | { error?: undefined, files: string[], text: string }} PendingCommit
 * @param {string} dir
 * @param {{ all: boolean, added: string[] }} options
 * @returns {PendingCommit}
 */
function changesIn(dir, { all, added }) {
  const files = [];
  const lines = [];
  const sources = [['--cached', '--']];
  if (all) sources.push(['--']);
  else if (added.length > 0) sources.push(['--', ...added]);
  for (const args of sources) {
    const names = git(dir, 'diff', '--name-only', ...args);
    const diff = git(dir, 'diff', '-U0', ...args);
    // Ohne lesbaren Diff kein Urteil — lieber blockieren als ungeprüft durchlassen.
    if (names.status !== 0 || diff.status !== 0) {
      const reason = diff.error?.message ?? `Exit ${diff.status ?? names.status}`;
      return {
        error: `Die Änderungen ließen sich nicht auf Geheimnisse prüfen (git diff ${args.join(' ')}: ${reason}).`,
      };
    }
    files.push(...names.stdout.split(/\r?\n/).filter(Boolean));
    lines.push(
      ...diff.stdout
        .split(/\r?\n/)
        .filter((line) => line.startsWith('+') && !line.startsWith('+++')),
    );
  }
  if (added.length > 0) {
    const list = git(dir, 'ls-files', '--others', '--exclude-standard', '-z', '--', ...added);
    const names = list.stdout.split('\0').filter(Boolean);
    files.push(...names);
    for (const path of names.map((name) => resolve(dir, name))) {
      // Ein Repo im Repo führt Git als Ordner auf, ein toter Verweis hat kein Ziel.
      const info = statSync(path, { throwIfNoEntry: false });
      if (info?.isFile() && info.size <= MAX_TEXT_BYTES) lines.push(readFileSync(path, 'utf8'));
    }
  }
  return { files, text: lines.join('\n') };
}
