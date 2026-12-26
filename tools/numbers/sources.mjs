// Alle vergebenen Nummern eines Repos: aus lokalen und entfernten Zweigen und aus den Dateien aller
// Arbeitsordner, auch den noch nicht eingecheckten.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { KINDS, numberOf } from './numbers.mjs';

const FETCH_TIMEOUT_MS = 30_000;

/**
 * @typedef {import('./numbers.mjs').Kind} Kind
 * @param {string} cwd
 * @param {string[]} args
 * @param {{ input?: string }} [options]
 */
function git(cwd, args, options = {}) {
  const result = spawnSync('git', args, { cwd, maxBuffer: 256 * 1024 * 1024, ...options });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0)
    throw new Error(`git ${args[0]}: ${result.stderr.toString('utf8').trim()}`);
  return result.stdout;
}

/** @param {Buffer} buffer */
const lines = (buffer) => buffer.toString('utf8').split('\n').filter(Boolean);

/** @param {string} cwd */
export function repositoryAt(cwd) {
  const [common, root] = lines(git(cwd, ['rev-parse', '--git-common-dir', '--show-toplevel']));
  return { root, commonDir: isAbsolute(common) ? common : join(cwd, common) };
}

// Holt den Stand der entfernten Zweige. Fragt nie nach Zugangsdaten; ohne Netz geht es mit dem letzten Stand weiter.
/** @param {string} cwd */
export function fetchRemotes(cwd) {
  const result = spawnSync('git', ['fetch', '--all', '--quiet'], {
    cwd,
    timeout: FETCH_TIMEOUT_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
  });
  return result.error === undefined && result.status === 0;
}

// Einträge eines Git-Ordners in der Rohform von `cat-file`: je Eintrag `<Rechte> <Name>`, ein Nullbyte und
// 20 (SHA-1) oder 32 (SHA-256) Byte Kennung.
/**
 * @param {Buffer} tree
 * @param {number} idBytes
 */
function entryNames(tree, idBytes) {
  const names = [];
  for (let at = 0; at < tree.length;) {
    const end = tree.indexOf(0, at);
    names.push(tree.toString('utf8', tree.indexOf(0x20, at) + 1, end));
    at = end + 1 + idBytes;
  }
  return names;
}

// Alle Ordner aller Zweige in einem einzigen Aufruf: Ein Prozess je Zweig dauerte bei über 200 Zweigen Sekunden.
/**
 * @param {string} cwd
 * @param {string[]} dirs
 */
function branchPaths(cwd, dirs) {
  const refs = lines(
    git(cwd, [
      'for-each-ref',
      '--format=%(objectname) %(refname:short)',
      'refs/heads',
      'refs/remotes',
    ]),
  ).map((line) => ({
    commit: line.slice(0, line.indexOf(' ')),
    place: line.slice(line.indexOf(' ') + 1),
  }));
  const wanted = refs.flatMap(({ commit, place }) => dirs.map((dir) => ({ commit, place, dir })));
  if (wanted.length === 0) return [];

  const output = git(cwd, ['cat-file', '--batch'], {
    input: wanted.map(({ commit, dir }) => `${commit}:${dir}\n`).join(''),
  });
  const found = [];
  let at = 0;
  for (const { place, dir } of wanted) {
    const headerEnd = output.indexOf(0x0a, at);
    const header = output.toString('utf8', at, headerEnd);
    at = headerEnd + 1;
    if (header.endsWith(' missing')) continue; // Den Ordner gibt es auf diesem Zweig nicht.
    const [id, type, size] = header.split(' ');
    const content = output.subarray(at, at + Number(size));
    // Auch hinter einer Datei dieses Namens weitergehen, sonst gälte ihr Inhalt als nächste Antwort.
    at += Number(size) + 1;
    if (type !== 'tree') continue;
    for (const name of entryNames(content, id.length / 2))
      found.push({ path: `${dir}/${name}`, place });
  }
  return found;
}

/**
 * @param {string} cwd
 * @param {string[]} dirs
 */
function worktreePaths(cwd, dirs) {
  const roots = lines(git(cwd, ['worktree', 'list', '--porcelain']))
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length));
  return roots.flatMap((root) =>
    dirs
      .filter((dir) => existsSync(join(root, dir)))
      .flatMap((dir) =>
        readdirSync(join(root, dir)).map((name) => ({
          path: `${dir}/${name}`,
          place: `Ordner ${basename(root)}`,
        })),
      ),
  );
}

// Je Nummer die Orte, an denen es sie gibt.
/**
 * @param {string} cwd
 * @param {Kind} kind
 */
export function placesByNumber(cwd, kind) {
  const { dirs } = KINDS[kind];
  // Erst die Ordner, dann die Zweige: Checkt dazwischen jemand seine Datei ein und wechselt den Zweig, war sie
  // schon im Ordner zu sehen. Umgekehrt fehlte sie in beiden.
  const inWorktrees = worktreePaths(cwd, dirs);
  /** @type {Map<number, string[]>} */
  const places = new Map();
  for (const { path, place } of [...branchPaths(cwd, dirs), ...inWorktrees]) {
    const number = numberOf(kind, path);
    if (number !== null) places.set(number, [...(places.get(number) ?? []), place]);
  }
  return places;
}

/**
 * @param {string} root
 * @param {Kind} kind
 */
export function numbersInFolder(root, kind) {
  return KINDS[kind].dirs
    .filter((dir) => existsSync(join(root, dir)))
    .flatMap((dir) => readdirSync(join(root, dir)).map((name) => numberOf(kind, `${dir}/${name}`)))
    .filter((number) => number !== null);
}
