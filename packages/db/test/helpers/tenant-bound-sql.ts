import { is, SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { Client } from 'pg';
import type { Tx } from '../../src/pool.js';

// Prueft die zweite Sicherung neben RLS (Regel 6): Jede Tabelle mit `tenant_id`, die eine Abfrage liest,
// ist im Text der Abfrage selbst an den Tenant gebunden. Dass ein Join ohne diese Bindung fremde Zeilen
// zuordnet, laesst sich mit Daten nicht zeigen — RLS blendet sie aus, und die zusammengesetzten
// Fremdschluessel `(tenant_id, order_id)` verhindern sie ganz. Deshalb wird die Form der tatsaechlich
// gesendeten Abfragen geprueft, aufgezeichnet an der Transaktion.

const dialect = new PgDialect();

function renderStatement(query: unknown): string {
  if (typeof query === 'string') return query;
  if (is(query, SQL)) return dialect.sqlToQuery(query).sql;
  throw new Error('recordStatements: unbekannte Form der Abfrage');
}

export interface RecordedTx {
  readonly tx: Tx;
  readonly statements: readonly string[];
}

// Reicht jede Abfrage unveraendert weiter und merkt sich ihren SQL-Text (ohne Parameterwerte).
export function recordStatements(tx: Tx): RecordedTx {
  const statements: string[] = [];
  const recording = new Proxy(tx, {
    get(target, property, receiver): unknown {
      const value: unknown = Reflect.get(target, property, receiver);
      if (property !== 'execute' || typeof value !== 'function') return value;
      return (...args: unknown[]): unknown => {
        statements.push(renderStatement(args[0]));
        return Reflect.apply(value, target, args);
      };
    },
  });
  return { tx: recording, statements };
}

// Alle Tabellen mit einer Spalte `tenant_id`, aus dem Katalog statt von Hand gepflegt.
export async function tenantTableNames(client: Client): Promise<ReadonlySet<string>> {
  const res = await client.query<{ table_name: string }>(
    `select distinct table_name from information_schema.columns
      where table_schema = 'public' and column_name = 'tenant_id'`,
  );
  return new Set(res.rows.map((row) => row.table_name));
}

export interface TenantTableRead {
  readonly table: string;
  readonly alias: string;
}

export interface TenantBinding {
  readonly reads: readonly TenantTableRead[];
  readonly unbound: readonly TenantTableRead[];
}

// Woerter, die nach einem Tabellennamen stehen koennen, ohne Alias zu sein.
const NOT_AN_ALIAS: ReadonlySet<string> = new Set([
  'where',
  'on',
  'for',
  'left',
  'right',
  'inner',
  'full',
  'cross',
  'join',
  'order',
  'group',
  'limit',
  'offset',
  'union',
  'except',
  'intersect',
  'using',
  'having',
  'window',
  'natural',
  'lateral',
  'returning',
  'set',
]);

// Der Alias steht im Vorausblick, damit ein folgendes `join` nicht verschluckt wird
// (`from latest join orders o`).
const TABLE_REF = /\b(?:from|join)\s+([a-z_][a-z0-9_]*)(?=(?:\s+(?:as\s+)?([a-z_][a-z0-9_]*))?)/g;

// Der Tenant der Sitzung, wie ihn `TENANT` (packages/core/src/sql-helpers.ts) rendert. Ein Parameter aus der
// Anfrage (`tenant_id = $1`) bindet nicht: Er kaeme vom Aufrufer statt aus `withTenant`.
const SESSION_TENANT = "current_setting('app.tenant_id')::uuid";
const OPERAND = String.raw`current_setting\('app\.tenant_id'\)::uuid|(?:[a-z_][a-z0-9_]*\.)?tenant_id`;
// Nur Gleichheit zaehlt. Der Rueckblick haelt `app.tenant_id` im Text des Sitzungs-Tenants und Namen wie
// `x_tenant_id` heraus.
const COMPARISON = new RegExp(
  String.raw`(?<![a-z0-9_.'])(${OPERAND})\s*=\s*(${OPERAND})(?![a-z0-9_(])`,
  'g',
);

// Ein Ende eines Vergleichs: der Tenant der Sitzung oder `tenant_id` eines Alias (`''`: ohne Alias).
type Operand = { readonly kind: 'session' } | { readonly kind: 'alias'; readonly alias: string };
const UNQUALIFIED = '';

function operandOf(text: string): Operand {
  if (text === SESSION_TENANT) return { kind: 'session' };
  const dot = text.indexOf('.');
  return { kind: 'alias', alias: dot < 0 ? UNQUALIFIED : text.slice(0, dot) };
}

// Gebunden ist eine Lesestelle nur durch einen Gleichheitsvergleich `<alias>.tenant_id = …` mit dem Tenant der
// Sitzung oder mit `tenant_id` eines Alias, der selbst (transitiv) gebunden ist; ohne Alias zaehlt das blanke
// `tenant_id`. Eine Kette, die nie beim Tenant der Sitzung ankommt, bindet keines ihrer Glieder. Je Lesestelle ein
// Vergleich: Ein zweimal gelesener Alias braucht zwei. Das blanke `tenant_id` laesst sich keiner Tabelle zuordnen:
// Alle Lesestellen ohne Alias teilen sich seine Vergleiche, und es bindet nie eine andere Lesestelle (in einer
// Unterabfrage meint es die innere Tabelle). Kommentare zaehlen nicht.
// Grenzen der Formpruefung, RLS bleibt die erste Sicherung: Sie sieht keine Klammern und keine Unterabfragen. Ein
// Vergleich in einem `or`-Zweig, in `not (…)`, in der Spaltenliste oder im `on` eines `left join` (dort filtert er die
// linke Seite nicht) zaehlt wie einer im `where`. Derselbe Vergleich zweimal zaehlt doppelt; ein in einer
// Unterabfrage wiederverwendeter Alias faellt deshalb nicht immer auf. Komma-Joins und `schema.tabelle` sieht sie
// nicht als Lesestelle, Ziele von `update` und `delete … using` auch nicht.
export function tenantBindingOf(
  statement: string,
  tenantTables: ReadonlySet<string>,
): TenantBinding {
  const text = statement
    .toLowerCase()
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/"/g, '')
    .replace(/\s+/g, ' ');
  const reads: TenantTableRead[] = [];
  for (const match of text.matchAll(TABLE_REF)) {
    const table = match[1];
    if (table === undefined || !tenantTables.has(table)) continue;
    const candidate = match[2];
    const alias = candidate === undefined || NOT_AN_ALIAS.has(candidate) ? table : candidate;
    reads.push({ table, alias });
  }
  const comparisons: (readonly [Operand, Operand])[] = [];
  for (const match of text.matchAll(COMPARISON)) {
    const [, left, right] = match;
    if (left === undefined || right === undefined) continue;
    comparisons.push([operandOf(left), operandOf(right)]);
  }

  const needed = new Map<string, number>();
  for (const read of reads) needed.set(read.alias, (needed.get(read.alias) ?? 0) + 1);
  const unaliased = [...needed.keys()].filter((alias) =>
    reads.every((read) => read.alias !== alias || read.table === alias),
  );

  const bound = new Set<string>();
  const anchors = (operand: Operand): boolean =>
    operand.kind === 'session' || (operand.alias !== UNQUALIFIED && bound.has(operand.alias));
  // Bis nichts mehr dazukommt: Ein gebundener Alias kann den naechsten binden, egal wo im Text er steht.
  for (let grew = true; grew;) {
    grew = false;
    const bindings = new Map<string, number>();
    for (const [left, right] of comparisons) {
      for (const [near, far] of [
        [left, right],
        [right, left],
      ] as const) {
        if (near.kind !== 'alias') continue;
        if (far.kind === 'alias' && far.alias === near.alias) continue;
        if (!anchors(far)) continue;
        bindings.set(near.alias, (bindings.get(near.alias) ?? 0) + 1);
      }
    }
    for (const [alias, count] of needed) {
      if (!bound.has(alias) && (bindings.get(alias) ?? 0) >= count) {
        bound.add(alias);
        grew = true;
      }
    }
    if (!bound.has(UNQUALIFIED) && unaliased.length > 0) {
      const missing = unaliased
        .filter((alias) => !bound.has(alias))
        .reduce(
          (sum, alias) => sum + Math.max(0, (needed.get(alias) ?? 0) - (bindings.get(alias) ?? 0)),
          0,
        );
      if ((bindings.get(UNQUALIFIED) ?? 0) >= missing) {
        bound.add(UNQUALIFIED);
        for (const alias of unaliased) bound.add(alias);
        grew = true;
      }
    }
  }
  return { reads, unbound: reads.filter((read) => !bound.has(read.alias)) };
}
