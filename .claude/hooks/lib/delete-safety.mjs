// Rekursives Löschen im Projekt: gesperrt, wenn dabei etwas verschwände, das in keinem Commit steht. Abhängigkeiten
// und Build-Ausgaben ignoriert Git, sie bleiben löschbar. Pfade, die erst zur Laufzeit feststehen, beurteilt er nicht.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { hasUnsavedWork } from './git-safety.mjs';
import { resolvePath } from './shell-command.mjs';

const DELETES = new Set(['rm', 'remove-item', 'ri', 'rmdir', 'rd', 'del', 'erase']);
const RECURSIVE = /^-(?:-recursive|rec\w*|[fvid]*r[fvid]*)$/i;

/**
 * @param {string} parent
 * @param {string} child
 */
const contains = (parent, child) => {
  const path = relative(parent, child);
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path));
};

/** @param {string} root */
function worktrees(root) {
  const list = spawnSync('git', ['worktree', 'list', '--porcelain'], {
    cwd: root,
    encoding: 'utf8',
  });
  const lines = (list.stdout ?? '').split(/\r?\n/).filter((line) => line.startsWith('worktree '));
  return lines.map((line) => resolve(line.slice('worktree '.length)));
}

/**
 * @param {string | null} path
 * @param {string} root
 */
function findingFor(path, root) {
  if (path === null || !existsSync(path)) return null;
  if (contains(path, root)) return 'Das löscht den ganzen Projektordner. Nur durch Sirat.';
  if (!contains(root, path)) return null;
  if (relative(root, path).split(sep).includes('.git'))
    return 'Das löscht die Git-Historie. Nur durch Sirat.';
  const folder = statSync(path).isDirectory() ? path : dirname(path);
  const inside = worktrees(root).filter(
    (worktree) => contains(path, worktree) && existsSync(worktree),
  );
  if (
    !hasUnsavedWork(folder, { untracked: 'normal', path }) &&
    !inside.some((worktree) => hasUnsavedWork(worktree, { untracked: 'normal' }))
  )
    return null;
  return `In ${relative(root, path)} liegen ungesicherte Änderungen. Erst sichern oder Sirat fragen.`;
}

/**
 * Meldungen zu allen rekursiven Lösch-Aufrufen aus `parseCommand`; `root` ist der Hauptordner.
 * @param {import('./shell-command.mjs').Call[]} calls
 * @param {string} root
 */
export function deleteFindings(calls, root) {
  return calls
    .filter(({ name, args }) => DELETES.has(name) && args.some((arg) => RECURSIVE.test(arg)))
    .flatMap(({ args, dir }) =>
      args.filter((arg) => !arg.startsWith('-')).map((arg) => ({ arg, dir })),
    )
    .map(({ arg, dir }) =>
      findingFor(resolvePath(dir, arg.replace(/(^|[\\/])\*$/, '$1.')), resolve(root)),
    )
    .filter((finding) => finding !== null);
}
