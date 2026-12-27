// Was sich gegenüber `origin/main` geändert hat: Pfade, Inhalte mit den neuen Zeilen und die neuen Zeilen je Commit.
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'origin/main';
// Mehr Zeilen als jede Datei hat: So enthält der Diff die ganze Datei, und ein einziger Aufruf liefert alle.
const WHOLE_FILE = '-U10000000';
// Unabhängig von den Git-Einstellungen des Rechners.
const DIFF = ['--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/'];

/**
 * @typedef {{ path: string, lines: string[], added: Set<number>, isNew: boolean }} ChangedText
 * @param {string} root
 * @param {...string} args
 */
function git(root, ...args) {
  const result = spawnSync('git', ['--no-optional-locks', '-c', 'core.quotePath=false', ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.status !== 0) {
    const reason = result.error?.message ?? result.stderr.trim().split('\n')[0];
    throw new Error(`git ${args.find((arg) => !arg.startsWith('-'))}: ${reason}`);
  }
  return result.stdout;
}

/** @param {string} dir */
export const rootOf = (dir) => git(dir, 'rev-parse', '--show-toplevel').trim();
/**
 * @param {string} root
 * @param {string} name
 */
export const commitOf = (root, name) =>
  git(root, 'rev-parse', '--verify', '--end-of-options', `${name}^{commit}`).trim();

/**
 * Der Stand von `main`, von dem `tip` abzweigt.
 * @param {string} root
 * @param {string} [tip]
 */
export function baseOf(root, tip = 'HEAD') {
  try {
    return git(root, 'merge-base', BASE, tip).trim();
  } catch (error) {
    throw new Error(
      `Vergleichsstand ${BASE} nicht gefunden, zuerst: git fetch origin main (${error.message})`,
      { cause: error },
    );
  }
}

/** @param {string} text */
const list = (text) => text.split('\0').filter(Boolean);
/** @param {string} root */
const untracked = (root) => list(git(root, 'ls-files', '--others', '--exclude-standard', '-z'));

/**
 * @param {string} root
 * @param {string} path
 */
function isFile(root, path) {
  return lstatSync(join(root, path), { throwIfNoEntry: false })?.isFile() ?? false;
}

/**
 * Alle Dateien des Ordners zu einem Muster von Git, auch noch nicht eingecheckte.
 * @param {string} root
 * @param {string} pattern
 */
export const filesMatching = (root, pattern) =>
  list(
    git(root, 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', pattern),
  ).filter((path) => isFile(root, path));

/**
 * Alle Pfade, die im Ordner anders sind als in `base`, auch gelöschte und der alte Name umbenannter Dateien.
 * @param {string} root
 * @param {string} base
 */
export function changedPaths(root, base) {
  const paths = [
    ...list(git(root, 'diff', '--name-only', '--no-renames', '-z', base)),
    ...untracked(root),
  ];
  return [...new Set(paths)].sort().map((path) => ({ path, exists: isFile(root, path) }));
}

/** @param {string} root */
export function uncommittedPaths(root) {
  return [
    ...new Set([
      ...list(git(root, 'diff', '--name-only', '--no-renames', '-z', 'HEAD')),
      ...untracked(root),
    ]),
  ];
}

/** @param {string} line */
const withoutReturn = (line) => line.replace(/\r$/, '');

/**
 * Zerlegt einen Diff mit ganzen Dateien. Gezählt wird nach dem Kopf jedes Abschnitts, Inhalt darf wie ein Kopf aussehen.
 * @param {string} text
 */
function parseDiff(text) {
  /** @type {Omit<ChangedText, 'path'>[]} */
  const files = [];
  // Leer nur bis zur ersten Zeile: Jeder Diff beginnt mit `diff --git`.
  let file = /** @type {Omit<ChangedText, 'path'>} */ (/** @type {unknown} */ (undefined));
  let oldLeft = 0;
  let newLeft = 0;
  for (const line of text.split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      const kind = line[0];
      if (kind === '\\') continue;
      if (kind !== '+') oldLeft -= 1;
      if (kind === '-') continue;
      newLeft -= 1;
      file.lines.push(withoutReturn(line.slice(1)));
      if (kind === '+') file.added.add(file.lines.length);
    } else if (line.startsWith('@@ ')) {
      const [, oldCount, newCount] = /** @type {RegExpExecArray} */ (
        /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line)
      );
      oldLeft = Number(oldCount ?? 1);
      newLeft = Number(newCount ?? 1);
    } else if (line.startsWith('diff --git ')) {
      file = { lines: [], added: new Set(), isNew: false };
      files.push(file);
    } else if (line.startsWith('new file mode ')) {
      file.isNew = true;
    }
  }
  return files;
}

