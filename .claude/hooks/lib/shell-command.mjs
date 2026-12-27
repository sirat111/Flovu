// Zerlegt eine Befehlszeile (Bash, PowerShell, cmd) in ihre einzelnen Aufrufe samt Ordner, in dem sie laufen. So
// prüfen die Wächter, was wirklich ausgeführt wird, statt nach Wörtern zu suchen: Eine Commit-Nachricht, die
// einen gesperrten Befehl nur erklärt, löst nichts aus. Kein vollständiger Shell-Parser; was er nicht auflösen
// kann (Variablen im Pfad), meldet er als unbekannten Ordner (`dir: null`).
import { homedir } from 'node:os';
import { resolve } from 'node:path';

/**
 * @typedef {{ name: string, args: string[], dir: string | null }} Call `dir` ist null, wenn der Ordner erst zur Laufzeit feststeht.
 * @typedef {{ word: string, kind?: undefined } | { kind: string, word?: undefined }} Token
 * @typedef {'bash' | 'powershell' | 'cmd'} Shell Schreibweise, in der ein Text zu lesen ist.
 * @typedef {{ text: string, shell: Shell }} Script
 */
/** @type {Map<string, Shell>} */
const SHELLS = new Map([
  ['bash', 'bash'],
  ['sh', 'bash'],
  ['zsh', 'bash'],
  ['pwsh', 'powershell'],
  ['powershell', 'powershell'],
  ['cmd', 'cmd'],
]);
// Führen ihren Text als Befehl aus, ohne einen Schalter wie `-c`.
/** @type {Map<string, Shell>} */
const EVALUATES = new Map([
  ['eval', 'bash'],
  ['iex', 'powershell'],
  ['invoke-expression', 'powershell'],
]);
// `/c`, auch hinter anderen Schaltern (`/q/c`) und als `//c`, wie Git Bash es braucht. Der Befehl darf daran kleben.
const CMD_RUNS = /^(?:\/{1,2}[a-z](?::\w+)?)*?\/{1,2}[ck]/i;
// In PowerShell gehört `\` zum Pfad: `"C:\ordner\"` ist zu Ende.
const ESCAPE = { bash: '\\', powershell: '`', cmd: '^' };
const ESCAPABLE = /[\s"'$`\\;&|]/;
const SEPARATORS = { bash: /[;&|\n`]/, powershell: /[;&|\n`]/, cmd: /[&|\n]/ };
const OPENS = new Set(['(', '{']);
const CLOSES = new Set([')', '}']);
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
 * @param {Script[]} nested
 */
function withoutHeredocs(text, nested) {
  return text
    .replace(/@(['"])\r?\n[\s\S]*?\n\1@/g, "''")
    .replace(
      /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n(?:([\s\S]*?)\n)?[ \t]*\2(?=\s|\)|$)/g,
      (_all, _quote, _end, rest, body, offset, whole) => {
        const receiver = whole.slice(whole.lastIndexOf('\n', offset) + 1, offset);
        const readers = [...SHELLS].filter(([name]) => new RegExp(`\\b${name}\\b`).test(receiver));
        for (const shell of new Set(readers.map(([, shell]) => shell)))
          nested.push({ text: body ?? '', shell });
        return rest;
      },
    );
}

/**
 * Ob PowerShell hinter `word` und einem Backtick am Zeilenende im selben Aufruf weiterliest. Direkt an einem einfachen
 * Wort gehört der Backtick zum Wort; hinter Leerraum, Text in Anführungszeichen und `$x.y` setzt er die Zeile fort.
 * @param {string | null} word
 * @param {string | null} quoted
 */
const continuesLine = (word, quoted) =>
  word === null || word === quoted || /^\$[^.[]*[.[]/.test(word);

/**
 * Zerlegt in Wörter; `;`, Klammern und die Blöcke von PowerShell stehen als eigene Zeichen dazwischen, Umleitungen
 * bleiben Wörter.
 * @param {string} text
 * @param {Script[]} nested
 * @param {Shell} shell
 */
function tokenize(text, nested, shell) {
  const escape = ESCAPE[shell];
  const powershell = shell === 'powershell';
  /** @type {Token[]} */
  const tokens = [];
  /** @type {string | null} */
  let word = null;
  // Das Wort, solange es nur aus einem Text in Anführungszeichen besteht.
  /** @type {string | null} */
  let quoted = null;
  // Wo in `tokens` die laufende Anweisung beginnt.
  let start = 0;
  // Ob dort nur die Anweisung vor einer Klammer weitergeht: `$x[(1)] = …`, `git push (…) --force`.
  let resumes = false;
  // Je offener Klammer, ob sie zu `$(…)` gehört.
  /** @type {boolean[]} */
  const substitutes = [];
  const flush = () => {
    if (word !== null) tokens.push({ word });
    word = null;
    quoted = null;
  };
  /** @param {string} kind */
  const separate = (kind) => {
    flush();
    tokens.push({ kind });
    start = tokens.length;
    resumes = kind === ')';
  };
  // `$x = …`, `[int]$x = …` und `@{ x = … }`; in `git log --format=%H` ist `=` ein Zeichen wie jedes andere.
  const isAssignment = () => {
    const first = tokens[start]?.word ?? word ?? '=';
    if (resumes) return /^[\]=.]/.test(first);
    return /^[$[]/.test(first) || tokens.length - start <= (word === null ? 1 : 0);
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];
    if (char === escape && next !== undefined && (shell !== 'bash' || ESCAPABLE.test(next))) {
      const newline = /^\r?\n/.exec(text.slice(i + 1, i + 3))?.[0];
      i += newline?.length ?? 1;
      if (newline === undefined) word = (word ?? '') + next;
      else if (powershell) {
        if (continuesLine(word, quoted)) flush();
        else if (newline === '\n') word += newline;
        else separate(';');
      }
    } else if (char === "'" && shell !== 'cmd') {
      const opens = word === null;
      let end = text.indexOf("'", i + 1);
      // In PowerShell stehen zwei Anführungszeichen für eines im Text.
      while (powershell && end !== -1 && text[end + 1] === "'") end = text.indexOf("'", end + 2);
      const inner = text.slice(i + 1, end === -1 ? undefined : end);
      word = (word ?? '') + (powershell ? inner.replaceAll("''", "'") : inner);
      if (opens) quoted = word;
      i = end === -1 ? text.length : end;
    } else if (char === '"') {
      const opens = word === null;
      word ??= '';
      for (i += 1; i < text.length; i += 1) {
        if (text[i] === '"') {
          if (!powershell || text[i + 1] !== '"') break;
          i += 1;
        } else if (shell !== 'cmd' && text[i] === escape && /["\\$`]/.test(text[i + 1] ?? ''))
          i += 1;
        else if (shell !== 'cmd' && text[i] === '$' && text[i + 1] === '(') {
          const end = closingParen(text, i + 2);
          nested.push({ text: text.slice(i + 2, end), shell });
          word += '$(…)';
          i = end;
          continue;
        }
        word += text[i];
      }
      if (opens) quoted = word;
    } else if (char === '#' && word === null && shell !== 'cmd') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end - 1;
    } else if (char === '>' || char === '<') {
      if (word !== null && /^\d$/.test(word)) word = null;
      flush();
      const double = next === char;
      if (double) i += 1;
      if (text[i + 1] === '&') i += 1;
      tokens.push({ word: double ? char + char : char });
    } else if (powershell && char === '$' && next === '{') {
      const end = text.indexOf('}', i);
      word = (word ?? '') + text.slice(i, end === -1 ? undefined : end + 1);
      i = end === -1 ? text.length : end;
    } else if (powershell && char === '=' && isAssignment()) {
      // Das Ziel ist kein Aufruf, dahinter beginnt einer.
      tokens.length = start;
      word = null;
      resumes = false;
    } else if (char === '(') {
      substitutes.push(word?.endsWith('$') ?? false);
      separate(char);
    } else if (char === ')') {
      separate(char);
      // In `$(…)/x` gehört der Rest zum selben Wort; `$` hält fest, dass sein Anfang erst zur Laufzeit feststeht.
      if (substitutes.pop() && /[^\s;&|()<>{}]/.test(next ?? ' ')) word = '$';
    } else if (powershell && (char === '{' || char === '}')) separate(char);
    else if (SEPARATORS[shell].test(char)) separate(';');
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
 * Der Text, den ein Aufruf selbst wieder als Befehl ausführt; sonst null.
 * @param {{ name: string, args: string[] }} call
 * @returns {Script | null}
 */
function innerScript({ name, args }) {
  const evaluates = EVALUATES.get(name);
  if (evaluates !== undefined) return { text: args.join(' '), shell: evaluates };
  const shell = SHELLS.get(name);
  if (shell === undefined) return null;
  const runs = shell === 'cmd' ? CMD_RUNS : /^-(?:\w*c|command)$/i;
  const at = args.findIndex((arg) => runs.test(arg));
  if (at === -1) return null;
  if (shell !== 'cmd') return { text: args.slice(at + 1).join(' '), shell };
  // cmd bekommt die Zeile samt Anführungszeichen, hier fehlen sie schon. Um den Befehl selbst entfernt es sie.
  const words = [args[at].replace(CMD_RUNS, ''), ...args.slice(at + 1)].filter(Boolean);
  const quote = words.map((word, i) =>
    /\s/.test(word) && (i > 0 || /\.(?:exe|cmd|bat)$/i.test(word)) ? `"${word}"` : word,
  );
  return { text: quote.join(' '), shell };
}

/**
 * Alle Aufrufe der Befehlszeile in Reihenfolge: `{ name, args, dir }`.
 * @param {string} text
 * @param {string | null} base
 * @param {boolean} [powershell] Schreibweise von PowerShell statt Bash
 * @returns {Call[]}
 */
export function parseCommand(text, base, powershell = false) {
  return parseScript({ text, shell: powershell ? 'powershell' : 'bash' }, base);
}

/**
 * @param {Script} script
 * @param {string | null} base
 * @returns {Call[]}
 */
function parseScript({ text, shell }, base) {
  /** @type {Script[]} */
  const nested = [];
  const tokens = tokenize(withoutHeredocs(text, nested), nested, shell);
  /** @type {Call[]} */
  const calls = [];
  /** @type {{ words: string[], starts: number[], dir: string | null }[]} */
  const outer = [];
  let dir = base;
  /** @type {string[]} */
  let words = [];
  // Wo in `words` ein Aufruf beginnen kann: vorn und hinter jeder Klammer. `git push (…) --force` geht dort weiter,
  // in `foreach (…) { … } git push` beginnt ein neuer.
  let starts = [0];
  /** @param {string[]} from */
  const addCall = (from) => {
    const call = toCall(from);
    if (call === null) return;
    const { name, args } = call;
    if (CHANGE_DIR.has(name))
      dir = resolvePath(dir, args.findLast((arg) => !arg.startsWith('-')) ?? homedir());
    calls.push(name === 'git' ? gitCall(args, dir) : { name, args, dir });
    const inner = innerScript(call);
    if (inner !== null) calls.push(...parseScript(inner, dir));
  };
  const finish = () => {
    for (const at of new Set(starts)) {
      const onlyKeywords = words.slice(0, at).every((word) => KEYWORDS.has(word));
      if (at === 0 || (!onlyKeywords && !words[at]?.startsWith('-'))) addCall(words.slice(at));
    }
    words = [];
    starts = [0];
  };
  for (const { kind, word } of tokens) {
    if (kind === undefined) words.push(word);
    else if (OPENS.has(kind)) {
      outer.push({ words, starts, dir });
      words = [];
      starts = [0];
    } else {
      finish();
      const resumed = CLOSES.has(kind) ? outer.pop() : undefined;
      if (resumed === undefined) continue;
      words = resumed.words;
      starts = [...resumed.starts, words.length];
      if (kind === ')') dir = resumed.dir;
    }
  }
  finish();
  // Offen gebliebene Klammern
  for (const open of outer.reverse()) {
    ({ words, starts } = open);
    finish();
  }
  return [...calls, ...nested.flatMap((inner) => parseScript(inner, base))];
}
