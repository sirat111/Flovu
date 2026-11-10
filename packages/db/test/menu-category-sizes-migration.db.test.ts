import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';

// Migration 0031 (ADR 0054) auf einem Altbestand: Gleichnamige Groessen einer Kategorie (getrimmt genau gleich) werden
// eine Kategorie-Groesse, die Varianten behalten ihre ID und zeigen auf sie; ein Gericht mit genau einer Variante
// „Standard" behaelt den Einheitspreis. Reihenfolge der Groessen: kleinste `sort_order`, dann Name. Geraten wird nicht:
// Namen, die sich nur in Gross/klein unterscheiden, gleichnamige Groessen an einem Gericht und Einheitspreis neben
// Groessen brechen ab. Danach gilt FORCE ROW LEVEL SECURITY wieder.
//
// Eigener Aufbau wie delivery-zone-migration.db.test.ts: je Fall ein eigenes Schema mit den Migrationen bis 0030, dann
// die Faelle als Eigentuemer unter Tenant-Kontext, dann 0031 in einer Transaktion wie beim Runner. Erfundene Testdaten.

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const TARGET = '0031_';

function statementsOf(file: string, schema: string): string[] {
  return readFileSync(join(MIGRATIONS, file), 'utf8')
    .replaceAll('"public".', `"${schema}".`)
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '');
}

function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS)
    .filter((file) => /^\d{4}_.*\.sql$/.test(file))
    .sort();
}

async function inTransaction(client: Client, statements: readonly string[]): Promise<void> {
  await client.query('begin');
  try {
    for (const statement of statements) await client.query(statement);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  }
}

interface VariantRow {
  readonly id: string;
  readonly size_id: string | null;
  readonly name: string | null;
  readonly price_cents: number;
}

interface SizeRow {
  readonly id: string;
  readonly category_id: string;
  readonly name: string;
  readonly sort_order: number;
}

interface Legacy {
  readonly schema: string;
  tenant(): Promise<string>;
  category(tenantId: string, name: string): Promise<string>;
  item(tenantId: string, categoryId: string, archived?: boolean): Promise<string>;
  variant(tenantId: string, itemId: string, name: string, sortOrder?: number): Promise<string>;
  migrate(): Promise<unknown>;
  variants(tenantId: string, itemId: string): Promise<readonly VariantRow[]>;
  sizes(tenantId: string, categoryId: string): Promise<readonly SizeRow[]>;
  forced(): Promise<Record<string, boolean>>;
}

