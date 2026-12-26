// Muster, die in Code auffallen: Personendaten in Logaufrufen, `console` im Produktivcode, Geld als Gleitkommazahl.
// Zwei Stellen prüfen damit: post-edit-checks.mjs nach dem Schreiben und die Kurzprüfung (tools/quick-check) vor dem
// Hochladen, gleich womit geschrieben wurde.
import { PII_NAMES } from './pii-names.mjs';

// Die Bereinigung im Logger schwärzt nur Feldnamen nach `REDACTED_FIELDS` (apps/api/src/log-sanitize.ts) und
// sieht weder Freitext im Meldungstext noch Werte, die in einen String eingesetzt werden, deshalb meldet diese
// Prüfung sie schon im Quelltext. Ihre Namensliste steht in pii-names.mjs; jeden Namen dort schwärzt auch der Logger.
const LOG_CALL =
  /\b(console\.\w+|log(ger)?\.(trace|debug|info|warn|error|fatal)|request\.log\.\w+|req\.log\.\w+|Sentry\.(captureMessage|captureException|setContext|setExtra|setUser)|new\s+\w*Error)\s*\(/g;
const MAX_CALL_LINES = 8;

// Hier zählt jeder Name der Liste auch als Endung ab einer Teilgrenze (`delivery_street` → `street`,
// `contactPhone` → `phone`), dazu die Mehrzahl auf `s` oder `es`. Der Logger schwärzt dieselben Endungen, nur
// `ip` und `floor` allein als genauen Namen, weil er ohne Teilgrenzen vergleicht und sonst `skip` oder
// `price_floor` träfe. Hier zählen beide trotzdem als Endung (`client_ip`, `deliveryFloor`): Die Teilgrenze ist zu
// sehen, und ein Fehlalarm kostet weniger als eine Lücke. Verglichen wird klein und ohne `_` und
// `-`. Ein Name am Anfang oder in der Mitte zählt nicht, damit Zähler wie `notesPerTenant` oder `phone_count`
// ruhig bleiben.
const pii = new Set(PII_NAMES.map((name) => name.replace(/[_-]/g, '')));

/** @param {string} name */
function isPiiName(name) {
  return (
    pii.has(name) ||
    (name.endsWith('s') && pii.has(name.slice(0, -1))) ||
    (name.endsWith('es') && pii.has(name.slice(0, -2)))
  );
}

/** @param {string} text */
function hasPiiName(text) {
  // `Math.floor(…)` rundet Dauern und ist kein Stockwerk.
  const words = text.replace(/\bMath\.floor\b/g, '').match(/[A-Za-z0-9_$]+/g) ?? [];
  return words.some((word) => {
    const parts = word
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
      .toLowerCase()
      .split(/[_$]+/)
      .filter(Boolean);
    return parts.some((_, start) => isPiiName(parts.slice(start).join('')));
  });
}

// Sucht ab der öffnenden Klammer die passende schließende, höchstens MAX_CALL_LINES Zeilen weiter. Klammern in
// Strings und Kommentaren zählen nicht.
/**
 * @param {string[]} lines
 * @param {number} lineIndex
 * @param {number} openIndex
 */
function callEnd(lines, lineIndex, openIndex) {
  let depth = 0;
  let quote = null;
  let blockComment = false;
  const last = Math.min(lines.length - 1, lineIndex + MAX_CALL_LINES);
  for (let l = lineIndex; l <= last; l++) {
    const line = lines[l];
    for (let c = l === lineIndex ? openIndex : 0; c < line.length; c++) {
      const ch = line[c];
      if (blockComment) {
        if (ch === '*' && line[c + 1] === '/') {
          blockComment = false;
          c++;
        }
      } else if (quote) {
        if (ch === '\\') c++;
        else if (ch === quote) quote = null;
      } else if (ch === '/' && line[c + 1] === '/') {
        break;
      } else if (ch === '/' && line[c + 1] === '*') {
        blockComment = true;
        c++;
      } else if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
      } else if (ch === '(') {
        depth++;
      } else if (ch === ')' && --depth === 0) {
        return { line: l, column: c };
      }
    }
    // Nur ein Template-Literal geht über das Zeilenende hinaus.
    if (quote !== '`') quote = null;
  }
  return { line: last, column: lines[last].length - 1 };
}

// Zerlegt die Argumente eines Aufrufs (Text ab der öffnenden Klammer). Feste Strings und Kommentare fallen aus
// `code` heraus, weil konstanter Text keine Personendaten zur Laufzeit trägt (`'change_order_note_failed'`);
// erhalten bleiben Ausdrücke in `${…}` und Strings als Objektschlüssel. Platzhalter zählen nur in den direkten
// Argumenten, also im Meldungstext, nicht in Feldwerten wie `event: \`voice.${kind}\``.
/** @param {string} text */
function analyzeArgs(text) {
  /** @type {string[]} */
  const stack = [];
  let code = '';
  let templateValue = false;
  let formatValue = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (stack[stack.length - 1] === '`') {
      if (ch === '\\') i++;
      else if (ch === '`') stack.pop();
      else if (ch === '$' && text[i + 1] === '{') {
        if (stack.length === 2) templateValue = true;
        stack.push('${');
        code += ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      const close = text[i + 1] === '/' ? text.indexOf('\n', i) : text.indexOf('*/', i + 2) + 1;
      i = close <= 0 ? text.length : close;
      code += ' ';
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== ch && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      const literal = text.slice(i + 1, j);
      const rest = text.slice(j + 1);
      code += /^\s*:/.test(rest) ? ` ${literal} ` : ' ';
      if (stack.length === 1 && /%[sdoj]/.test(literal) && /^\s*,\s*[^\s)]/.test(rest))
        formatValue = true;
      i = j;
      continue;
    }
    if (ch === '`') stack.push('`');
    else if (ch === '(' || ch === '{' || ch === '[') stack.push(ch);
    else if (ch === ')' || ch === '}' || ch === ']') stack.pop();
    code += ch === '`' ? ' ' : ch;
  }
  return { code, templateValue, formatValue };
}

