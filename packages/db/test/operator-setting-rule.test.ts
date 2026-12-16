import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

// Den Kunden einer Betreiber-Transaktion setzt genau eine Funktion (ADR 0069, Nachtrag 2026-12-16 Punkt 3). An allen
// übrigen Orten des Betreiber-Codes ist verboten, womit man eine Einstellung daneben setzte: `set_config`, `SET` als
// eigene Anweisung, `ALTER ROLE` und ungeprüfter SQL-Text (`raw`, von Hand gebaute Bausteine, `sql` unter anderem
// Namen). `update … set` bleibt erlaubt. Gelesen wird der Quelltext; die Regel ersetzt nicht die Bindung in der
// Datenbank, sie macht den Umweg sichtbar. Sie ist kein Parser: Text, der erst zur Laufzeit zusammengesetzt wird, sieht
// sie nicht, und `//` oder ein Anführungszeichen in einem Regex-Literal hält sie für Kommentar oder Zeichenkette.

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SETTER = 'packages/db/src/operator/with-operator-customer.ts';

// Entfernt Kommentare von TypeScript, lässt Zeichenketten und Vorlagen stehen. Innerhalb von SQL bleiben dessen
// Kommentare; `statementSetters` überspringt sie selbst.
function withoutComments(source: string): string {
  return source.replace(
    /('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[\s\S]|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (_match, text: string | undefined) => text ?? ' ',
  );
}

const SQL_GAP = String.raw`(?:\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)*`;
// Beginn einer Anweisung: Anfang einer Zeichenkette oder Vorlage, nach `;` oder nach `begin`/`then`/`else`/`do $$`.
const STATEMENT_START = String.raw`(?:['"\`;]|\$\w*\$|\b(?:begin|then|else|loop)\b)`;
const RULES: readonly (readonly [string, RegExp])[] = [
  ['set_config', /set_config/i],
  [
    'SET',
    new RegExp(
      `${STATEMENT_START}${SQL_GAP}set\\s+(?:(?:local|session)\\s+)?(?:"?[a-z_][\\w.]*"?(?:\\."?\\w+"?)*\\s*(?:=|\\bto\\b)|role\\b|session\\s+authorization\\b|time\\s+zone\\b|\\$\\{)`,
      'i',
    ),
  ],
  ['ALTER ROLE', /\balter\s+(?:role|user|database|system)\b/i],
  ['sql.raw', /\bsql\s*(?:\?\.|\.)\s*raw\b|\bsql\s*(?:\?\.)?\[\s*['"`]raw['"`]\s*\]/],
  ['sql.raw', /\{[^}]*\braw\b[^}]*\}\s*=\s*sql\b/],
  // Unter jedem Namen; `request.raw` ist kein Aufruf und `String.raw` mit Vorlage ebenso wenig.
  ['sql.raw', /(?:\?\.|\.)\s*raw\s*(?:\?\.\s*)?\(|\[\s*['"`]raw['"`]\s*\]/],
  ['renamed sql', /\bsql\s+as\s+\w+|=\s*sql\s*(?:[;,)\n]|$)|:\s*sql\s*[,}]/],
  ['SQL object', /\bnew\s+SQL\b|\bStringChunk\b|\bfromList\b/],
];

const violations = (source: string): string[] => {
  const code = withoutComments(source);
  return [...new Set(RULES.filter(([, pattern]) => pattern.test(code)).map(([name]) => name))];
};

// Ohne `node_modules`: Darin liegen über Verknüpfungen alle Pakete noch einmal.
const SKIPPED = new Set(['node_modules', 'dist']);
function filesUnder(directory: string): string[] {
  return readdirSync(`${ROOT}/${directory}`, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return SKIPPED.has(entry.name) ? [] : filesUnder(path);
    return entry.isFile() ? [path] : [];
  });
}

// Dieselben Orte, die auch die Import-Regel als Betreiber-Code kennt.
function operatorFiles(): string[] {
  const config: unknown = createRequire(import.meta.url)(`${ROOT}/.dependency-cruiser.cjs`);
  const places = z
    .object({ operatorPlaces: z.object({ operatorCode: z.array(z.string()).min(1) }) })
    .parse(config)
    .operatorPlaces.operatorCode.map((pattern) => new RegExp(pattern));
  return ['packages', 'apps']
    .flatMap(filesUnder)
    .filter((path) => /\.[cm]?tsx?$/.test(path))
    .filter((path) => places.some((pattern) => pattern.test(path)));
}

const read = (path: string): string => readFileSync(`${ROOT}/${path}`, 'utf8');

describe('rule against setting the customer past its function', () => {
  it.each([
    [
      'set_config in a template',
      'tx.execute(sql`select set_config(${name}, ${id}, true)`)',
      'set_config',
    ],
    ['set_config in capitals', 'sql`SELECT SET_CONFIG(1)`', 'set_config'],
    ['set_config in quotes', 'sql`select "set_config"(1)`', 'set_config'],
    ['a plain SET', "sql`set app.operator_customer_id = 'x'`", 'SET'],
    ['SET with TO', 'sql`SET app.operator_customer_id TO 1`', 'SET'],
    ['SET LOCAL', 'sql`set local app.operator_customer_id = 1`', 'SET'],
    ['SET SESSION', 'sql`set session app.tenant_id = 1`', 'SET'],
    ['SET with a quoted name', 'sql`set "app"."operator_customer_id" = 1`', 'SET'],
    ['SET ROLE', "client.query('set role fluvo_app')", 'SET'],
    ['SET on its own line', 'sql`\n  set local app.x = 1`', 'SET'],
    ['SET after another statement', 'sql`select 1; set app.x = 1`', 'SET'],
    ['SET after a SQL comment', 'sql`-- Kunde\n set app.x = 1`', 'SET'],
    ['SET after a SQL block comment', 'sql`/* Kunde */ set app.x = 1`', 'SET'],
    ['SET in a DO block', 'sql`do $$ begin set local app.x = 1; end $$`', 'SET'],
    ['ALTER ROLE', 'sql`alter role fluvo_operator set app.x = 1`', 'ALTER ROLE'],
    ['ALTER USER', 'sql`alter  user fluvo_operator reset all`', 'ALTER ROLE'],
    ['ALTER DATABASE', 'sql`alter database x set app.y = 1`', 'ALTER ROLE'],
    ['sql.raw', 'tx.execute(sql.raw(text))', 'sql.raw'],
    ['sql.raw over two lines', 'sql\n  .raw(text)', 'sql.raw'],
    ['sql.raw by index', "sql['raw'](text)", 'sql.raw'],
    ['raw taken out of sql', 'const { raw } = sql;', 'sql.raw'],
    ['raw of another name', 'q.raw(text)', 'sql.raw'],
    ['raw of a namespace', 'drizzle.sql?.raw(text)', 'sql.raw'],
    ['raw of another name by index', 'q["raw"](text)', 'sql.raw'],
    ['a renamed import', "import { sql as q } from '@fluvo/db/operator';", 'renamed sql'],
    ['a renamed export', "export { sql as q } from 'drizzle-orm';", 'renamed sql'],
    ['sql under another name', 'const q = sql;', 'renamed sql'],
    ['sql under another name without a semicolon', 'const q = sql\nq`x`', 'renamed sql'],
    ['sql inside an object', 'const tools = { q: sql };', 'renamed sql'],
    ['a hand-built statement', 'new SQL([chunk])', 'SQL object'],
    ['a hand-built text chunk', 'new StringChunk(text)', 'SQL object'],
    ['a statement from a list', 'sql.fromList([chunk])', 'SQL object'],
    ['SET with a name from outside', 'sql`set local ${name} = 1`', 'SET'],
    ['SET of a whole text from outside', 'sql`set ${text}`', 'SET'],
  ])('finds %s', (_label, source, rule) => {
    expect(violations(source)).toContain(rule);
  });

  it.each([
    ['an update', 'sql`update operator_accounts set locked_at = ${now} where id = ${id}`'],
    ['an update over several lines', 'sql`update operator_accounts\n   set locked_at = ${now}`'],
    [
      'an update on conflict',
      'sql`insert into t (a) values (1) on conflict (a) do update set a = 1`',
    ],
    ['an update through the query builder', 'tx.update(t).set({ city })'],
    ['reading the setting', "sql`select current_setting('app.operator_customer_id', true)`"],
    ['a line comment', '// set_config setzt nur die eine Funktion\nconst a = 1;'],
    ['a block comment', '/* sql.raw und alter role sind verboten */ const a = 1;'],
    ['a Set', 'const seen = new Set<string>(); seen.add(a);'],
    ['a message', "throw new Error('set the host first')"],
    ['the raw request', 'hostNameOf(request.raw.headers.host)'],
    ['a raw text template', 'new RegExp(String.raw`\\d+`)'],
    ['joined and bound parts', 'sql`select ${sql.join(parts, sql`, `)}, ${sql.param(list)}`'],
    ['sql handed on under its own name', "export { sql } from 'drizzle-orm';"],
    ['a statement kept in a constant', 'const columns = sql`id, name`;'],
    ['an update with a name from the code', 'sql`update t set ${assignments}`'],
  ])('allows %s', (_label, source) => {
    expect(violations(source)).toEqual([]);
  });

  it('sees the operator code of the database package and of the api', () => {
    const files = operatorFiles();
    expect(files).toContain('packages/db/src/operator/tx.ts');
    expect(files).toContain('apps/api/src/operator/routes.ts');
  });

  it('has no finding in operator code outside the one function', () => {
    const findings = operatorFiles()
      .filter((path) => path !== SETTER)
      .flatMap((path) => violations(read(path)).map((rule) => `${path}: ${rule}`));
    expect(findings).toEqual([]);
  });

  // Die Ausnahme gilt nur, solange dort wirklich gesetzt wird, und nur dafür: nur für die Transaktion, nur der Kunde.
  it('exempts exactly the function that sets the customer for its transaction', () => {
    expect(operatorFiles()).toContain(SETTER);
    const code = withoutComments(read(SETTER));
    expect(violations(code)).toEqual(['set_config']);
    expect(code.match(/set_config/gi)).toHaveLength(1);
    expect(code).toMatch(/set_config\(\s*'app\.operator_customer_id'\s*,[^)]*,\s*true\s*\)/);
    expect(code).not.toContain('app.tenant_id');
  });
});
