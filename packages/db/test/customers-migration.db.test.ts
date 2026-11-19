import { phoneKeyOf } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';

// Migration 0047 (ADR 0066 Abschnitt 2) auf einem Altbestand: Bestehende Kundendaten-Zeilen bekommen den Rufnummern-
// Schluessel nach derselben Regel wie der Kern beim Schreiben (`phoneKeyOf`, Landesvorwahl 49); ohne Rufnummer oder
// ohne Ziffer bleibt er leer. Danach gilt FORCE ROW LEVEL SECURITY wieder.
//
// Eigener Aufbau wie bei Migration 0028: ein eigenes Schema mit dem Stand vor 0047, darin die Altzeilen als
// Eigentuemer unter Tenant-Kontext, dann 0047 in einer Transaktion wie beim Runner. Erfundene Rufnummern.

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const TARGET = '0047_';

const LEGACY_PHONES = [
  '030 23125 301',
  '+49 30 23125 302',
  '0049 30 23125 303',
  '+49 (0)30 23125 304',
  '(030) 23125-305',
  '+43 1 23125 306',
  '23125 307',
  'keine Angabe',
  '0',
  // An der Grenze des Schluessels: 20 Ziffern bleiben, 21 und die laengste Eingabe ergeben keinen.
  `0${'3'.repeat(18)}`,
  `0${'3'.repeat(19)}`,
  `+${'3'.repeat(21)}`,
  `0${'3'.repeat(49)}`,
];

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

describe('migration 0047 on an old stock of customer details', () => {
  let client: Client;
  let schema: string;
  let tenantId: string;
  const orderIdOfPhone = new Map<string | null, string>();

  async function asTenant(run: () => Promise<unknown>): Promise<void> {
    await client.query('begin');
    try {
      await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      await run();
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  }

  async function legacyDetails(phone: string | null): Promise<void> {
    const orderId = randomUUID();
    await asTenant(async () => {
      await client.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel, subtotal_cents, total_cents)
         values ($1, $2, $3, 'takeaway', 'received', current_date, 'manual', 0, 0)`,
        [orderId, tenantId, orderId],
      );
      await client.query(
        `insert into order_customer_details (order_id, tenant_id, contact_phone, note)
         values ($1, $2, $3, 'Altzeile (erfunden)')`,
        [orderId, tenantId, phone],
      );
    });
    orderIdOfPhone.set(phone, orderId);
  }

  beforeAll(async () => {
    client = await connectMigrator();
    schema = `mig0047_${randomUUID().slice(0, 8)}`;
    await client.query(`create schema "${schema}"`);
    await client.query(`set search_path to "${schema}"`);
    const files = migrationFiles();
    for (const file of files.filter((f) => f < TARGET)) {
      await inTransaction(client, statementsOf(file, schema));
    }
    const target = files.find((f) => f.startsWith(TARGET));
    if (target === undefined) throw new Error('Migration 0047 fehlt');

    tenantId = randomUUID();
    await asTenant(() =>
      client.query(
        `insert into tenants (id, name, timezone) values ($1, 'Pizzeria Altbestand (erfunden)', 'Europe/Berlin')`,
        [tenantId],
      ),
    );
    for (const phone of [...LEGACY_PHONES, null]) await legacyDetails(phone);

    await inTransaction(client, statementsOf(target, schema));
  });

  afterAll(async () => {
    await client.query(`drop schema if exists "${schema}" cascade`).catch(() => {});
    await closeQuietly(client);
  });

  it('fills the phone key of every old row by the same rule as the core', async () => {
    const keys = new Map<string, string | null>();
    await asTenant(async () => {
      const res = await client.query<{ order_id: string; contact_phone_key: string | null }>(
        `select order_id, contact_phone_key from order_customer_details`,
      );
      for (const row of res.rows) keys.set(row.order_id, row.contact_phone_key);
    });
    for (const phone of LEGACY_PHONES) {
      const orderId = orderIdOfPhone.get(phone);
      expect(keys.get(orderId ?? ''), phone).toBe(phoneKeyOf(phone));
    }
    expect(keys.get(orderIdOfPhone.get(null) ?? '')).toBeNull();
  });

  it('leaves the old rows without a customer entry', async () => {
    await asTenant(async () => {
      const res = await client.query<{ linked: string }>(
        `select count(*)::text as linked from order_customer_details where customer_id is not null`,
      );
      expect(res.rows[0]?.linked).toBe('0');
    });
  });

  it('restores FORCE row level security on the customer details', async () => {
    const res = await client.query<{ relname: string; relforcerowsecurity: boolean }>(
      `select relname, relforcerowsecurity from pg_class
        where relnamespace = $1::regnamespace and relname in ('order_customer_details', 'customers')`,
      [schema],
    );
    expect(Object.fromEntries(res.rows.map((r) => [r.relname, r.relforcerowsecurity]))).toEqual({
      order_customer_details: true,
      customers: true,
    });
  });
});
