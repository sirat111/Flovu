// Umbauten der Datenbank nur hinzufügend (ADR 0064 §2, ADR 0059 §10): Eine Auslieferung tauscht erst die
// Datenbank, dann das Programm; ein Rückroll tauscht nur das Programm. Die vorige Fassung muss deshalb mit
// der umgebauten Datenbank weiterlaufen. Diese Prüfung liest die Migrationen als Text, ohne Datenbank, und
// meldet jede Anweisung, die das brechen kann. Sie kennt eine Positivliste harmloser Formen; was sie nicht
// einordnen kann, meldet sie, statt es durchzulassen.

export const MIGRATIONS_DIR = 'packages/db/migrations';
export const MARKER = 'rueckroll-ausnahme';
export const MIN_REASON_LENGTH = 20;
// Die Liste alter Ausnahmen gilt nur bis zu dieser Migration. Jede spätere begründet ihre Ausnahme in der
// Migration selbst, direkt über der Anweisung: Dort fällt sie im Review auf.
export const LAST_LEGACY_MIGRATION = 73;

/**
 * @typedef {{ t: 'comment' | 'string' | 'name' | 'dollar' | 'word' | 'num' | 'op', v: string, line: number }} Token
 * @typedef {{ name: string, schema: string | null, key: string }} Ref
 * @typedef {{ kind: string | undefined, expr: Token[], unique?: boolean }} Constraint
 * @typedef {Map<string, Constraint>} Constraints
 * @typedef {{ line: number, rule: string, reason: string }} Marker
 * @typedef {{ line: number, rule: string, target: string, marker?: Marker, unused?: undefined }} Finding
 * @typedef {{ file: string, rule: string, target: string, reason: string }} LegacyException
 * @typedef {{
 *   kind: 'unused-marker' | 'risk' | 'weak-reason' | 'late-exception' | 'stale-exception', file: string,
 *   rule: string, line?: number, target?: string
 * }} Violation
 * @param {string} first
 * @param {string} second
 */
const TWO_STEPS = (first, second) => `Erste Auslieferung: ${first} Zweite Auslieferung: ${second}`;

/** @type {Record<string, { title: string, why: string, safe: string }>} */
export const RULES = {
  'drop-object': {
    title: 'Objekt entfernt',
    why: 'Sie liest oder schreibt das Objekt noch und scheitert an jeder Abfrage darauf; ein entfernter eindeutiger Index bricht außerdem jedes ON CONFLICT, das sich auf ihn stützt.',
    safe: TWO_STEPS(
      'nur das Programm ändern, sodass es das Objekt nicht mehr benutzt.',
      'das Objekt entfernen, sobald keine Fassung mehr zurückgerollt wird, die es braucht.',
    ),
  },
  'drop-column': {
    title: 'Spalte entfernt',
    why: 'Sie nennt die Spalte noch in SELECT, INSERT und UPDATE und scheitert an jeder dieser Abfragen.',
    safe: TWO_STEPS(
      'nur das Programm ändern, sodass es die Spalte nicht mehr liest und schreibt.',
      'die Spalte entfernen.',
    ),
  },
  rename: {
    title: 'umbenannt oder verschoben',
    why: 'Sie kennt nur den alten Namen und findet das Objekt nicht mehr.',
    safe: TWO_STEPS(
      'das Neue unter dem neuen Namen zusätzlich anlegen, beides befüllen, das Programm auf den neuen Namen umstellen.',
      'das Alte entfernen.',
    ),
  },
  'column-type': {
    title: 'Spaltentyp geändert',
    why: 'Sie schreibt und liest Werte im alten Typ; Vergleiche, Einfügen und das Lesen im Programm können scheitern.',
    safe: TWO_STEPS(
      'eine neue Spalte im neuen Typ anlegen, beide befüllen, das Programm auf die neue umstellen.',
      'die alte Spalte entfernen.',
    ),
  },
  'required-column': {
    title: 'neue Pflichtspalte ohne Vorgabewert',
    why: 'Sie kennt die Spalte nicht, lässt sie beim Einfügen weg und scheitert an NOT NULL.',
    safe: TWO_STEPS(
      'die Spalte mit Vorgabewert oder ohne NOT NULL anlegen; das Programm füllt sie.',
      'NOT NULL setzen oder den Vorgabewert entfernen.',
    ),
  },
  'set-not-null': {
    title: 'bestehende Spalte wird Pflicht',
    why: 'Sie darf die Spalte bisher leer lassen und scheitert danach beim Schreiben.',
    safe: TWO_STEPS(
      'das Programm füllt die Spalte immer, Altbestand nachtragen.',
      'NOT NULL setzen.',
    ),
  },
  'drop-default': {
    title: 'Vorgabewert entfernt',
    why: 'Sie verlässt sich beim Einfügen auf den Vorgabewert und schreibt danach einen leeren Wert oder scheitert an NOT NULL.',
    safe: TWO_STEPS('das Programm setzt den Wert immer selbst.', 'den Vorgabewert entfernen.'),
  },
  'new-constraint': {
    title: 'neue oder ersetzte Prüfregel auf bestehender Tabelle',
    why: 'Sie schreibt weiter Zeilen nach den alten Regeln; eine neue CHECK-, UNIQUE-, Schlüssel- oder Fremdschlüssel-Regel weist sie ab. Ob eine ersetzte Regel wirklich weiter gefasst ist, lässt sich am Text nicht sicher erkennen.',
    safe: TWO_STEPS(
      'das Programm schreibt nur noch Zeilen, die die Regel erfüllen, Altbestand bereinigen.',
      'die Regel anlegen.',
    ),
  },
  'drop-constraint': {
    title: 'Regel entfernt',
    why: 'Ein entfernter UNIQUE- oder Primärschlüssel bricht jedes ON CONFLICT und jeden Fremdschlüssel darauf; fehlt eine Regel, auf die sie sich verlässt, schreibt sie unbemerkt falsche Daten.',
    safe: TWO_STEPS('das Programm verlässt sich nicht mehr auf die Regel.', 'die Regel entfernen.'),
  },
  revoke: {
    title: 'Recht entzogen',
    why: 'Sie benutzt das Recht noch und scheitert mit „permission denied“.',
    safe: TWO_STEPS('das Programm braucht das Recht nicht mehr.', 'das Recht entziehen.'),
  },
  'rls-stricter': {
    title: 'Zeilen-Regel (RLS) entfernt, geändert oder verschärft',
    why: 'Sie sieht oder schreibt Zeilen nach der alten Regel und bekommt danach weniger Zeilen oder einen Fehler. Ob eine geänderte Regel strenger ist, lässt sich am Text nicht sicher erkennen.',
    safe: TWO_STEPS(
      'die neue Regel zusätzlich anlegen und das Programm darauf umstellen.',
      'die alte Regel entfernen oder verschärfen.',
    ),
  },
  replace: {
    title: 'Funktion oder Sicht ersetzt',
    why: 'Sie läuft danach mit dem neuen Verhalten der Funktion oder Sicht, das sie nicht kennt.',
    safe: TWO_STEPS(
      'das Neue unter eigenem Namen anlegen und das Programm darauf umstellen.',
      'das Alte entfernen.',
    ),
  },
  'new-trigger': {
    title: 'neuer Auslöser auf bestehender Tabelle',
    why: 'Ein Auslöser kann Schreibzugriffe abweisen oder verändern, die sie bisher ungehindert machen durfte.',
    safe: TWO_STEPS(
      'das Programm schreibt nur noch, was der Auslöser zulässt.',
      'den Auslöser anlegen.',
    ),
  },
  'dynamic-sql': {
    title: 'zusammengesetztes SQL (EXECUTE) nicht lesbar',
    why: 'Die Prüfung kann nicht erkennen, was hier umgebaut wird.',
    safe: TWO_STEPS(
      'die Anweisung fest ausschreiben, damit sie prüfbar ist, und nur hinzufügen.',
      'entfernen, was keine Fassung mehr braucht.',
    ),
  },
  unknown: {
    title: 'Anweisung nicht einzuordnen',
    why: 'Die Prüfung kennt diese Form nicht und lässt sie deshalb nicht ungesehen durch.',
    safe: TWO_STEPS(
      'nur hinzufügen und beides bedienen.',
      'entfernen, was keine Fassung mehr braucht. Ist die Form immer harmlos, gehört sie in die Positivliste der Prüfung.',
    ),
  },
};