const PII_HINT =
  'Nur IDs loggen (rules/security.md). Falls unbedenklich: Kommentar "fluvo-pii-ok: <Grund>" in den Aufruf.';
const ERROR_MESSAGE = /\b(e|err|error|\w+(Err|Error))\.message\b/;

/**
 * @param {string} args
 * @param {boolean} isLog
 */
function piiReason(args, isLog) {
  const { code, templateValue, formatValue } = analyzeArgs(args);
  if (hasPiiName(code)) {
    return `Log/Fehler enthält möglicherweise Personendaten oder ganze Payloads. ${PII_HINT}`;
  }
  // Fehlermeldungen hält der Logger ohnehin zurück; Meldungstext und Platzhalter zählen nur bei Logaufrufen.
  if (!isLog) return null;
  if (ERROR_MESSAGE.test(code)) {
    return `Fehlertext als Meldung kann Personendaten enthalten; das Fehlerobjekt gehört ins Logobjekt ({ err }). ${PII_HINT}`;
  }
  if (templateValue || formatValue) {
    return `Werte im Meldungstext umgehen die Bereinigung und können Personendaten enthalten; Werte als Felder ins Logobjekt. ${PII_HINT}`;
  }
  return null;
}

/**
 * @typedef {{ line: number, endLine: number, reason: string }} CodeFinding
 * @param {string[]} lines
 * @returns {CodeFinding[]}
 */
function piiFindings(lines) {
  /** @type {Map<number, { endLine: number, reason: string }>} */
  const found = new Map();
  lines.forEach((line, i) => {
    for (const match of line.matchAll(LOG_CALL)) {
      if (found.has(i + 1)) break;
      const open = match.index + match[0].length - 1;
      const end = callEnd(lines, i, open);
      if (lines.slice(i, end.line + 1).some((l) => l.includes('fluvo-pii-ok'))) continue;
      const args =
        end.line === i
          ? line.slice(open, end.column + 1)
          : [
              line.slice(open),
              ...lines.slice(i + 1, end.line),
              lines[end.line].slice(0, end.column + 1),
            ].join('\n');
      const reason = piiReason(args, !match[0].startsWith('new'));
      if (reason) found.set(i + 1, { endLine: end.line + 1, reason });
    }
  });
  return [...found].map(([line, finding]) => ({ line, ...finding }));
}

/**
 * @param {string[]} lines
 * @returns {CodeFinding[]}
 */
function consoleFindings(lines) {
  return lines.flatMap((text, i) => {
    const method = /^\s*console\.(log|debug|info)\s*\(/.exec(text)?.[1];
    if (method === undefined) return [];
    return [
      {
        line: i + 1,
        endLine: i + 1,
        reason: `console.${method} im Produktivcode. Den strukturierten Logger verwenden.`,
      },
    ];
  });
}

const FLOAT_MONEY =
  /\b(price|total|amount|subtotal|tax|sum)\w*\s*[:=][^=].*(\.toFixed\(|parseFloat\(|\*\s*0?\.\d+|\/\s*100\b)/i;

/**
 * @param {string[]} lines
 * @returns {CodeFinding[]}
 */
function moneyFindings(lines) {
  return lines.flatMap((text, i) =>
    FLOAT_MONEY.test(text) && !text.includes('fluvo-money-ok')
      ? [
          {
            line: i + 1,
            endLine: i + 1,
            reason:
              'sieht nach Gleitkomma-Rechnung mit Geld aus. Beträge sind Ganzzahlen in Cent; gerechnet wird nur im Kern.',
          },
        ]
      : [],
  );
}

/** @param {string} file */
export const isCodeFile = (file) => /\.(ts|tsx|mts|cts|js|jsx|mjs)$/.test(file);
/** @param {string} file */
const isTestFile = (file) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file) || file.includes('/e2e/');

/**
 * Auffällige Stellen in den Zeilen einer Code-Datei; `line` bis `endLine` (ab 1) umfasst den ganzen Aufruf.
 * @param {string} file
 * @param {string[]} lines
 * @returns {CodeFinding[]}
 */
export function codeFindings(file, lines) {
  const productive = !isTestFile(file) && !file.startsWith('scripts/');
  return [
    ...piiFindings(lines),
    ...(productive ? consoleFindings(lines) : []),
    ...moneyFindings(lines),
  ];
}
