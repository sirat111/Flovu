// Welche Änderungen der Merge-Wächter liegen lässt, damit Sirat sie vor dem Merge ansieht: Pfade der Stufe
// „hoch“ (high-risk-paths.json) und alles, was eine Prüfung schwächt. Ohne Netz; die Dateiliste kommt herein.
import { readFileSync } from 'node:fs';

/**
 * @typedef {Record<string, string[]>} Rules Grund → Pfadmuster
 * @typedef {{ path: string, previous: string | null, status: string, changes: number, patch: string | null }} ChangedFile
 * @typedef {{ reason: string, path: string }} Reason
 */
export const RULES_PATH = '.claude/hooks/lib/high-risk-paths.json';
/** @type {Rules} */
export const LOCAL_RULES = JSON.parse(
  readFileSync(new URL('./high-risk-paths.json', import.meta.url), 'utf8'),
);

// So viele Dateien listet GitHub je Pull Request höchstens auf; darüber fehlt der Rest ohne Hinweis.
const MAX_LISTED_FILES = 3000;

/** @type {Record<string, string>} */
const GLOB_PARTS = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*' };
/**
 * Ein Pfadmuster als regulärer Ausdruck: `**` über Ordner hinweg, `*` innerhalb eines Namens.
 * @param {string} glob
 */
export const globPattern = (glob) =>
  new RegExp(
    `^${glob.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*\*\/|\*\*|\*/g, (part) => GLOB_PARTS[part])}$`,
  );

/**
 * Vereint zwei Listen; geschützt ist, was eine von beiden schützt.
 * @template T
 * @param {Record<string, T[]>} first
 * @param {Record<string, T[]>} second
 * @returns {Record<string, T[]>}
 */
export function combineRules(first, second) {
  const reasons = new Set([...Object.keys(first), ...Object.keys(second)]);
  return Object.fromEntries(
    [...reasons].map((reason) => [
      reason,
      [...new Set([...(first[reason] ?? []), ...(second[reason] ?? [])])],
    ]),
  );
}

// Nur wo Vitest und Playwright suchen: Ein Test unter docs/ oder __fixtures__/ läuft nie.
/** @param {string | null} path */
const isTest = (path) =>
  path !== null &&
  /^(?:apps|packages|tools|e2e|\.claude)\/(?:.*\/)?[^/]+\.(?:test|spec)\.[cm]?[jt]sx?$/.test(
    path,
  ) &&
  !/\/(?:__fixtures__|dist|node_modules)\//.test(path);