// ---------------------------------------------------------------------------------------------------------
// Zerlegen: Kommentare, Zeichenketten, Namen in Anführungszeichen und Dollar-Zeichenketten sind je ein Stück.
// ---------------------------------------------------------------------------------------------------------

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
function splitStatements(tokens) {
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

// ---------------------------------------------------------------------------------------------------------
// Lesen einer Anweisung
// ---------------------------------------------------------------------------------------------------------

class Cursor {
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
function splitTopLevel(tokens, separator = ',') {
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
function splitTopLevelAt(tokens, word) {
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
function unwrap(tokens) {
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
function topLevelWords(tokens) {
  const words = [];
  let depth = 0;
  for (const token of tokens) {
    if (token.t === 'op' && token.v === '(') depth += 1;
    else if (token.t === 'op' && token.v === ')') depth -= 1;
    else if (depth === 0) words.push(token.t === 'word' ? token.v : '§');
  }
  return ` ${words.join(' ')} `;
}

const HARMLESS_STATEMENTS = new Set([
  'grant',
  'comment',
  'insert',
  'update',
  'delete',
  'select',
  'with',
  'values',
  'merge',
  'copy',
  'truncate',
  'set',
  'reset',
  'lock',
  'analyze',
  'vacuum',
  'reindex',
  'refresh',
  'notify',
  'begin',
  'start',
  'commit',
  'savepoint',
  'release',
]);
const SERIAL_TYPES = new Set([
  'serial',
  'serial4',
  'bigserial',
  'serial8',
  'smallserial',
  'serial2',
]);
// Arten, deren Namen sich in PostgreSQL einen Namensraum teilen.
/** @type {Record<string, string>} */
const NAMESPACE = {
  table: 'relation',
  view: 'relation',
  index: 'relation',
  sequence: 'relation',
  type: 'type',
  domain: 'type',
  function: 'routine',
  procedure: 'routine',
  routine: 'routine',
  aggregate: 'routine',
  schema: 'schema',
};

// Wörter, die in einem CHECK nichts daran ändern, dass ein leerer Wert ein unbestimmtes Ergebnis gibt:
// Verknüpfungen, Vergleiche, Typnamen für Umwandlungen und Funktionen, die bei leerer Eingabe leer liefern.
const NULL_KEEPING_WORDS = new Set([
  'and',
  'or',
  'not',
  'in',
  'between',
  'like',
  'ilike',
  'similar',
  'to',
]);
const NULL_KEEPING_TYPES = new Set(['text', 'integer', 'int', 'bigint', 'smallint', 'numeric']);
const NULL_KEEPING_FUNCTIONS = new Set([
  'length',
  'char_length',
  'octet_length',
  'lower',
  'upper',
  'btrim',
  'abs',
  'cardinality',
  'array_ndims',
  'jsonb_typeof',
]);

class Scan {
  // `constraints`: benannte Regeln aus früheren Migrationen, `tabelle.name` → `{ kind, expr }`.
  /** @param {Constraints} [constraints] */
  constructor(constraints = new Map()) {
    this.constraints = constraints;
    /** @type {Constraints} */
    this.dropped = new Map();
    /** @type {Finding[]} */
    this.findings = [];
    /** @type {Map<string, { temp: boolean }>} */
    this.newTables = new Map();
    /** @type {Map<string, string>} */
    this.newObjects = new Map();
    /** @type {Map<string, boolean>} */
    this.newColumns = new Map();
    /** @type {Map<string, string>} */
    this.newDefaults = new Map();
    /** @type {Set<string>} */
    this.liftedRls = new Set();
    this.line = 1;
  }

  /**
   * @param {string} rule
   * @param {string} target
   */
  report(rule, target) {
    this.findings.push({ line: this.line, rule, target });
  }

  /** @param {Ref} ref */
  isNewTable(ref) {
    const entry = this.newTables.get(ref.key);
    if (entry === undefined) return false;
    // Eine temporäre Tabelle verdeckt die echte nur für Namen ohne Schema.
    return !(entry.temp && ref.schema !== null && ref.schema !== 'pg_temp');
  }

  /**
   * @param {Token[]} tokens
   * @param {boolean} embedded
   * @returns {void}
   */
  statement(tokens, embedded) {
    if (tokens.length === 0) return;
    const c = new Cursor(tokens);
    const first = tokens[0];
    if (!embedded) this.line = first.line;
    if (first.t !== 'word') {
      if (!embedded) this.report('unknown', '(kein Schlüsselwort)');
      return;
    }
    c.i = 1;
    switch (first.v) {
      case 'create':
        return this.create(c);
      case 'alter':
        return this.alter(c);
      case 'drop':
        return this.drop(c);
      case 'revoke':
        return this.revoke(c);
      case 'do':
        return this.doBlock(c);
      case 'execute':
        return embedded ? this.execute(c) : this.report('unknown', 'execute');
      default:
        if (!embedded && !HARMLESS_STATEMENTS.has(first.v)) this.report('unknown', first.v);
    }
  }

  /** @param {Cursor} c */
  create(c) {
    const replace = c.eat('or', 'replace');
    let unique = false;
    let temp = false;
    for (;;) {
      if (c.eat('unique')) unique = true;
      else if (c.eat('temp') || c.eat('temporary')) temp = true;
      else if (!(
        c.eat('global') ||
        c.eat('local') ||
        c.eat('unlogged') ||
        c.eat('recursive') ||
        c.eat('materialized') ||
        c.eat('constraint')
      ))
        break;
    }
    const kind = c.word();
    if (kind === 'table') {
      const guarded = c.eat('if', 'not', 'exists');
      const ref = c.name();
      if (ref === undefined) return;
      // Nur ein CREATE TABLE ohne „IF NOT EXISTS“ beweist, dass es die Tabelle vorher nicht gab.
      if (!guarded) this.newTables.set(ref.key, { temp });
      for (const element of splitTopLevel(c.group() ?? [])) {
        const e = new Cursor(element);
        if (e.eat('constraint')) this.remember(ref, e.name()?.name, e);
      }
      return;
    }
    if (kind === 'index') return this.createIndex(c, unique);
    if (kind === 'policy') {
      const policy = c.name();
      c.eat('on');
      const table = c.name();
      if (policy === undefined || table === undefined)
        return this.report('unknown', 'create policy');
      if (!this.isNewTable(table) && topLevelWords(c.rest()).includes(' as restrictive '))
        this.report('rls-stricter', `${table.key}.${policy.name}`);
      return;
    }
    if (kind === 'function' || kind === 'procedure' || kind === 'view') {
      const ref = c.name();
      if (ref === undefined) return this.report('unknown', `create ${kind}`);
      const id = `${NAMESPACE[kind]}:${ref.key}`;
      if (!replace) this.newObjects.set(id, signature(c.group()));
      else if (!this.newObjects.has(id)) this.report('replace', ref.key);
      // Ein Umbau im Rumpf läuft, sobald jemand die Funktion aufruft, auch diese Migration selbst.
      for (const token of c.rest()) {
        if (token.t === 'dollar' || token.t === 'string')
          this.embedded(tokenize(token.v, token.line));
      }
      return;
    }
    if (kind === 'trigger') {
      const trigger = c.name();
      while (!c.done && !c.isWord('on')) c.i += 1;
      c.eat('on');
      const table = c.name();
      if (trigger === undefined || table === undefined)
        return this.report('unknown', 'create trigger');
      if (!this.isNewTable(table)) this.report('new-trigger', `${table.key}.${trigger.name}`);
      return;
    }
    if (kind === 'type' || kind === 'domain' || kind === 'sequence' || kind === 'schema') {
      const guarded = c.eat('if', 'not', 'exists');
      const ref = c.name();
      if (ref !== undefined && !guarded) this.newObjects.set(`${NAMESPACE[kind]}:${ref.key}`, '');
      return;
    }
    if (kind === 'extension' || kind === 'role' || kind === 'collation') return;
    this.report('unknown', `create ${kind ?? '?'}`);
  }

  /**
   * @param {Cursor} c
   * @param {boolean} unique
   */
  createIndex(c, unique) {
    c.eat('concurrently');
    const guarded = c.eat('if', 'not', 'exists');
    const index = c.isWord('on') ? undefined : c.name();
    c.eat('on');
    c.eat('only');
    const table = c.name();
    if (table === undefined) return this.report('unknown', 'create index');
    if (index !== undefined && !guarded) this.newObjects.set(`relation:${index.key}`, '');
    if (index !== undefined)
      this.constraints.set(`index:${index.key}`, { kind: 'index', unique, expr: [] });
    if (!unique || this.isNewTable(table)) return;
    if (c.eat('using')) c.word();
    const columns = simpleColumns(c.group() ?? []);
    const tail = topLevelWords(c.rest());
    if (tail.includes(' nulls not distinct ') || !this.hasOptionalNewColumn(table, columns))
      this.report('new-constraint', `${table.key}.${index?.name ?? '(unique index)'}`);
  }

  // Eine UNIQUE- oder Fremdschlüssel-Regel greift nicht, solange eine ihrer Spalten leer ist. Ist eine davon
  // in dieser Migration neu, ohne Vorgabewert und nicht Pflicht, lässt die vorige Fassung sie leer.
  /**
   * @param {Ref} table
   * @param {string[]} columns
   */
  hasOptionalNewColumn(table, columns) {
    return columns.some((column) => this.newColumns.get(`${table.key}.${column}`) === true);
  }

  // Merkt sich eine benannte Regel für spätere Migrationen und liefert sie.
  /**
   * @param {Ref} table
   * @param {string | undefined} label
   * @param {Cursor} a
   */
  remember(table, label, a) {
    const kind = a.word();
    const definition = { kind, expr: kind === 'check' ? (a.group() ?? []) : [] };
    if (label !== undefined) this.constraints.set(`${table.key}.${label}`, definition);
    return definition;
  }

  // Wahr, wenn der CHECK eine Spalte dieser Migration auf eine Liste festlegt, die ihren festen Vorgabewert
  // enthält: Die vorige Fassung schreibt die Spalte nicht und bekommt genau diesen Wert.
  /**
   * @param {Ref} table
   * @param {Token[]} expr
   */
  allowsNewDefault(table, expr) {
    const list = valueList(expr);
    if (list === undefined) return false;
    const fixed = this.newDefaults.get(`${table.key}.${list.column}`);
    return fixed !== undefined && list.values.has(fixed);
  }

  // Wahr, wenn der CHECK nur Spalten liest, die diese Migration neu, ohne Vorgabewert und nicht als Pflicht
  // anlegt, und nichts enthält, das aus einem leeren Wert ein „falsch“ machen kann. Die vorige Fassung lässt
  // diese Spalten leer; das Ergebnis ist dann unbestimmt, und ein CHECK weist nur „falsch“ ab.
  /**
   * @param {Ref} table
   * @param {Token[]} expr
   */
  readsOnlyOptionalNewColumns(table, expr) {
    // `neue_spalte is null or …`: Ist die Spalte leer, ist das Ganze wahr, gleich was danach steht.
    const guarded = splitTopLevelAt(unwrap(expr), 'or').some((part) => {
      const [column, is, empty, ...more] = unwrap(part);
      return (
        more.length === 0 &&
        (column?.t === 'word' || column?.t === 'name') &&
        is?.t === 'word' &&
        is.v === 'is' &&
        empty?.t === 'word' &&
        empty.v === 'null' &&
        this.newColumns.get(`${table.key}.${column.v}`) === true
      );
    });
    if (guarded) return true;
    let columns = 0;
    for (const [index, token] of expr.entries()) {
      if (token.t !== 'word' && token.t !== 'name') continue;
      const next = expr[index + 1];
      const called = next !== undefined && next.t === 'op' && next.v === '(';
      if (token.t === 'word' && called && NULL_KEEPING_FUNCTIONS.has(token.v)) continue;
      if (token.t === 'word' && !called && token.v !== 'in' && NULL_KEEPING_TYPES.has(token.v)) {
        const before = expr[index - 1];
        if (before !== undefined && before.t === 'op' && before.v === ':') continue;
      }
      if (token.t === 'word' && NULL_KEEPING_WORDS.has(token.v) && (!called || token.v === 'in'))
        continue;
      if (called || this.newColumns.get(`${table.key}.${token.v}`) !== true) return false;
      columns += 1;
    }
    return columns > 0;
  }

  /** @param {Cursor} c */
  alter(c) {
    const kind = c.word();
    if (kind === 'table') return this.alterTable(c);
    if (kind === 'policy') {
      const policy = c.name();
      c.eat('on');
      const table = c.name();
      if (policy === undefined || table === undefined)
        return this.report('unknown', 'alter policy');
      if (!this.isNewTable(table)) this.report('rls-stricter', `${table.key}.${policy.name}`);
      return;
    }
    if (kind === 'default' && c.eat('privileges')) {
      if (topLevelWords(c.rest()).includes(' revoke '))
        this.report('revoke', '(default privileges)');
      return;
    }
    c.eat('view'); // ALTER MATERIALIZED VIEW
    c.eat('if', 'exists');
    const ref = c.name();
    const words = topLevelWords(c.rest());
    if (ref !== undefined && (words.includes(' rename ') || words.includes(' set schema ')))
      return this.report('rename', ref.key);
    if (kind === 'type' && (words.startsWith(' add value ') || words.startsWith(' add attribute ')))
      return;
    this.report('unknown', `alter ${kind ?? '?'}`);
  }

  /** @param {Cursor} c */
  alterTable(c) {
    c.eat('if', 'exists');
    c.eat('only');
    const table = c.name();
    if (table === undefined) return this.report('unknown', 'alter table');
    c.eatOp('*');
    const isNew = this.isNewTable(table);
    if (c.eat('rename')) {
      if (c.eat('to')) {
        const to = c.name();
        if (!isNew) return this.report('rename', table.key);
        // Eine in dieser Migration angelegte Tabelle bleibt unter dem neuen Namen neu.
        const entry = this.newTables.get(table.key);
        this.newTables.delete(table.key);
        if (to !== undefined && entry !== undefined) this.newTables.set(to.key, entry);
        return;
      }
      if (!c.eat('constraint')) c.eat('column');
      const old = c.name();
      if (!isNew) this.report('rename', `${table.key}.${old?.name ?? '?'}`);
      return;
    }
    if (c.eat('set', 'schema')) {
      // Unter dem neuen Schema ist die Tabelle für die Prüfung nicht mehr als neu bekannt.
      this.newTables.delete(table.key);
      if (!isNew) this.report('rename', table.key);
      return;
    }
    for (const action of splitTopLevel(c.rest()))
      this.tableAction(table, isNew, new Cursor(action));
  }

  /**
   * @param {Ref} table
   * @param {boolean} isNew
   * @param {Cursor} a
   * @returns {void}
   */
  tableAction(table, isNew, a) {
    const t = table.key;
    /** @param {string} what */
    const unknown = (what) => {
      if (!isNew) this.report('unknown', `alter table ${t} ${what}`);
    };
    if (a.eat('add')) {
      if (
        a.isWord('constraint') ||
        ['check', 'unique', 'primary', 'foreign', 'exclude', 'not'].some((w) => a.isWord(w))
      )
        return this.addConstraint(table, isNew, a);
      return this.addColumn(table, isNew, a);
    }
    if (a.eat('drop')) {
      if (a.eat('constraint')) {
        a.eat('if', 'exists');
        const id = `${t}.${a.name()?.name ?? '?'}`;
        const old = this.constraints.get(id);
        this.constraints.delete(id);
        // Ohne einen CHECK oder Fremdschlüssel wird nur mehr zugelassen. Ein UNIQUE- oder Primärschlüssel
        // dagegen trägt ON CONFLICT und Fremdschlüssel; eine Regel unbekannter Art gilt als ein solcher.
        if (old !== undefined && (old.kind === 'check' || old.kind === 'foreign'))
          this.dropped.set(id, old);
        else if (!isNew) this.report('drop-constraint', id);
        return;
      }
      a.eat('column');
      a.eat('if', 'exists');
      const column = a.name();
      if (column === undefined) return unknown('drop');
      const id = `${t}.${column.name}`;
      // Eine Spalte, die diese Migration selbst angelegt hat, kennt die vorige Fassung nicht.
      if (this.newColumns.has(id)) this.newColumns.delete(id);
      else if (!isNew) this.report('drop-column', id);
      return;
    }
    if (a.eat('alter')) {
      if (a.isWord('constraint')) return unknown('alter constraint');
      a.eat('column');
      const column = a.name();
      if (column === undefined) return unknown('alter column');
      const id = `${t}.${column.name}`;
      if (a.eat('set', 'default')) {
        if (this.newColumns.has(id)) this.newColumns.set(id, false);
        this.newDefaults.delete(id);
        return;
      }
      if (a.isWord('drop') && a.isWord('default', 1)) this.newDefaults.delete(id);
      if (a.eat('drop', 'not', 'null')) return;
      if (a.eat('set', 'statistics') || a.eat('set', 'storage') || a.eat('set', 'compression'))
        return;
      if (isNew) return;
      if (a.eat('set', 'not', 'null')) return this.report('set-not-null', id);
      if (a.eat('drop', 'default')) return this.report('drop-default', id);
      if (a.eat('type') || a.eat('set', 'data', 'type')) return this.report('column-type', id);
      return unknown('alter column');
    }
    /** @param {string[]} verb */
    const rls = (verb) => a.eat(...verb, 'row', 'level', 'security');
    if (rls(['disable'])) return void this.liftedRls.add(`enable:${t}`);
    if (rls(['no', 'force'])) return void this.liftedRls.add(`force:${t}`);
    for (const verb of ['enable', 'force']) {
      if (!rls([verb])) continue;
      // Wieder einschalten, was dieselbe Migration vorher aufgehoben hat, stellt nur den alten Stand her.
      if (!this.liftedRls.delete(`${verb}:${t}`) && !isNew) this.report('rls-stricter', t);
      return;
    }
    if (a.eat('validate', 'constraint')) return;
    unknown(a.word() ?? '?');
  }

  /**
   * @param {Ref} table
   * @param {boolean} isNew
   * @param {Cursor} a
   */
  addColumn(table, isNew, a) {
    a.eat('column');
    // Mit „IF NOT EXISTS“ kann es die Spalte schon geben; sie gilt dann nicht als neu.
    const guarded = a.eat('if', 'not', 'exists');
    const column = a.name();
    if (column === undefined) {
      if (!isNew) this.report('unknown', `alter table ${table.key} add`);
      return;
    }
    const id = `${table.key}.${column.name}`;
    const type = a.peek();
    const words = topLevelWords(a.rest());
    const rest = a.rest();
    // „DEFAULT NULL“ ist kein Vorgabewert: Die Spalte bleibt leer.
    const hasDefault = words.includes(' default ') && !words.includes(' default null ');
    const literal = fixedDefault(rest);
    const filled =
      (hasDefault && literal !== undefined) ||
      words.includes(' generated ') ||
      (type?.t === 'word' && SERIAL_TYPES.has(type.v));
    const key = words.includes(' primary key ');
    const required = words.includes(' not null ') || key;
    if (!guarded) {
      this.newColumns.set(id, !required && !hasDefault && !filled);
      if (typeof literal === 'string') this.newDefaults.set(id, literal);
    }
    if (isNew) return;
    const ownChecks = rest.flatMap((token, index) =>
      token.t === 'word' && token.v === 'check'
        ? [new Cursor(rest.slice(index + 1)).group() ?? []]
        : [],
    );
    if (required && !filled) this.report('required-column', id);
    else if (
      (key || words.includes(' unique ')) &&
      (hasDefault || words.includes(' nulls not distinct '))
    )
      this.report('new-constraint', id);
    else if (ownChecks.some((expr) => !this.readsOnlyOptionalNewColumns(table, expr)))
      this.report('new-constraint', id);
  }

  /**
   * @param {Ref} table
   * @param {boolean} isNew
   * @param {Cursor} a
   */
  addConstraint(table, isNew, a) {
    let label;
    if (a.eat('constraint')) label = a.name()?.name;
    const start = a.i;
    const { kind, expr } = this.remember(table, label, a);
    if (isNew) return;
    a.i = start + 1;
    const target = `${table.key}.${label ?? `(${kind ?? '?'})`}`;
    const words = topLevelWords(a.rest());
    let harmless = false;
    if (kind === 'check') {
      harmless =
        this.readsOnlyOptionalNewColumns(table, expr) ||
        this.allowsNewDefault(table, expr) ||
        widensValueList(this.dropped.get(target), expr);
    } else if (
      kind === 'unique' &&
      !words.includes(' nulls not distinct ') &&
      !words.includes(' using index ')
    ) {
      harmless = this.hasOptionalNewColumn(table, simpleColumns(a.group() ?? []));
    } else if (kind === 'foreign' && a.eat('key') && !words.includes(' match full ')) {
      harmless = this.hasOptionalNewColumn(table, simpleColumns(a.group() ?? []));
    }
    if (!harmless) this.report('new-constraint', target);
  }

  /** @param {Cursor} c */
  drop(c) {
    let kind = c.word();
    if (kind === 'materialized' || kind === 'foreign') kind = c.word();
    if (kind === undefined) return this.report('unknown', 'drop');
    c.eat('concurrently');
    c.eat('if', 'exists');
    if (kind === 'policy' || kind === 'trigger' || kind === 'rule') {
      const label = c.name();
      c.eat('on');
      const table = c.name();
      if (label === undefined || table === undefined) return this.report('unknown', `drop ${kind}`);
      if (!this.isNewTable(table))
        this.report(
          kind === 'policy' ? 'rls-stricter' : 'drop-object',
          `${table.key}.${label.name}`,
        );
      return;
    }
    const namespace = NAMESPACE[kind];
    let any = false;
    while (!c.done) {
      const ref = c.name();
      if (ref === undefined) break;
      any = true;
      const args = c.isOp('(') ? signature(c.group()) : undefined;
      // Ein Index ohne UNIQUE aus einer früheren Migration macht nur schneller; ohne ihn bricht nichts.
      const plainIndex =
        kind === 'index' && this.constraints.get(`index:${ref.key}`)?.unique === false;
      if (kind === 'index') this.constraints.delete(`index:${ref.key}`);
      if (!this.dropsOwn(kind, namespace, ref, args) && !plainIndex)
        this.report('drop-object', ref.key);
      if (!c.eatOp(',')) break;
    }
    if (!any) this.report('unknown', `drop ${kind}`);
  }

  // Wahr, wenn diese Migration das Objekt selbst angelegt hat; es gilt danach nicht mehr als neu.
  /**
   * @param {string} kind
   * @param {string | undefined} namespace
   * @param {Ref} ref
   * @param {string | undefined} args
   */
  dropsOwn(kind, namespace, ref, args) {
    if (kind === 'table') {
      if (!this.isNewTable(ref)) return false;
      this.newTables.delete(ref.key);
      return true;
    }
    if (namespace === undefined) return false;
    const id = `${namespace}:${ref.key}`;
    const created = this.newObjects.get(id);
    if (created === undefined) return false;
    // Eine neue Funktion gleichen Namens mit anderen Argumenten ist eine andere Funktion als die alte.
    if (namespace === 'routine' && args !== undefined && args !== created) return false;
    this.newObjects.delete(id);
    return true;
  }

  /** @param {Cursor} c */
  revoke(c) {
    while (!c.done && !c.isWord('on') && !c.isWord('from')) {
      if (c.isOp('(')) c.group();
      else c.i += 1;
    }
    if (!c.eat('on')) return this.report('revoke', '(role)');
    if (c.eat('all')) {
      c.word();
      c.eat('in', 'schema');
      return this.report('revoke', `(schema ${c.name()?.name ?? '?'})`);
    }
    const kindToken = c.peek();
    const known = [
      'table',
      'schema',
      'function',
      'procedure',
      'routine',
      'sequence',
      'database',
      'type',
      'domain',
      'language',
    ];
    // Ein Art-Wort ist es nur, wenn danach noch ein Name folgt; sonst heißt die Tabelle so.
    const next = c.peek(1);
    const hasKind =
      kindToken?.t === 'word' &&
      known.includes(kindToken.v) &&
      next !== undefined &&
      (next.t === 'word' || next.t === 'name') &&
      !c.isWord('from', 1);
    const kind = hasKind ? c.word() : 'table';
    while (!c.done && !c.isWord('from')) {
      const ref = c.name();
      if (ref === undefined) return this.report('revoke', '(?)');
      const args = c.isOp('(') ? signature(c.group()) : undefined;
      if (kind === 'table') {
        if (!this.isNewTable(ref)) this.report('revoke', ref.key);
      } else if (NAMESPACE[/** @type {string} */ (kind)] === 'routine') {
        const created = this.newObjects.get(`routine:${ref.key}`);
        if (created === undefined || (args !== undefined && args !== created))
          this.report('revoke', ref.key);
      } else this.report('revoke', `(${kind} ${ref.key})`);
      if (!c.eatOp(',')) break;
    }
  }

  /** @param {Cursor} c */
  doBlock(c) {
    const body = c.tokens.find((token) => token.t === 'dollar' || token.t === 'string');
    if (body === undefined) return this.report('unknown', 'do');
    this.embedded(tokenize(body.v, body.line));
  }

  // PL/pgSQL: Eine Anweisung beginnt nach einem Semikolon oder nach THEN, ELSE, LOOP und BEGIN.
  /** @param {Token[]} tokens */
  embedded(tokens) {
    for (const { tokens: fragment } of splitStatements(tokens)) {
      fragment.forEach((token, index) => {
        if (
          token.t !== 'word' ||
          !['alter', 'create', 'drop', 'revoke', 'execute', 'do'].includes(token.v)
        )
          return;
        const before = fragment[index - 1];
        const atStart =
          before === undefined ||
          (before.t === 'word' && ['then', 'else', 'loop', 'begin'].includes(before.v)) ||
          (before.t === 'op' && before.v === '>');
        if (!atStart) return;
        this.line = token.line;
        this.statement(fragment.slice(index), true);
      });
    }
  }

  /** @param {Cursor} c */
  execute(c) {
    const sql = c.peek();
    const after = c.peek(1);
    const fixed = sql?.t === 'string' || sql?.t === 'dollar';
    if (
      !fixed ||
      !(after === undefined || (after.t === 'word' && (after.v === 'using' || after.v === 'into')))
    )
      return this.report('dynamic-sql', '(execute)');
    const line = this.line;
    for (const { tokens } of splitStatements(tokenize(sql.v, sql.line))) {
      this.statement(tokens, false);
    }
    this.line = line;
  }
}

// Liest einen CHECK, der genau eine Spalte auf eine feste Liste von Werten festlegt: `spalte in ('a', 'b')`
// oder `spalte = 'a'`. Alles andere, auch dieselbe Liste mit einem Zusatz, ist keine solche Liste.
/** @param {Token[]} expr */
function valueList(expr) {
  const c = new Cursor(unwrap(expr));
  const column = c.name();
  if (column === undefined || column.schema !== null) return undefined;
  let values;
  if (c.eatOp('=')) values = c.tokens.slice(c.i, c.i + 1);
  else if (c.eat('in')) {
    const list = c.group();
    if (list === undefined || !c.done) return undefined;
    const parts = splitTopLevel(list);
    if (parts.some((part) => part.length !== 1)) return undefined;
    values = parts.map((part) => part[0]);
    c.i = c.tokens.length - 1;
  } else return undefined;
  c.i += 1;
  if (!c.done || values.length === 0 || values.some((token) => token.t !== 'string'))
    return undefined;
  return { column: column.name, values: new Set(values.map((token) => token.v)) };
}

// Wahr, wenn die neue Regel dieselbe Spalte auf eine Liste festlegt, die alle bisherigen Werte enthält.
/**
 * @param {Constraint | undefined} old
 * @param {Token[]} expr
 */
function widensValueList(old, expr) {
  if (old === undefined || old.kind !== 'check') return false;
  const before = valueList(old.expr);
  const after = valueList(expr);
  if (before === undefined || after === undefined || before.column !== after.column) return false;
  return [...before.values].every((value) => after.values.has(value));
}

const NEVER_EMPTY_CALLS = new Set([
  'now',
  'gen_random_uuid',
  'clock_timestamp',
  'transaction_timestamp',
  'statement_timestamp',
]);
const NEVER_EMPTY_WORDS = new Set([
  'true',
  'false',
  'current_timestamp',
  'current_date',
  'current_time',
]);

// Der Vorgabewert einer neuen Spalte, wenn er sicher nie leer ist: eine Zeichenkette (ihr Text), sonst `true` für
// Zahl, Wahrheitswert oder eine der Zeit- und Zufallsfunktionen. `undefined` bei jedem anderen Ausdruck: Der könnte
// leer ausfallen, und dann scheitert die vorige Fassung an NOT NULL.
/** @param {Token[]} tokens */
function fixedDefault(tokens) {
  let depth = 0;
  let at = -1;
  tokens.forEach((token, index) => {
    if (token.t === 'op' && token.v === '(') depth += 1;
    else if (token.t === 'op' && token.v === ')') depth -= 1;
    else if (depth === 0 && at === -1 && token.t === 'word' && token.v === 'default') at = index;
  });
  if (at === -1) return undefined;
  let [value, next, after] = tokens.slice(at + 1, at + 4);
  if (value?.t === 'op' && value.v === '-' && next?.t === 'num') [value, next] = [next, after];
  if (value === undefined) return undefined;
  if (value.t === 'word' && NEVER_EMPTY_CALLS.has(value.v) && next?.t === 'op' && next.v === '(')
    return true;
  // Danach darf nur eine Typ-Umwandlung, ein Wort der Spalten-Beschreibung oder nichts mehr kommen.
  const ends = next === undefined || next.t === 'word' || (next.t === 'op' && next.v === ':');
  if (!ends) return undefined;
  if (value.t === 'string') return value.v;
  return value.t === 'num' || (value.t === 'word' && NEVER_EMPTY_WORDS.has(value.v))
    ? true
    : undefined;
}

/** @param {Token[] | undefined} group */
function signature(group) {
  return (group ?? []).map((token) => token.v).join(' ');
}

// Spalten einer Liste, die nur aus einem Namen bestehen (kein Ausdruck).
/** @param {Token[]} group */
function simpleColumns(group) {
  return splitTopLevel(group)
    .filter(
      (part) =>
        (part[0].t === 'word' || part[0].t === 'name') &&
        part.slice(1).every((token) => token.t === 'word'),
    )
    .map((part) => part[0].v);
}

// ---------------------------------------------------------------------------------------------------------
// Ausnahmen
// ---------------------------------------------------------------------------------------------------------

const MARKER_LINE = new RegExp(`^[\\s*]*${MARKER}\\b[ \\t]*([a-z-]*)[ \\t]*:?(.*)$`, 'i');

/** @param {Token[]} lead */
function markersOf(lead) {
  /** @type {Marker[]} */
  const markers = [];
  for (const comment of lead) {
    comment.v.split('\n').forEach((text, offset) => {
      const match = MARKER_LINE.exec(text.trimEnd());
      if (match !== null)
        markers.push({
          line: comment.line + offset,
          rule: match[1].toLowerCase(),
          reason: match[2],
        });
    });
  }
  return markers;
}

/** @param {unknown} reason */
export function isReason(reason) {
  if (typeof reason !== 'string') return false;
  const trimmed = reason.trim();
  return trimmed.length >= MIN_REASON_LENGTH && (trimmed.match(/\p{L}{2,}/gu) ?? []).length >= 3;
}

/**
 * @param {string} text
 * @param {Constraints} constraints
 * @returns {(Finding | Marker & { unused: true })[]}
 */
function scan(text, constraints) {
  const run = new Scan(constraints);
  /** @type {(Finding | Marker & { unused: true })[]} */
  const findings = [];
  /** @type {Marker[]} */
  const unusedMarkers = [];
  for (const { lead, tokens } of splitStatements(tokenize(text))) {
    const from = run.findings.length;
    run.statement(tokens, false);
    const own = run.findings.slice(from);
    const markers = markersOf(lead);
    for (const finding of own) {
      const marker = markers.find((m) => m.rule === finding.rule);
      findings.push(marker === undefined ? finding : { ...finding, marker });
    }
    for (const marker of markers) {
      if (!own.some((finding) => finding.rule === marker.rule)) unusedMarkers.push(marker);
    }
    findings.push(
      ...unusedMarkers
        .splice(0)
        .map((marker) => ({ unused: /** @type {const} */ (true), ...marker })),
    );
  }
  return findings;
}

/**
 * Jede Stelle einer Migration, die die vorige Fassung brechen kann: `{ line, rule, target }`. `constraints`
 * trägt die benannten Regeln von einer Migration zur nächsten und wird dabei fortgeschrieben.
 * @param {string} text
 * @param {Constraints} [constraints]
 */
export function scanMigration(text, constraints = new Map()) {
  return scan(text, constraints)
    .filter((entry) => entry.unused !== true)
    .map(({ line, rule, target }) => ({ line, rule, target }));
}

/** @param {string} file */
const numberOf = (file) => Number.parseInt(file.slice(0, 4), 10);

/**
 * Prüft alle Migrationen. `files`: `{ file, text }`; `legacy`: `{ file, rule, target, reason }` für Migrationen
 * bis `LAST_LEGACY_MIGRATION`. Liefert die Verstöße; leer heißt: alles nur hinzufügend oder begründet.
 * @param {{ file: string, text: string }[]} files
 * @param {LegacyException[]} legacy
 */
export function checkMigrations(files, legacy) {
  /** @type {Violation[]} */
  const violations = [];
  const used = new Set();
  const constraints = new Map();
  for (const { file, text } of [...files].sort((a, b) => (a.file < b.file ? -1 : 1))) {
    for (const entry of scan(text, constraints)) {
      if (entry.unused === true) {
        violations.push({ kind: 'unused-marker', file, line: entry.line, rule: entry.rule });
        continue;
      }
      const { line, rule, target, marker } = entry;
      const listed = legacy.find(
        (e) =>
          e.file === file &&
          e.rule === rule &&
          e.target === target &&
          numberOf(file) <= LAST_LEGACY_MIGRATION,
      );
      if (listed !== undefined) used.add(listed);
      const reason = marker?.reason ?? listed?.reason;
      if (marker === undefined && listed === undefined)
        violations.push({ kind: 'risk', file, line, rule, target });
      else if (!isReason(reason))
        violations.push({ kind: 'weak-reason', file, line, rule, target });
    }
  }
  for (const entry of legacy) {
    if (!(numberOf(entry.file) <= LAST_LEGACY_MIGRATION))
      violations.push({
        kind: 'late-exception',
        file: entry.file,
        rule: entry.rule,
        target: entry.target,
      });
    else if (!used.has(entry))
      violations.push({
        kind: 'stale-exception',
        file: entry.file,
        rule: entry.rule,
        target: entry.target,
      });
  }
  return violations;
}

/** @param {Violation} violation */
export function describeViolation(violation) {
  const { kind, file, line, rule, target } = violation;
  const where = `${MIGRATIONS_DIR}/${file}${line === undefined ? '' : `:${line}`}`;
  const marker = `-- ${MARKER} ${rule}: <Begründung>`;
  const known = RULES[rule];
  if (kind === 'unused-marker')
    return `${where}  Ausnahme „${rule}“ ohne passende Stelle. Sie gilt nur direkt über der Anweisung, die sie begründet, und nur für eine Regel aus: ${Object.keys(RULES).join(', ')}.`;
  if (kind === 'stale-exception')
    return `${where}  Eintrag ${rule} ${target} in tools/migration-safety/legacy-exceptions.mjs passt auf keine Stelle mehr. Eintrag entfernen oder berichtigen.`;
  if (kind === 'late-exception')
    return `${where}  Eintrag ${rule} ${target} in tools/migration-safety/legacy-exceptions.mjs: Die Liste gilt nur für Migrationen bis ${String(LAST_LEGACY_MIGRATION).padStart(4, '0')}. Neuere begründen die Ausnahme in der Migration selbst: ${marker}`;
  const lines = [
    `${where}  ${known?.title ?? rule}: ${target}  [${rule}]`,
    `  Gefahr: Nach einem Rückroll läuft die vorige Fassung des Programms mit dieser Datenbank. ${known?.why ?? ''}`,
    `  Sicherer Weg in zwei Auslieferungen: ${known?.safe ?? ''}`,
  ];
  if (kind === 'weak-reason')
    lines.push(
      `  Die Ausnahme ist da, aber ohne tragfähige Begründung (mindestens ${MIN_REASON_LENGTH} Zeichen, in Worten): ${marker}`,
    );
  else
    lines.push(
      `  Ausnahme nur ausdrücklich und mit Freigabe vor dem Merge, als Kommentar direkt über der Anweisung: ${marker}`,
    );
  return lines.join('\n');
}
