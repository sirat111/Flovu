// Zerlegt den Text einer Migration in Stücke und Anweisungen und liest eine Anweisung Stück für Stück. Eigene Datei, weil
// hier nur steht, wie SQL aufgebaut ist; was daran gefährlich ist, entscheidet statement-scan.mjs.
//
// Kommentare, Zeichenketten, Namen in Anführungszeichen und Dollar-Zeichenketten sind je ein Stück.

/**
 * @typedef {{ t: 'comment' | 'string' | 'name' | 'dollar' | 'word' | 'num' | 'op', v: string, line: number }} Token
 * @typedef {{ name: string, schema: string | null, key: string }} Ref
 */

const WORD_START = /[A-Za-z_\u0080-\uffff]/;
const WORD_PART = /[A-Za-z0-9_$\u0080-\uffff]/;
const DOLLAR_OPEN = /\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/y;

/**
 * @param {string} text
 * @param {number} [firstLine]
 */
export function tokenize(text, firstLine = 1) {
  /** @type {Token[]} */
  const tokens = [];
  let line = firstLine;
  let i = 0;
  /**
   * @param {number} from
   * @param {number} to
   */
  const countLines = (from, to) => {
    for (let k = from; k < to; k += 1) if (text[k] === '\n') line += 1;
  };
  // Liest bis zum schließenden Zeichen; ein doppeltes steht für das Zeichen selbst.
  /**
   * @param {number} start
   * @param {string} quote
   * @param {boolean} backslash
   */
  const readQuoted = (start, quote, backslash) => {
    let value = '';
    let k = start;
    while (k < text.length) {
      const ch = text[k];
      if (backslash && ch === '\\') {
        value += text.slice(k, k + 2);
        k += 2;
      } else if (ch === quote) {
        if (text[k + 1] !== quote) return { value, end: k + 1 };
        value += quote;
        k += 2;
      } else {
        value += ch;
        k += 1;
      }
    }
    return { value, end: text.length };
  };

  while (i < text.length) {
    const ch = text[i];
    const startLine = line;
    if (ch === '\n') {
      line += 1;
      i += 1;
    } else if (/\s/.test(ch)) {
      i += 1;
    } else if (ch === '-' && text[i + 1] === '-') {
      let end = text.indexOf('\n', i);
      if (end === -1) end = text.length;
      tokens.push({ t: 'comment', v: text.slice(i + 2, end), line: startLine });
      i = end;
    } else if (ch === '/' && text[i + 1] === '*') {
      // Block-Kommentare dürfen in PostgreSQL verschachtelt sein.
      let depth = 1;
      let k = i + 2;
      while (k < text.length && depth > 0) {
        if (text[k] === '/' && text[k + 1] === '*') {
          depth += 1;
          k += 2;
        } else if (text[k] === '*' && text[k + 1] === '/') {
          depth -= 1;
          k += 2;
        } else k += 1;
      }
      tokens.push({ t: 'comment', v: text.slice(i + 2, Math.max(i + 2, k - 2)), line: startLine });
      countLines(i, k);
      i = k;
    } else if (ch === "'") {
      const { value, end } = readQuoted(i + 1, "'", false);
      tokens.push({ t: 'string', v: value, line: startLine });
      countLines(i, end);
      i = end;
    } else if (ch === '"') {
      const { value, end } = readQuoted(i + 1, '"', false);
      tokens.push({ t: 'name', v: value, line: startLine });
      countLines(i, end);
      i = end;
    } else if (ch === '$' && ((DOLLAR_OPEN.lastIndex = i), DOLLAR_OPEN.test(text))) {
      const open = text.slice(i, DOLLAR_OPEN.lastIndex);
      const bodyStart = i + open.length;
      let close = text.indexOf(open, bodyStart);
      if (close === -1) close = text.length;
      tokens.push({ t: 'dollar', v: text.slice(bodyStart, close), line: startLine });
      const end = Math.min(text.length, close + open.length);
      countLines(i, end);
      i = end;
    } else if (WORD_START.test(ch)) {
      let k = i + 1;
      while (k < text.length && WORD_PART.test(text[k])) k += 1;
      const word = text.slice(i, k).toLowerCase();
      if (word === 'e' && text[k] === "'") {
        // E'…': hier schützt auch der Rückstrich ein Anführungszeichen.
        const { value, end } = readQuoted(k + 1, "'", true);
        tokens.push({ t: 'string', v: value, line: startLine });
        countLines(i, end);
        i = end;
      } else {
        tokens.push({ t: 'word', v: word, line: startLine });
        i = k;
      }
    } else if (/[0-9]/.test(ch)) {
      let k = i + 1;
      while (k < text.length && /[0-9A-Za-z_.]/.test(text[k])) k += 1;
      tokens.push({ t: 'num', v: text.slice(i, k), line: startLine });
      i = k;
    } else {
      tokens.push({ t: 'op', v: ch, line: startLine });
      i += 1;
    }
  }
  return tokens;
}

