// Welche Änderungen der Merge-Wächter liegen lässt, damit Sirat sie vor dem Merge ansieht: Pfade der Stufe
// „hoch“ (high-risk-paths.json) und alles, was eine Prüfung schwächt. Ohne Netz; die Dateiliste kommt herein.
import { readFileSync } from 'node:fs';

export const RULES_PATH = '.claude/hooks/lib/high-risk-paths.json';
export const LOCAL_RULES = JSON.parse(readFileSync(new URL('./high-risk-paths.json', import.meta.url), 'utf8'));

// So viele Dateien listet GitHub je Pull Request höchstens auf; darüber fehlt der Rest ohne Hinweis.
const MAX_LISTED_FILES = 3000;

const GLOB_PARTS = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*' };
const toPattern = (glob) =>
  new RegExp(
    `^${glob.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*\*\/|\*\*|\*/g, (part) => GLOB_PARTS[part])}$`,
  );

/** Vereint zwei Listen; geschützt ist, was eine von beiden schützt. */
export function combineRules(first, second) {
  const reasons = new Set([...Object.keys(first), ...Object.keys(second)]);
  return Object.fromEntries(
    [...reasons].map((reason) => [reason, [...new Set([...(first[reason] ?? []), ...(second[reason] ?? [])])]]),
  );
}

const isTest = (path) => path !== null && /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path);
const SKIP_MARK = /\b(?:it|test|describe|suite)(?:\.\w+)*\.(?:skip|skipIf|runIf|todo|only|fixme|fails)\b/g;
const TEST_CASE = /\b(?:it|test)(?:\.\w+)*\s*\(/g;
const COMMENT = /^\s*(?:\/\/|\/?\*)/;
// Eine Zeile einer Testtabelle (`it.each`): ein Wert, eine Liste oder ein Objekt mit Komma am Ende.
const TABLE_ROW = /^\s*(?:\[.*\]|\{.*\}|'.*'|".*"|`.*`|-?\d[\d_.]*),\s*(?:\/\/.*)?$/;
const INLINE_TABLE = /\.each\(\s*\[(.*)\]\s*\)/;

/** Wie viele Testfälle eine Zeile ungefähr beiträgt; reicht, um Zuwachs und Verlust zu vergleichen. */
function testCases(line) {
  if (COMMENT.test(line)) return 0;
  if (TABLE_ROW.test(line)) return 1;
  const separators = INLINE_TABLE.exec(line)?.[1].match(/,(?=\s*\S)/g)?.length ?? 0;
  return (line.match(TEST_CASE)?.length ?? 0) + separators;
}

const skipMarks = (line) => line.match(SKIP_MARK)?.length ?? 0;

/** Summe über die neuen Zeilen, abzüglich der entfernten. */
function netCount(patch, count) {
  let net = 0;
  for (const line of patch.split('\n')) {
    if (line.startsWith('+')) net += count(line.slice(1));
    else if (line.startsWith('-')) net -= count(line.slice(1));
  }
  return net;
}

function weakenedTests(files) {
  const found = [];
  const casesByFile = [];
  for (const { path, previous, status, changes, patch } of files) {
    const deleted = isTest(path) ? status === 'removed' : status === 'renamed' && isTest(previous);
    if (deleted) found.push({ reason: 'Test gelöscht', path: isTest(path) ? path : previous });
    else if (!isTest(path)) continue;
    else if (patch === null && changes > 0) found.push({ reason: 'Test nicht lesbar', path });
    else if (patch !== null) {
      if (netCount(patch, skipMarks) > 0) found.push({ reason: 'Test übersprungen', path });
      casesByFile.push({ path, net: netCount(patch, testCases) });
    }
  }
  const total = casesByFile.reduce((sum, { net }) => sum + net, 0);
  if (total < 0) {
    const [most] = casesByFile.toSorted((a, b) => a.net - b.net);
    found.push({ reason: 'Weniger Testfälle', path: most.path });
  }
  return found;
}

/** Alle Gründe, warum ein Mensch vor dem Merge hinsehen muss; leer heißt: der Wächter darf mergen. */
export function highRiskReasons({ files, rules, changedScripts }) {
  const compiled = Object.entries(rules).map(([reason, globs]) => [reason, globs.map(toPattern)]);
  const found = [];
  for (const file of files) {
    for (const path of [file.path, file.previous]) {
      if (path === null) continue;
      for (const [reason, patterns] of compiled) {
        if (patterns.some((pattern) => pattern.test(path))) found.push({ reason, path });
      }
    }
  }
  for (const path of changedScripts) found.push({ reason: 'Prüfregeln', path });
  if (files.length >= MAX_LISTED_FILES) found.push({ reason: 'Zu viele Dateien', path: `${files.length} Dateien` });
  return [...found, ...weakenedTests(files)];
}
