// Größenbremse: Obergrenzen für Verzweigung und Länge einer Funktion und für die Länge einer Datei. Die Grenzen
// gelten für alles Neue; Dateien, die heute darüber liegen, sind in frozen-limits.mjs auf ihrem
// Wert eingefroren. eslint.config.mjs baut aus beidem seine Regeln, measure.mjs schreibt die Liste.
import { relative, sep } from 'node:path';

export const COMPLEXITY_LIMIT = 20;
export const MAX_LINES_LIMIT = 150;
// Alle Zeilen der Datei, auch Leerzeilen und Kommentare: So zeigt sie jeder Editor.
export const MAX_FILE_LINES_LIMIT = 1000;

const SOURCE_EXTENSIONS = '{ts,mts,cts,tsx}';

// Werkzeuge und Hooks ohne Typen: nur die Länge der Datei, nicht die ihrer Funktionen.
const SCRIPT_FILES = ['**/*.mjs'];
const isScript = (file) => file.endsWith('.mjs');

const SIZE_LIMIT_FILES = [
  `apps/**/*.${SOURCE_EXTENSIONS}`,
  `packages/**/*.${SOURCE_EXTENSIONS}`,
  `tools/**/*.${SOURCE_EXTENSIONS}`,
];

// Tests sind ausgenommen: ein `describe` ist eine einzige lange Funktion, und eine Tabelle von
// Fällen ist keine Verzweigung, die jemand im Kopf behalten muss.
const SIZE_LIMIT_IGNORES = [
  '**/*.test.*',
  '**/test/**',
  '**/*.test-support.*',
  'e2e/**',
  '**/__fixtures__/**',
  // Vorführung und Seed sind lineare Abläufe (Schritt für Schritt eine Geschichte bzw. ein
  // Datenbestand) und kein Laufzeitcode. Sie zu zerlegen macht sie nicht lesbarer; in der
  // eingefrorenen Liste wären sie nur Lärm.
  'apps/api/demo/**',
  'apps/api/seed/**',
];

function fileLengthRule({ maxFileLines = MAX_FILE_LINES_LIMIT } = {}) {
  return { 'max-lines': ['error', maxFileLines] };
}

function sizeLimitRules(limits = {}) {
  const { complexity = COMPLEXITY_LIMIT, maxLines = MAX_LINES_LIMIT } = limits;
  return {
    ...fileLengthRule(limits),
    complexity: ['error', complexity],
    'max-lines-per-function': [
      'error',
      { max: maxLines, skipBlankLines: true, skipComments: true },
    ],
  };
}

// Die allgemeinen Blöcke. Sie stehen in eslint.config.mjs vor den eingefrorenen Dateien.
export function sizeLimitConfig() {
  return [
    { files: SIZE_LIMIT_FILES, ignores: SIZE_LIMIT_IGNORES, rules: sizeLimitRules() },
    { files: SCRIPT_FILES, ignores: SIZE_LIMIT_IGNORES, rules: fileLengthRule() },
  ];
}

const FILE_LIMIT = { maxFileLines: MAX_FILE_LINES_LIMIT };
const GENERAL_LIMITS = { complexity: COMPLEXITY_LIMIT, maxLines: MAX_LINES_LIMIT, ...FILE_LIMIT };

// Je eingefrorener Datei ein eigener Block mit ihrem Wert; eine Regel, die der Eintrag nicht nennt,
// behält die allgemeine Grenze. Ein Eintrag ohne Wert über der allgemeinen Grenze ist überflüssig
// und wird abgelehnt — so verschwindet er aus der Liste, sobald die Datei zerlegt ist.
export function frozenOverrides(frozen) {
  return Object.entries(frozen).map(([file, limits]) => {
    const keys = Object.keys(limits);
    const known = isScript(file) ? FILE_LIMIT : GENERAL_LIMITS;
    const unknown = keys.filter((key) => !(key in known));
    if (unknown.length > 0) {
      throw new Error(`${file}: unbekannter Schlüssel ${unknown.join(', ')}`);
    }
    const stale = keys.filter(
      (key) => !Number.isInteger(limits[key]) || limits[key] <= GENERAL_LIMITS[key],
    );
    if (keys.length === 0 || stale.length > 0) {
      throw new Error(
        `${file}: Eintrag liegt nicht über der allgemeinen Grenze (${stale.join(', ') || 'leer'}) — entfernen`,
      );
    }
    return {
      files: [file],
      rules: isScript(file) ? fileLengthRule(limits) : sizeLimitRules(limits),
    };
  });
}

// ESLint nennt den gemessenen Wert nur im Meldungstext.
const MEASURED_VALUE = {
  complexity: { key: 'complexity', pattern: /has a complexity of (\d+)\./ },
  'max-lines-per-function': { key: 'maxLines', pattern: /has too many lines \((\d+)\)\./ },
  'max-lines': { key: 'maxFileLines', pattern: /has too many lines \((\d+)\)\./ },
};

export const SIZE_RULES = Object.keys(MEASURED_VALUE);

// Aus den Ergebnissen eines ESLint-Laufs mit den allgemeinen Grenzen: je Datei der höchste Wert je
// Regel, nach Pfad sortiert, Pfade relativ zur Repo-Wurzel mit `/`.
export function frozenLimitsFromResults(results, root) {
  const frozen = {};
  for (const result of results) {
    const file = relative(root, result.filePath).split(sep).join('/');
    for (const message of result.messages) {
      const measured = MEASURED_VALUE[message.ruleId];
      if (measured === undefined) continue;
      const match = measured.pattern.exec(message.message);
      if (match === null) {
        throw new Error(`${file}: Meldung von ${message.ruleId} nicht lesbar: ${message.message}`);
      }
      const limits = (frozen[file] ??= {});
      limits[measured.key] = Math.max(limits[measured.key] ?? 0, Number(match[1]));
    }
  }
  return Object.fromEntries(
    Object.entries(frozen).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

const LIST_HEADER = `// Eingefrorene Ausreißer der Größenbremse: Dateien, die bei Einführung der Grenzen
// (Verzweigung ${COMPLEXITY_LIMIT}, Länge ${MAX_LINES_LIMIT} Zeilen je Funktion, ${MAX_FILE_LINES_LIMIT} Zeilen je Datei) schon darüber lagen, mit dem
// Höchstwert der Datei.
//
// Die Werte dürfen nur sinken. Neue Einträge sind nicht vorgesehen: wer an die Grenze stößt, zerlegt
// die Funktion oder die Datei. Nach einer Zerlegung erzeugt \`node tools/lint-limits/measure.mjs\` die Liste neu.
`;

export function renderFrozenLimits(frozen) {
  const lines = Object.entries(frozen).map(([file, limits]) => {
    const values = Object.keys(GENERAL_LIMITS)
      .filter((key) => limits[key] !== undefined)
      .map((key) => `${key}: ${limits[key]}`)
      .join(', ');
    return `  '${file}': { ${values} },`;
  });
  return `${LIST_HEADER}export const FROZEN_LIMITS = {\n${lines.join('\n')}\n};\n`;
}
