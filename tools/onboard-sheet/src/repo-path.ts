import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Wurzel des Repos, aus der Lage dieses Werkzeugs (tools/onboard-sheet/src).
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

// Der echte Pfad, auch hinter einer Verknüpfung. Gibt es ihn noch nicht, der echte Pfad des nächsten vorhandenen
// Ordners darüber mit dem Rest daran: Sonst führte eine Verknüpfung weiter oben unbemerkt ins Repo.
function realOrResolved(path: string): string {
  const absolute = resolve(path);
  const rest: string[] = [];
  let current = absolute;
  for (;;) {
    try {
      return join(realpathSync.native(current), ...rest.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return absolute;
      rest.push(basename(current));
      current = parent;
    }
  }
}

// Liegt der Pfad in diesem Repo (oder ist er das Repo)? Unter Windows ohne Unterschied in der Groß- und
// Kleinschreibung. Ein Ordner wie `..kunde` liegt darin.
export function isInsideRepo(path: string): boolean {
  const rel = relative(realOrResolved(REPO_ROOT), realOrResolved(path));
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

// Liegt der Pfad in irgendeinem Git-Repo, etwa einem anderen Arbeitsordner oder dem Haupt-Checkout neben einem
// Worktree? Erkannt an `.git` in ihm oder einem Ordner darüber.
export function isInsideGitRepo(path: string): boolean {
  let current = realOrResolved(path);
  for (;;) {
    if (existsSync(join(current, '.git'))) return true;
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

// Kundendaten gehören in kein Repo.
export function isInAnyRepo(path: string): boolean {
  return isInsideRepo(path) || isInsideGitRepo(path);
}

export function samePath(a: string, b: string): boolean {
  return relative(realOrResolved(a), realOrResolved(b)) === '';
}
