// Wächter gegen Prozess-Prosa in Code und Tests. Kommentare und Testnamen tragen nur das technische
// Warum; Ticket-Nummern, Prüfrunden, Namen und Prüfer-Agenten gehören in die AP-Datei und in Git — im
// Code veralten sie und erklären nichts. Verweise auf ADR, Qn, FA/TU, K-Artefakte und Migrationen
// bleiben erlaubt, weil sie auf eine gültige Entscheidung zeigen.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const TRACE = new RegExp(
  [
    /\bAP-\d{3}\b/,
    /[Pp]r(?:ü|ue)frunde/,
    /\bRunde \d+/,
    /\bPhase \d\b/,
    /\bNachbesserung\b/,
    /[Rr]ot aus dem richtigen Grund/,
    /\b(?:Sirats?|Jarvis)\b/,
    /\b(?:security-reviewer|code-reviewer|tenant-isolation-guard|database-reviewer|compliance-guard|silent-failure-hunter|type-design-analyzer|react-reviewer|a11y-architect|tdd-guide)\b/,
    /Kreuzverh(?:ö|oe)r/,
    // Offene Fragen eines Arbeitspakets (F1, F12): sie werden entschieden und verschwinden aus der AP-Datei;
    // der Code nennt die Regel selbst. `FA-12` bleibt erlaubt (Bindestrich nach dem Buchstaben).
    /\bF\d{1,2}\b/,
  ]
    .map((re) => re.source)
    .join('|'),
);

// Migrationen sind nach dem Einchecken unveränderlich (rules/git.md); ihre Alt-Kommentare bleiben.
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', 'migrations', '__fixtures__']);
const CODE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|sql)$/;
export const SCAN_ROOTS = [
  'apps',
  'packages',
  'tools/osm-streets',
  'tools/onboard-sheet',
  'tools/voice-bench',
  'tools/e2e',
];
/** Mobilnummern stehen auch in den Browser-Tests. */
export const NUMBER_ROOTS = [...SCAN_ROOTS, 'e2e'];

/**
 * Erster Treffer je Zeile, Zeilen ab 1 gezählt.
 * @typedef {{ line: number, match: string, content: string }} Trace
 * @param {string} text
 */
export function findProcessTraces(text) {
  /** @type {Trace[]} */
  const traces = [];
  text.split(/\r?\n/).forEach((content, index) => {
    const hit = TRACE.exec(content);
    if (hit) traces.push({ line: index + 1, match: hit[0], content: content.trim() });
  });
  return traces;
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
function codeFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : codeFiles(path);
    return CODE_FILE.test(entry.name) ? [path] : [];
  });
}

/**
 * Alle Treffer von `find` unter den Ordnern `roots`; Pfade relativ zu root, immer mit "/".
 * @param {string} root
 * @param {(text: string) => Trace[]} [find]
 * @param {string[]} [roots]
 */
export function scanRepo(root, find = findProcessTraces, roots = SCAN_ROOTS) {
  return roots
    .flatMap((scanRoot) => codeFiles(join(root, scanRoot)))
    .flatMap((file) =>
      find(readFileSync(file, 'utf8')).map((trace) => ({
        file: relative(root, file).split(sep).join('/'),
        ...trace,
      })),
    );
}