const SKIP_MARK = new RegExp(
  [
    String.raw`\b(?:it|test|describe|suite)(?:\.\w+)*\.(?:skip|skipIf|runIf|todo|only|fixme|fails)\b`,
    String.raw`[{,]\s*(?:skip|todo|only|fails)\s*:`,
    String.raw`\b(?:ctx|context|testInfo)\.skip\s*\(`,
    String.raw`(?<![\w.])skip\s*\(`,
  ].join('|'),
  'g',
);
const EXPECTATION = /\bexpect(?:\.\w+)*\s*\(/g;
const SWITCHED_OFF = /eslint-disable|@ts-(?:ignore|expect-error|nocheck)|fluvo-pii-ok/g;
const TEST_CASE = /\b(?:it|test)(?:\.\w+)*\s*\(/g;
const COMMENT = /^\s*(?:\/\/|\/?\*)/;
// Eine Zeile einer Testtabelle (`it.each`): ein Wert, eine Liste oder ein Objekt mit Komma am Ende.
const TABLE_ROW = /^\s*(?:\[.*\]|\{.*\}|'.*'|".*"|`.*`|-?\d[\d_.]*),\s*(?:\/\/.*)?$/;
const INLINE_TABLE = /\.each\(\s*\[(.*)\]\s*\)/;

/**
 * Wie viele Testfälle eine Zeile ungefähr beiträgt; reicht, um Zuwachs und Verlust zu vergleichen.
 * @param {string} line
 */
function testCases(line) {
  if (COMMENT.test(line)) return 0;
  if (TABLE_ROW.test(line)) return 1;
  const separators = INLINE_TABLE.exec(line)?.[1].match(/,(?=\s*\S)/g)?.length ?? 0;
  return (line.match(TEST_CASE)?.length ?? 0) + separators;
}

/**
 * @param {RegExp} pattern
 * @returns {(line: string) => number}
 */
const count = (pattern) => (line) => line.match(pattern)?.length ?? 0;
const skipMarks = count(SKIP_MARK);
const switchedOff = count(SWITCHED_OFF);
/** @param {string} line */
const expectations = (line) => (COMMENT.test(line) ? 0 : count(EXPECTATION)(line));

/**
 * Summe über die neuen Zeilen, abzüglich der entfernten.
 * @param {string} patch
 * @param {(line: string) => number} measure
 */
function netCount(patch, measure) {
  let net = 0;
  for (const line of patch.split('\n')) {
    if (line.startsWith('+')) net += measure(line.slice(1));
    else if (line.startsWith('-')) net -= measure(line.slice(1));
  }
  return net;
}

/**
 * Meldet, wenn über alle Testdateien zusammen weniger übrig bleibt, und nennt die Datei mit dem größten Verlust.
 * @param {{ path: string, patch: string }[]} patches
 * @param {(line: string) => number} measure
 * @param {string} reason
 * @returns {Reason[]}
 */
function shrunk(patches, measure, reason) {
  const byFile = patches.map(({ path, patch }) => ({ path, net: netCount(patch, measure) }));
  if (byFile.reduce((sum, { net }) => sum + net, 0) >= 0) return [];
  const [most] = byFile.toSorted((a, b) => a.net - b.net);
  return [{ reason, path: most.path }];
}

/** @param {ChangedFile[]} files */
function weakenedChecks(files) {
  const found = [];
  const patches = [];
  for (const { path, previous, status, changes, patch } of files) {
    const deleted = isTest(path) ? status === 'removed' : status === 'renamed' && isTest(previous);
    if (patch !== null && netCount(patch, switchedOff) > 0)
      found.push({ reason: 'Prüfung im Code abgeschaltet', path });
    if (deleted)
      found.push({
        reason: 'Test gelöscht',
        path: isTest(path) ? path : /** @type {string} */ (previous),
      });
    else if (!isTest(path)) continue;
    else if (patch === null && changes > 0) found.push({ reason: 'Test nicht lesbar', path });
    else if (patch !== null) {
      if (netCount(patch, skipMarks) > 0) found.push({ reason: 'Test übersprungen', path });
      patches.push({ path, patch });
    }
  }
  return [
    ...found,
    ...shrunk(patches, testCases, 'Weniger Testfälle'),
    ...shrunk(patches, expectations, 'Weniger Erwartungen'),
  ];
}

/**
 * Alle Gründe, warum ein Mensch vor dem Merge hinsehen muss; leer heißt: der Wächter darf mergen.
 * @param {{ files: ChangedFile[], rules: Rules, changedManifests: string[] }} input
 * @returns {Reason[]}
 */
export function highRiskReasons({ files, rules, changedManifests }) {
  /** @type {[string, RegExp[]][]} */
  const compiled = Object.entries(rules).map(([reason, globs]) => [reason, globs.map(globPattern)]);
  const found = [];
  for (const file of files) {
    for (const path of [file.path, file.previous]) {
      if (path === null) continue;
      for (const [reason, patterns] of compiled) {
        if (patterns.some((pattern) => pattern.test(path))) found.push({ reason, path });
      }
    }
  }
  for (const path of changedManifests) found.push({ reason: 'Skripte oder neue Pakete', path });
  if (files.length >= MAX_LISTED_FILES)
    found.push({ reason: 'Zu viele Dateien', path: `${files.length} Dateien` });
  return [...found, ...weakenedChecks(files)];
}
