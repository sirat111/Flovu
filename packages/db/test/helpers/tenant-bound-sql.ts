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

function countMatches(text: string, pattern: RegExp): number {
  return [...text.matchAll(pattern)].length;
}

// Je gelesener Tenant-Tabelle muss `<alias>.tenant_id` (ohne Alias: `tenant_id`) mindestens so oft
// vorkommen, wie die Tabelle unter diesem Alias gelesen wird — ein Bezug je Lesestelle, im Join wie im
// Unterselect.
export function tenantBindingOf(
  statement: string,
  tenantTables: ReadonlySet<string>,
): TenantBinding {
  const text = statement.toLowerCase().replace(/"/g, '').replace(/\s+/g, ' ');
  const reads: TenantTableRead[] = [];
  for (const match of text.matchAll(TABLE_REF)) {
    const table = match[1];
    if (table === undefined || !tenantTables.has(table)) continue;
    const candidate = match[2];
    const alias = candidate === undefined || NOT_AN_ALIAS.has(candidate) ? table : candidate;
    reads.push({ table, alias });
  }
  const unbound: TenantTableRead[] = [];
  const aliases = new Set(reads.map((read) => read.alias));
  for (const alias of aliases) {
    const readsOfAlias = reads.filter((read) => read.alias === alias);
    const qualified = countMatches(text, new RegExp(`(?<![a-z0-9_])${alias}\\.tenant_id\\b`, 'g'));
    const bare = readsOfAlias.every((read) => read.table === alias)
      ? countMatches(text, /(?<![a-z0-9_.])tenant_id\b/g)
      : 0;
    if (qualified + bare < readsOfAlias.length) unbound.push(...readsOfAlias);
  }
  return { reads, unbound };
}
