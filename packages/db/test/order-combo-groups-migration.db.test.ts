import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';

// Migration 0046 (Kombi-Gruppe am Beleg, ADR 0065 Nachtrag 2026-11-19) auf einem Altbestand: Sie ersetzt die CHECKs
// des Angebotsstands aus Migration 0042. Bestehende Positionen ohne Angebot und mit Tagespreis muessen dabei gueltig
// bleiben, sonst bricht der Umbau auf dem Server ab. Danach tragen sie keine Gruppe, und alles andere ist unveraendert.
//
// Eigener Aufbau wie menu-category-sizes-migration.db.test.ts: ein eigenes Schema mit den Migrationen bis 0045, dann
// der Altbestand als Eigentuemer unter Tenant-Kontext, dann 0046 in einer Transaktion wie beim Runner. Erfundene
// Testdaten.

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const TARGET = '0046_';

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

describe('migration 0046 on an old stock of order lines', () => {
  let client: Client;
  let schema: string;

  async function asTenant<T>(tenantId: string, run: () => Promise<T>): Promise<T> {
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
  }

  beforeAll(async () => {
    client = await connectMigrator();
    schema = `mig0046_${randomUUID().slice(0, 8)}`;
    await client.query(`create schema "${schema}"`);
    await client.query(`set search_path to "${schema}"`);
  });

  afterAll(async () => {
    await client.query(`drop schema if exists "${schema}" cascade`);
    await closeQuietly(client);
  });

  it('keeps lines without offer and with a daily price valid and without a group', async () => {
    const files = migrationFiles();
    const target = files.find((file) => file.startsWith(TARGET));
    expect(target).toBeDefined();
    for (const file of files.filter((f) => f < TARGET)) {
      await inTransaction(client, statementsOf(file, schema));
    }

    const tenantId = randomUUID();
    const orderId = randomUUID();
    const offerId = randomUUID();
    await asTenant(tenantId, async () => {
      await client.query(
        `insert into tenants (id, name, timezone) values ($1, 'Pizzeria Altbestand (erfunden)', 'Europe/Berlin')`,
        [tenantId],
      );
      await client.query(
        `insert into offers (id, tenant_id, kind, name, price_cents, weekdays, order_types)
         values ($1, $2, 'daily_price', 'Pizzatag (erfunden)', 700, '{1}', '{pickup}')`,
        [offerId, tenantId],
      );
      await client.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, '1', 'pickup', 'received', 1, '2026-10-05', 'manual', 2300, 2300, now())`,
        [orderId, tenantId],
      );
      await client.query(
        `insert into order_items
           (tenant_id, order_id, revision, position_no, item_name_snapshot, quantity, unit_price_cents,
            tax_rate, line_total_cents)
         values ($1, $2, 1, 1, 'Pizza Nr. 3 (erfunden)', 1, 900, 'standard', 900)`,
        [tenantId, orderId],
      );
      await client.query(
        `insert into order_items
           (tenant_id, order_id, revision, position_no, item_name_snapshot, quantity, unit_price_cents,
            tax_rate, line_total_cents, offer_id, offer_name_snapshot, list_price_cents)
         values ($1, $2, 1, 2, 'Pizza Nr. 7 (erfunden)', 2, 700, 'standard', 1400, $3,
                 'Pizzatag (erfunden)', 900)`,
        [tenantId, orderId, offerId],
      );
    });
    const read = () =>
      asTenant(tenantId, async () => {
        const res = await client.query(
          `select to_jsonb(i) - 'id' as line from order_items i order by position_no`,
        );
        return res.rows.map((row: { line: Record<string, unknown> }) => row.line);
      });
    const before = await read();

    await inTransaction(client, statementsOf(target ?? '', schema));

    const after = await read();
    expect(after.map((line) => line['combo_group_no'])).toEqual([null, null]);
    expect(after.map((line) => line['offer_kind'])).toEqual(['daily_price', 'daily_price']);
    expect(after.map(({ combo_group_no: _group, offer_kind: _kind, ...rest }) => rest)).toEqual(
      before,
    );
    const forced = await client.query<{ relforcerowsecurity: boolean }>(
      `select relforcerowsecurity from pg_class
        where relnamespace = $1::regnamespace and relname in ('order_items', 'order_combo_groups')`,
      [schema],
    );
    expect(forced.rows).toEqual([{ relforcerowsecurity: true }, { relforcerowsecurity: true }]);
  });
});