async function legacySchema(client: Client): Promise<Legacy> {
  const schema = `mig0031_${randomUUID().slice(0, 8)}`;
  await client.query(`create schema "${schema}"`);
  await client.query(`set search_path to "${schema}"`);
  const files = migrationFiles();
  for (const file of files.filter((f) => f < TARGET)) {
    await inTransaction(client, statementsOf(file, schema));
  }
  const target = files.find((f) => f.startsWith(TARGET));
  if (target === undefined) throw new Error('Migration 0031 fehlt');
  const menus = new Map<string, string>();

  const asTenant = async <T>(tenantId: string, run: () => Promise<T>): Promise<T> => {
    await client.query('begin');
    try {
      await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      const result = await run();
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  };
  return {
    schema,
    async tenant() {
      const id = randomUUID();
      await asTenant(id, () =>
        client.query(
          `insert into tenants (id, name, timezone) values ($1, 'Pizzeria Altbestand (erfunden)', 'Europe/Berlin')`,
          [id],
        ),
      );
      const menuId = randomUUID();
      await asTenant(id, () =>
        client.query(`insert into menus (id, tenant_id) values ($1, $2)`, [menuId, id]),
      );
      menus.set(id, menuId);
      return id;
    },
    async category(tenantId, name) {
      const id = randomUUID();
      await asTenant(tenantId, () =>
        client.query(
          `insert into menu_categories (id, tenant_id, menu_id, name) values ($1, $2, $3, $4)`,
          [id, tenantId, menus.get(tenantId), name],
        ),
      );
      return id;
    },
    async item(tenantId, categoryId, archived = false) {
      const id = randomUUID();
      await asTenant(tenantId, () =>
        client.query(
          `insert into menu_items (id, tenant_id, category_id, name, tax_rate, archived_at)
           values ($1, $2, $3, 'Gericht (erfunden)', 'reduced', $4)`,
          [id, tenantId, categoryId, archived ? new Date() : null],
        ),
      );
      return id;
    },
    async variant(tenantId, itemId, name, sortOrder = 0) {
      const id = randomUUID();
      await asTenant(tenantId, () =>
        client.query(
          `insert into menu_item_variants (id, tenant_id, item_id, name, price_cents, sort_order)
           values ($1, $2, $3, $4, 900, $5)`,
          [id, tenantId, itemId, name, sortOrder],
        ),
      );
      return id;
    },
    async migrate() {
      try {
        await inTransaction(client, statementsOf(target, schema));
        return null;
      } catch (error) {
        return error;
      }
    },
    variants(tenantId, itemId) {
      return asTenant(tenantId, async () => {
        const res = await client.query<VariantRow>(
          `select id, size_id, name, price_cents from menu_item_variants where item_id = $1 order by id`,
          [itemId],
        );
        return res.rows;
      });
    },
    sizes(tenantId, categoryId) {
      return asTenant(tenantId, async () => {
        const res = await client.query<SizeRow>(
          `select id, category_id, name, sort_order from menu_category_sizes
            where category_id = $1 order by sort_order`,
          [categoryId],
        );
        return res.rows;
      });
    },
    async forced() {
      const res = await client.query<{ relname: string; relforcerowsecurity: boolean }>(
        `select relname, relforcerowsecurity from pg_class
          where relnamespace = $1::regnamespace
            and relname in ('menu_items', 'menu_item_variants', 'menu_category_sizes')`,
        [schema],
      );
      return Object.fromEntries(res.rows.map((r) => [r.relname, r.relforcerowsecurity]));
    },
  };
}

describe('migration 0031 on an old stock of sizes per dish', () => {
  let client: Client;
  const schemas: string[] = [];

  beforeAll(async () => {
    client = await connectMigrator();
  });

  afterAll(async () => {
    for (const schema of schemas) {
      await client.query(`drop schema if exists "${schema}" cascade`);
    }
    await closeQuietly(client);
  });

  async function legacy(): Promise<Legacy> {
    const built = await legacySchema(client);
    schemas.push(built.schema);
    return built;
  }

  it('merges equal names of a category into its sizes, keeps variant ids and single prices', async () => {
    const db = await legacy();
    const a = await db.tenant();
    const b = await db.tenant();
    const pizza = await db.category(a, 'Pizza (erfunden)');
    const drinks = await db.category(a, 'Getränke (erfunden)');
    const margherita = await db.item(a, pizza);
    const mSmall = await db.variant(a, margherita, 'klein', 0);
    const mLarge = await db.variant(a, margherita, 'groß', 1);
    const salami = await db.item(a, pizza);
    // Rand-Leerraum ist derselbe Name; eine Groesse, die nur hier vorkommt, kommt nach hinten.
    const sLarge = await db.variant(a, salami, ' groß ', 1);
    const sParty = await db.variant(a, salami, 'Party', 2);
    const archived = await db.item(a, pizza, true);
    const aSmall = await db.variant(a, archived, 'klein', 0);
    const cola = await db.item(a, drinks);
    const colaStandard = await db.variant(a, cola, 'Standard');
    // Ein Gericht mit nur einer benannten Groesse wird eine Groesse, kein Einheitspreis.
    const water = await db.item(a, drinks);
    const waterLiter = await db.variant(a, water, '0,5 l');
    // Ein anderes Restaurant mit denselben Namen bekommt eigene Groessen.
    const pizzaB = await db.category(b, 'Pizza (erfunden)');
    const bItem = await db.item(b, pizzaB);
    const bSmall = await db.variant(b, bItem, 'klein');

    expect(await db.migrate()).toBeNull();

    const sizes = await db.sizes(a, pizza);
    expect(sizes.map((s) => [s.name, s.sort_order])).toEqual([
      ['klein', 0],
      ['groß', 1],
      ['Party', 2],
    ]);
    const sizeId = (name: string) => sizes.find((s) => s.name === name)?.id;
    expect(await db.variants(a, margherita)).toEqual(
      [
        { id: mSmall, size_id: sizeId('klein'), name: null, price_cents: 900 },
        { id: mLarge, size_id: sizeId('groß'), name: null, price_cents: 900 },
      ].sort((x, y) => (x.id < y.id ? -1 : 1)),
    );
    expect(await db.variants(a, salami)).toEqual(
      [
        { id: sLarge, size_id: sizeId('groß'), name: null, price_cents: 900 },
        { id: sParty, size_id: sizeId('Party'), name: null, price_cents: 900 },
      ].sort((x, y) => (x.id < y.id ? -1 : 1)),
    );
    expect(await db.variants(a, archived)).toEqual([
      { id: aSmall, size_id: sizeId('klein'), name: null, price_cents: 900 },
    ]);
    expect(await db.variants(a, cola)).toEqual([
      { id: colaStandard, size_id: null, name: 'Standard', price_cents: 900 },
    ]);
    const drinkSizes = await db.sizes(a, drinks);
    expect(drinkSizes.map((s) => s.name)).toEqual(['0,5 l']);
    expect(await db.variants(a, water)).toEqual([
      { id: waterLiter, size_id: drinkSizes[0]?.id, name: null, price_cents: 900 },
    ]);
    const sizesB = await db.sizes(b, pizzaB);
    expect(sizesB.map((s) => s.name)).toEqual(['klein']);
    expect(sizesB[0]?.id).not.toBe(sizeId('klein'));
    expect(await db.variants(b, bItem)).toEqual([
      { id: bSmall, size_id: sizesB[0]?.id, name: null, price_cents: 900 },
    ]);
    // Der Fremdschluessel auf die Groesse ist geprueft, nicht nur fuer kuenftige Zeilen gesetzt.
    const fk = await client.query<{ convalidated: boolean }>(
      `select c.convalidated from pg_constraint c
         join pg_class t on t.oid = c.conrelid
        where t.relnamespace = $1::regnamespace and t.relname = 'menu_item_variants'
          and c.contype = 'f' and pg_get_constraintdef(c.oid) like '%menu_category_sizes%'`,
      [db.schema],
    );
    expect(fk.rows).toEqual([{ convalidated: true }]);
    expect(await db.forced()).toEqual({
      menu_items: true,
      menu_item_variants: true,
      menu_category_sizes: true,
    });

    const rights = await client.query<{ insert: boolean; rename: boolean; del: boolean }>(
      `select has_table_privilege('fluvo_app', $1, 'INSERT') as insert,
              has_column_privilege('fluvo_app', $1, 'name', 'UPDATE') as rename,
              has_table_privilege('fluvo_app', $1, 'DELETE') as del`,
      [`"${db.schema}".menu_category_sizes`],
    );
    expect(rights.rows[0]).toEqual({ insert: true, rename: true, del: false });
  });

  it.each([
    ['names that differ only in case', [['groß'], ['Groß']], /Gross\/klein/],
    ['the same size twice on one dish', [['klein', 'klein']], /doppelte Groessennamen/],
    ['a single price next to sizes', [['Standard', 'groß']], /Einheitspreis und Groessen/],
    // Fast „Standard“: ein Einheitspreis oder eine Groesse? Nicht geraten.
    ['a name that is almost the single price', [[' standard ']], /Standard/],
    // Mehr Groessen, als eine Kategorie haben darf: Die Pflege koennte keine mehr anlegen und keine sicher zuordnen.
    [
      'more sizes in a category than allowed',
      [
        Array.from({ length: 11 }, (_, i) => `A${i}`),
        Array.from({ length: 10 }, (_, i) => `B${i}`),
      ],
      /mehr als 20 Groessen/,
    ],
  ] as const)(
    'stops with a message for %s and changes nothing',
    async (_label, dishes, message) => {
      const db = await legacy();
      const a = await db.tenant();
      const pizza = await db.category(a, 'Pizza (erfunden)');
      for (const names of dishes) {
        const item = await db.item(a, pizza);
        for (const name of names) await db.variant(a, item, name);
      }
      const error = await db.migrate();
      expect(error).toMatchObject({ message: expect.stringMatching(message) });
      const table = await client.query<{ n: string }>(
        `select count(*)::text as n from pg_class
        where relnamespace = $1::regnamespace and relname = 'menu_category_sizes'`,
        [db.schema],
      );
      expect(table.rows[0]?.n).toBe('0');
    },
  );
});