/**
 * @param {string} root
 * @param {string} path
 * @returns {ChangedText}
 */
function readWhole(root, path) {
  const text = isFile(root, path) ? readFileSync(join(root, path), 'utf8') : '';
  // Ein Nullbyte heißt für Git: keine Textdatei.
  const lines =
    text === '' || text.includes('\0')
      ? []
      : text.replace(/\n$/, '').split('\n').map(withoutReturn);
  return { path, lines, added: new Set(lines.map((_, i) => i + 1)), isNew: true };
}

/**
 * Die geänderten Dateien mit ihrem ganzen neuen Text: `lines`, dazu in `added` die Nummern (ab 1) der neuen Zeilen.
 * Mit `tip` der Stand dieses Commits, sonst der des Ordners samt Dateien, die Git noch nicht kennt.
 * @param {string} root
 * @param {string} base
 * @param {string} [tip]
 * @returns {ChangedText[]}
 */
export function changedContent(root, base, tip) {
  const range = [
    ...DIFF,
    '--find-renames',
    '--diff-filter=d',
    base,
    ...(tip === undefined ? [] : [tip]),
    '--',
  ];
  // Die Pfade kommen aus der Liste ohne Maskierung, in derselben Reihenfolge wie im Diff.
  const fields = list(git(root, 'diff', '--name-status', '-z', ...range));
  /** @type {string[]} */
  const paths = [];
  while (fields.length > 0) {
    const renamed = /^[RC]/.test(/** @type {string} */ (fields.shift()));
    if (renamed) fields.shift();
    paths.push(/** @type {string} */ (fields.shift()));
  }
  const files = parseDiff(git(root, 'diff', WHOLE_FILE, ...range));
  if (files.length !== paths.length)
    throw new Error(`Diff nicht lesbar: ${files.length} Dateien statt ${paths.length}.`);
  const known = files.map((file, i) => ({ path: paths[i], ...file }));
  return tip === undefined
    ? [...known, ...untracked(root).map((path) => readWhole(root, path))]
    : known;
}

/**
 * Nachrichten der Commits, die GitHub noch nicht hat, und der Tags unter `names`: Auch sie stehen danach öffentlich.
 * @param {string} root
 * @param {string[]} names
 */
export function pushedMessages(root, names) {
  const log = git(root, 'log', '--format=%x00%h%n%B', ...names, '--not', '--remotes=origin', '--');
  const commits = log
    .split('\0')
    .slice(1)
    .map((part) => {
      const [commit, ...lines] = part.split('\n');
      return { source: `Commit ${commit}`, text: lines.join('\n') };
    });
  const tags = names
    .filter((name) => git(root, 'cat-file', '-t', name).trim() === 'tag')
    .map((name) => git(root, 'cat-file', 'tag', name))
    .map((text) => ({ source: `Tag ${/^tag (.*)$/m.exec(text)?.[1]}`, text }));
  return [...commits, ...tags];
}

/**
 * Die neuen Zeilen jedes Commits, den GitHub noch nicht hat, je Datei zusammengefasst. Hochgeladen wird die ganze
 * Geschichte, also auch, was ein späterer Commit wieder entfernt.
 * @param {string} root
 * @param {string[]} tips
 */
export function commitAdditions(root, tips) {
  const log = git(
    root,
    'log',
    '--format=%x00%h',
    '--patch',
    '--cc',
    '-U0',
    ...DIFF,
    '--no-renames',
    ...tips,
    '--not',
    '--remotes=origin',
    '--',
  );
  /** @type {{ commit: string, path: string, added: string[] }[]} */
  const additions = [];
  for (const part of log.split('\0').slice(1)) {
    const [commit, ...lines] = part.split('\n');
    /** @type {{ commit: string, path: string, added: string[] } | undefined} */
    let current;
    for (const line of lines) {
      const header = /^diff --(?:git a\/.* b\/|cc |combined )(.*)$/.exec(line);
      if (header !== null) {
        current = { commit, path: header[1], added: [] };
        additions.push(current);
      } else if (line.startsWith('+') && !line.startsWith('+++ b/')) {
        current?.added.push(withoutReturn(line.replace(/^\++/, '')));
      }
    }
  }
  return additions.map(({ added, ...rest }) => ({ ...rest, text: added.join('\n') }));
}
