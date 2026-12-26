// Findet in einer Migration die Anweisungen, die die vorige Programmfassung brechen können, und merkt sich dafür, was die
// Migration selbst neu anlegt. Eigene Datei, weil hier nur das Erkennen steht: Was eine Regel bedeutet und welche Ausnahme
// gilt, steht in migration-safety.mjs, das Zerlegen des Textes in sql-reader.mjs.
import {
  Cursor,
  splitStatements,
  splitTopLevel,
  splitTopLevelAt,
  tokenize,
  topLevelWords,
  unwrap,
} from './sql-reader.mjs';

/**
 * @import { Ref, Token } from './sql-reader.mjs'
 * @typedef {{ kind: string | undefined, expr: Token[], unique?: boolean }} Constraint
 * @typedef {Map<string, Constraint>} Constraints
 * @typedef {{ line: number, rule: string, target: string }} Hit
 */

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

export class Scan {
  // `constraints`: benannte Regeln aus früheren Migrationen, `tabelle.name` → `{ kind, expr }`.
  /** @param {Constraints} [constraints] */
  constructor(constraints = new Map()) {
    this.constraints = constraints;
    /** @type {Constraints} */
    this.dropped = new Map();
    /** @type {Hit[]} */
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
