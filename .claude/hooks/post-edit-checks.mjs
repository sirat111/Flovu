// PostToolUse (Write|Edit|MultiEdit): formatiert, prüft Typen und Modulgrenzen und warnt vor
// Personendaten in Logs. Läuft still durch, solange es noch keinen Code bzw. keine Werkzeuge gibt.
// Exit 2 = Rückmeldung an das Modell (die Datei ist bereits geschrieben).
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { readInput, projectDir, checkoutFile, reject, findUp } from './lib.mjs';
import { PII_NAMES } from './lib/pii-names.mjs';

// Die Bereinigung im Logger schwärzt nur Feldnamen nach `REDACTED_FIELDS` (apps/api/src/log-sanitize.ts) und
// sieht weder Freitext im Meldungstext noch Werte, die in einen String eingesetzt werden, deshalb warnt dieser
// Hook schon beim Schreiben. Seine Namensliste steht in lib/pii-names.mjs; jeden Namen dort schwärzt auch der
// Logger.
const LOG_CALL =
  /\b(console\.\w+|log(ger)?\.(trace|debug|info|warn|error|fatal)|request\.log\.\w+|req\.log\.\w+|Sentry\.(captureMessage|captureException|setContext|setExtra|setUser)|new\s+\w*Error)\s*\(/g;
const MAX_CALL_LINES = 8;

// Hier zählt jeder Name der Liste auch als Endung ab einer Teilgrenze (`delivery_street` → `street`,
// `contactPhone` → `phone`), dazu die Mehrzahl auf `s` oder `es`. Der Logger schwärzt dieselben Endungen, nur
// `ip` und `floor` allein als genauen Namen, weil er ohne Teilgrenzen vergleicht und sonst `skip` oder
// `price_floor` träfe. Der Hook prüft beide trotzdem als Endung (`client_ip`, `deliveryFloor`): er sieht die
// Teilgrenze, warnt nur, und ein Fehlalarm kostet weniger als eine Lücke. Verglichen wird klein und ohne `_` und
// `-`. Ein Name am Anfang oder in der Mitte zählt nicht, damit Zähler wie `notesPerTenant` oder `phone_count`
// ruhig bleiben.
const pii = new Set(PII_NAMES.map((name) => name.replace(/[_-]/g, '')));

function isPiiName(name) {
  return (
    pii.has(name) ||
    (name.endsWith('s') && pii.has(name.slice(0, -1))) ||
    (name.endsWith('es') && pii.has(name.slice(0, -2)))
  );
}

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
function analyzeArgs(text) {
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
      if (stack.length === 1 && /%[sdoj]/.test(literal) && /^\s*,\s*[^\s)]/.test(rest)) formatValue = true;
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

function piiFindings(lines) {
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
      if (reason) found.set(i + 1, reason);
    }
  });
  return [...found].map(([line, reason]) => ({ line, reason }));
}

const input = readInput();
const filePath = (input.tool_input || {}).file_path;
if (!filePath) process.exit(0);
const abs = resolve(projectDir(input), filePath);
const { root, file } = checkoutFile(input, filePath);
// Typen und Modulgrenzen kosten je Änderung 5 bis 35 Sekunden. In Arbeitsordnern arbeiten mehrere Sitzungen
// gleichzeitig; dort prüfen das `pnpm check` und die CI.
const inWorktree = root !== projectDir(input);
const outside = isAbsolute(file);
if (outside || !existsSync(abs) || file.startsWith('.claude/') || file.includes('node_modules/')) process.exit(0);

const isCode = /\.(ts|tsx|mts|cts|js|jsx|mjs)$/.test(file);
const isFormattable = isCode || /\.(json|css|astro|md|ya?ml)$/.test(file);
const isTest = /\.(test|spec)\.[cm]?[jt]sx?$/.test(file) || file.includes('/e2e/');
const findings = [];

const bin = (name) => {
  const p = join(root, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
  return existsSync(p) ? p : null;
};
const run = (cmd, args, cwd, timeout) =>
  spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, shell: process.platform === 'win32' });

// 1) Formatierung — Prettier, falls installiert
const prettier = bin('prettier');
if (prettier && isFormattable) run(prettier, ['--write', '--log-level', 'silent', abs], root, 20000);

if (isCode) {
  const lines = readFileSync(abs, 'utf8').split(/\r?\n/);

  // 2) Personendaten in Logs / Fehlern / Sentry, auch über mehrere Zeilen eines Aufrufs
  for (const { line, reason } of piiFindings(lines)) findings.push(`${file}:${line} — ${reason}`);

  // 3) console.* im Produktivcode
  if (!isTest && !file.startsWith('scripts/')) {
    lines.forEach((line, i) => {
      if (/^\s*console\.(log|debug|info)\s*\(/.test(line)) findings.push(`${file}:${i + 1} — console.${line.match(/console\.(\w+)/)[1]} im Produktivcode. Den strukturierten Logger verwenden.`);
    });
  }

  // 4) Geld als Gleitkommazahl
  lines.forEach((line, i) => {
    if (/\b(price|total|amount|subtotal|tax|sum)\w*\s*[:=][^=].*(\.toFixed\(|parseFloat\(|\*\s*0?\.\d+|\/\s*100\b)/i.test(line) && !/fluvo-money-ok/.test(line)) {
      findings.push(`${file}:${i + 1} — sieht nach Gleitkomma-Rechnung mit Geld aus. Beträge sind Ganzzahlen in Cent; gerechnet wird nur im Kern.`);
    }
  });

  // 5) Typprüfung im nächstgelegenen Paket
  const tsc = bin('tsc');
  if (tsc && !inWorktree && /\.(ts|tsx|mts|cts)$/.test(file)) {
    const pkgDir = findUp(dirname(abs), 'tsconfig.json', root);
    if (pkgDir) {
      const r = run(tsc, ['--noEmit', '--pretty', 'false', '-p', pkgDir], root, 90000);
      if (r.status && r.stdout) {
        const errs = r.stdout.split(/\r?\n/).filter((l) => /error TS\d+/.test(l));
        if (errs.length) findings.push(`TypeScript meldet ${errs.length} Fehler:\n      ` + errs.slice(0, 12).join('\n      '));
      }
    }
  }

  // 6) Modulgrenzen mit dependency-cruiser
  const depcruise = bin('depcruise');
  const hasConfig = ['.dependency-cruiser.cjs', '.dependency-cruiser.js', '.dependency-cruiser.mjs'].some((f) => existsSync(join(root, f)));
  if (depcruise && hasConfig && !inWorktree && file.startsWith('packages/')) {
    const r = run(depcruise, ['--output-type', 'err', file], root, 60000);
    if (r.status) findings.push('dependency-cruiser meldet einen Verstoß gegen die Paketgrenzen:\n      ' + (r.stdout || r.stderr || '').trim().split(/\r?\n/).slice(0, 12).join('\n      '));
  }
}

if (findings.length) reject(`Prüfung nach Änderung an ${file}`, findings);
