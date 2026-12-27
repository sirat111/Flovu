// Zerlegt eine Befehlszeile (Bash oder PowerShell) in ihre einzelnen Aufrufe samt Ordner, in dem sie laufen. So
// prüfen die Wächter, was wirklich ausgeführt wird, statt nach Wörtern zu suchen: Eine Commit-Nachricht, die
// einen gesperrten Befehl nur erklärt, löst nichts aus. Kein vollständiger Shell-Parser; was er nicht auflösen
// kann (Variablen im Pfad), meldet er als unbekannten Ordner (`dir: null`).
import { homedir } from 'node:os';
import { resolve } from 'node:path';

/**
 * @typedef {{ name: string, args: string[], dir: string | null }} Call `dir` ist null, wenn der Ordner erst zur Laufzeit feststeht.
 * @typedef {{ word: string, kind?: undefined } | { kind: string, word?: undefined }} Token
 */
const SHELLS = new Set(['bash', 'sh', 'zsh', 'pwsh', 'powershell']);
// Führen ihren Text als Befehl aus, ohne einen Schalter wie `-c`.
const EVALUATES = new Set(['eval', 'iex', 'invoke-expression']);
// Lesen ihren Text wie PowerShell, die übrigen wie Bash.
const READS_POWERSHELL = new Set(['pwsh', 'powershell', 'iex', 'invoke-expression']);
const ESCAPABLE = /[\s"'$`\\;&|]/;
const CHANGE_DIR = new Set(['cd', 'chdir', 'pushd', 'set-location', 'sl']);
const KEYWORDS = new Set([
  'if',
  'then',
  'else',
  'elif',
  'do',
  'while',
  'until',
  '!',
  '{',
  'time',
  'try',
  'finally',
]);
const WRAPPERS = new Set(['env', 'sudo', 'nohup', 'timeout', 'nice', 'xargs', 'command', 'exec']);
const ASSIGNMENT = /^\w+=/;

/**
 * Pfad auflösen; `null`, wenn er erst zur Laufzeit feststeht.
 * @param {string | null} base
 * @param {string | undefined} path
 */
export function resolvePath(base, path) {
  if (path === undefined || /[$%`*]/.test(path)) return null;
  const local = path.replace(/^~(?=[\\/]|$)/, () => homedir());
  // PowerShell trennt Ordner auch unter Linux mit `\`; Node kennt dort nur `/`.
  const native =
    process.platform === 'win32'
      ? local.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:/')
      : local.replaceAll('\\', '/');
  if (base === null) return /^(?:[a-zA-Z]:)?[\\/]/.test(native) ? resolve(native) : null;
  return resolve(base, native);
}

/**
 * Das Ende von `$(…)`, wenn `start` hinter der Klammer steht.
 * @param {string} text
 * @param {number} start
 */
function closingParen(text, start) {
  let depth = 1;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') depth -= 1;
    if (depth === 0) return i;
  }
  return text.length;
}

// Heredoc-Texte sind Daten, außer eine Shell führt sie aus. PowerShell kennt dafür @'…'@.
/**
 * @param {string} text
 * @param {string[]} nested
 */
function withoutHeredocs(text, nested) {
  return text
    .replace(/@(['"])\r?\n[\s\S]*?\n\1@/g, "''")
    .replace(
      /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n(?:([\s\S]*?)\n)?[ \t]*\2(?=\s|\)|$)/g,
      (_all, _quote, _end, rest, body, offset, whole) => {
        const receiver = whole.slice(whole.lastIndexOf('\n', offset) + 1, offset);
        if ([...SHELLS].some((shell) => new RegExp(`\\b${shell}\\b`).test(receiver)))
          nested.push(body ?? '');
        return rest;
      },
    );
}

/**
 * Zerlegt in Wörter; `'('`, `')'` und `';'` trennen als eigene Zeichen, Umleitungen bleiben Wörter.
 * @param {string} text
 * @param {string[]} nested
 * @param {boolean} powershell
 */
function tokenize(text, nested, powershell) {
  // In PowerShell hebt der Backtick die Bedeutung auf, `\` gehört dort zum Pfad: `"C:\ordner\"` ist zu Ende.
  const escape = powershell ? '`' : '\\';
  /** @type {Token[]} */
  const tokens = [];
  /** @type {string | null} */
  let word = null;
  const flush = () => {
    if (word !== null) tokens.push({ word });
    word = null;
  };
  /** @param {string} kind */
  const separate = (kind) => {
    flush();
    tokens.push({ kind });
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];
    if (char === escape && next !== undefined && (powershell || ESCAPABLE.test(next))) {
      if (next === '\r' && text[i + 2] === '\n') i += 1;
      else if (next !== '\n') word = (word ?? '') + next;
      i += 1;
    } else if (char === "'") {
      const end = text.indexOf("'", i + 1);
      word = (word ?? '') + text.slice(i + 1, end === -1 ? undefined : end);
      i = end === -1 ? text.length : end;
    } else if (char === '"') {
      word ??= '';
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) {
        if (text[i] === escape && /["\\$`]/.test(text[i + 1] ?? '')) i += 1;
        else if (text[i] === '$' && text[i + 1] === '(') {
          const end = closingParen(text, i + 2);
          nested.push(text.slice(i + 2, end));
          word += '$(…)';
          i = end;
          continue;
        }
        word += text[i];
      }
    } else if (char === '#' && word === null) {
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end - 1;
    } else if (char === '>' || char === '<') {
      if (word !== null && /^\d$/.test(word)) word = null;
      flush();
      const double = next === char;
      if (double) i += 1;
      if (text[i + 1] === '&') i += 1;
      tokens.push({ word: double ? char + char : char });
    } else if (char === '(' || char === ')') separate(char);
    else if (/[;&|\n`]/.test(char)) separate(';');
    else if (/\s/.test(char)) flush();
    else word = (word ?? '') + char;
  }
  flush();
  return tokens;
}

/**
 * Name und Argumente eines Aufrufs, ohne vorangestellte Schlüsselwörter, Umgebungswerte und Hüllen.
 * @param {string[]} words
 * @returns {{ name: string, args: string[] } | null}
 */
function toCall(words) {
  let start = 0;
  while (start < words.length && (KEYWORDS.has(words[start]) || ASSIGNMENT.test(words[start])))
    start += 1;
  if (start >= words.length) return null;
  const name = /** @type {string} */ (words[start].split(/[\\/]/).at(-1))
    .replace(/\.exe$/i, '')
    .toLowerCase();
  const args = words.slice(start + 1);
  if (!WRAPPERS.has(name)) return { name, args };
  const inner = args.findIndex((arg) => !/^-|^[\d.]+[smh]?$/.test(arg) && !ASSIGNMENT.test(arg));
  return inner === -1 ? { name, args } : toCall(args.slice(inner));
}

const VALUE_OPTIONS = new Set(['-c', '--git-dir', '--work-tree', '--namespace', '--exec-path']);

/**
 * Liest `git -C <Ordner>` und lässt nur Unterbefehl und dessen Argumente übrig.
 * @param {string[]} args
 * @param {string | null} base
 * @returns {Call}
 */
function gitCall(args, base) {
  let dir = base;
  let i = 0;
  for (; i < args.length && args[i].startsWith('-'); i += 1) {
    if (args[i] === '-C') dir = resolvePath(dir, args[++i]);
    else if (VALUE_OPTIONS.has(args[i])) i += 1;
  }
  return { name: 'git', args: args.slice(i), dir };
}

/**
 * Alle Aufrufe der Befehlszeile in Reihenfolge: `{ name, args, dir }`.
 * @param {string} text
 * @param {string | null} base
 * @param {boolean} [powershell] Schreibweise von PowerShell statt Bash
 * @returns {Call[]}
 */
export function parseCommand(text, base, powershell = false) {
  /** @type {string[]} */
  const nested = [];
  const tokens = tokenize(withoutHeredocs(text, nested), nested, powershell);
  /** @type {Call[]} */
  const calls = [];
  /** @type {(string | null)[]} */
  const outer = [];
  let dir = base;
  /** @type {string[]} */
  let words = [];
  const finish = () => {
    const call = toCall(words);
    words = [];
    if (call === null) return;
    const { name, args } = call;
    if (CHANGE_DIR.has(name))
      dir = resolvePath(dir, args.findLast((arg) => !arg.startsWith('-')) ?? homedir());
    calls.push(name === 'git' ? gitCall(args, dir) : { name, args, dir });
    const script = SHELLS.has(name)
      ? args.findIndex((arg) => /^-(?:\w*c|command)$/i.test(arg))
      : -1;
    const inner = EVALUATES.has(name) ? args : script === -1 ? null : args.slice(script + 1);
    if (inner !== null)
      calls.push(...parseCommand(inner.join(' '), dir, READS_POWERSHELL.has(name)));
  };
  for (const token of tokens) {
    if (token.kind === undefined) {
      words.push(token.word);
      continue;
    }
    finish();
    if (token.kind === '(') outer.push(dir);
    else if (token.kind === ')') dir = outer.pop() ?? dir;
  }
  finish();
  return [...calls, ...nested.flatMap((inner) => parseCommand(inner, base, powershell))];
}