// Anweisungen bis zum Semikolon; die Kommentare davor gehören zur folgenden Anweisung.
/** @param {Token[]} tokens */
export function splitStatements(tokens) {
  /** @type {{ lead: Token[], tokens: Token[] }[]} */
  const statements = [];
  /** @type {Token[]} */
  let lead = [];
  /** @type {Token[]} */
  let body = [];
  const flush = () => {
    if (body.length > 0 || lead.length > 0) statements.push({ lead, tokens: body });
    lead = [];
    body = [];
  };
  for (const token of tokens) {
    if (token.t === 'comment') {
      if (body.length === 0) lead.push(token);
    } else if (token.t === 'op' && token.v === ';') flush();
    else body.push(token);
  }
  flush();
  return statements;
}

export class Cursor {
  /** @param {Token[]} tokens */
  constructor(tokens) {
    this.tokens = tokens;
    this.i = 0;
  }
  get done() {
    return this.i >= this.tokens.length;
  }
  /** @returns {Token | undefined} */
  peek(offset = 0) {
    return this.tokens[this.i + offset];
  }
  /**
   * @param {string} word
   * @param {number} [offset]
   */
  isWord(word, offset = 0) {
    const token = this.peek(offset);
    return token !== undefined && token.t === 'word' && token.v === word;
  }
  /**
   * @param {string} op
   * @param {number} [offset]
   */
  isOp(op, offset = 0) {
    const token = this.peek(offset);
    return token !== undefined && token.t === 'op' && token.v === op;
  }
  // Isst die Wortfolge ganz oder gar nicht.
  /** @param {...string} words */
  eat(...words) {
    if (!words.every((word, k) => this.isWord(word, k))) return false;
    this.i += words.length;
    return true;
  }
  /** @param {string} op */
  eatOp(op) {
    if (!this.isOp(op)) return false;
    this.i += 1;
    return true;
  }
  word() {
    const token = this.peek();
    if (token === undefined || token.t !== 'word') return undefined;
    this.i += 1;
    return token.v;
  }
  // Ein Name, auch mit Schema davor. `public` ist das Standard-Schema und fällt aus dem Schlüssel.
  /** @returns {Ref | undefined} */
  name() {
    const parts = [];
    for (;;) {
      const token = this.peek();
      if (token === undefined || (token.t !== 'word' && token.t !== 'name')) break;
      parts.push(token.v);
      this.i += 1;
      if (!this.isOp('.')) break;
      this.i += 1;
    }
    if (parts.length === 0) return undefined;
    const name = parts[parts.length - 1];
    const schema = parts.length > 1 ? parts[parts.length - 2] : null;
    return {
      name,
      schema,
      key: schema !== null && schema !== 'public' ? `${schema}.${name}` : name,
    };
  }
  // Die Stücke einer Klammer ab der aktuellen Stelle, ohne die äußeren Klammern.
  group() {
    if (!this.isOp('(')) return undefined;
    let depth = 0;
    const start = this.i + 1;
    while (!this.done) {
      if (this.isOp('(')) depth += 1;
      else if (this.isOp(')')) {
        depth -= 1;
        if (depth === 0) {
          this.i += 1;
          return this.tokens.slice(start, this.i - 1);
        }
      }
      this.i += 1;
    }
    return this.tokens.slice(start);
  }
  rest() {
    return this.tokens.slice(this.i);
  }
}

/**
 * @param {Token[]} tokens
 * @param {string} [separator]
 */
export function splitTopLevel(tokens, separator = ',') {
  /** @type {Token[][]} */
  const parts = [[]];
  let depth = 0;
  for (const token of tokens) {
    if (token.t === 'op' && token.v === '(') depth += 1;
    if (token.t === 'op' && token.v === ')') depth -= 1;
    if (depth === 0 && token.t === 'op' && token.v === separator) parts.push([]);
    else parts[parts.length - 1].push(token);
  }
  return parts.filter((part) => part.length > 0);
}

// Teilt an einem Wort außerhalb jeder Klammer, etwa an „or“.
/**
 * @param {Token[]} tokens
 * @param {string} word
 */
export function splitTopLevelAt(tokens, word) {
  /** @type {Token[][]} */
  const parts = [[]];
  let depth = 0;
  for (const token of tokens) {
    if (token.t === 'op' && token.v === '(') depth += 1;
    if (token.t === 'op' && token.v === ')') depth -= 1;
    if (depth === 0 && token.t === 'word' && token.v === word) parts.push([]);
    else parts[parts.length - 1].push(token);
  }
  return parts;
}

// Nimmt Klammern ab, die den ganzen Ausdruck umschließen.
/** @param {Token[]} tokens */
export function unwrap(tokens) {
  let current = tokens;
  for (;;) {
    const c = new Cursor(current);
    const inner = c.group();
    if (inner === undefined || !c.done) return current;
    current = inner;
  }
}

// Die Wörter außerhalb jeder Klammer, als ein Text: für Wortfolgen wie „not null“.
/** @param {Token[]} tokens */
export function topLevelWords(tokens) {
  const words = [];
  let depth = 0;
  for (const token of tokens) {
    if (token.t === 'op' && token.v === '(') depth += 1;
    else if (token.t === 'op' && token.v === ')') depth -= 1;
    else if (depth === 0) words.push(token.t === 'word' ? token.v : '§');
  }
  return ` ${words.join(' ')} `;
}
