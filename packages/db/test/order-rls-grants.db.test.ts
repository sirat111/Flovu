import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasTablePrivilege } from './helpers/grants.js';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// RLS und Rechte je Bestell-Tabelle (Migration 0002, [FEST 6/7]). Jede Tabelle hat
// ENABLE **und** FORCE ROW LEVEL SECURITY. Die Belegdaten-Tabellen (orders, order_items,
// order_customer_details): `fluvo_app` hat SELECT/INSERT, aber kein tabellenweites UPDATE und kein
// DELETE (spaltenbeschraenkte UPDATE-Grants auf `orders` siehe unten). `order_counters` braucht
// zusaetzlich UPDATE (Bestellnummern-Zaehler, UPDATE … RETURNING je Tenant), aber kein DELETE.

const ALL_TABLES = ['orders', 'order_items', 'order_customer_details', 'order_counters'] as const;
const APPEND_ONLY = ['orders', 'order_items', 'order_customer_details'] as const;

describe('order tables RLS and grants (fluvo_app)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it.each(ALL_TABLES)('table %s has RLS enabled and forced', async (table) => {
    const res = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relrowsecurity, relforcerowsecurity
         from pg_class
        where relname = $1 and relnamespace = 'public'::regnamespace`,
      [table],
    );
    const row = res.rows[0];
    expect(row).toBeDefined();
    expect(row?.relrowsecurity).toBe(true);
    expect(row?.relforcerowsecurity).toBe(true);
  });

  function priv(table: string, privilege: string): Promise<boolean> {
    return hasTablePrivilege(migrator, table, privilege);
  }

  it.each(APPEND_ONLY)(
    'grants fluvo_app SELECT/INSERT but never UPDATE/DELETE on append-only %s',
    async (table) => {
      expect(await priv(table, 'SELECT')).toBe(true);
      expect(await priv(table, 'INSERT')).toBe(true);
      expect(await priv(table, 'UPDATE')).toBe(false);
      expect(await priv(table, 'DELETE')).toBe(false);
    },
  );

  it('grants fluvo_app SELECT/INSERT/UPDATE on order_counters but never DELETE', async () => {
    expect(await priv('order_counters', 'SELECT')).toBe(true);
    expect(await priv('order_counters', 'INSERT')).toBe(true);
    expect(await priv('order_counters', 'UPDATE')).toBe(true);
    expect(await priv('order_counters', 'DELETE')).toBe(false);
  });
});

describe('order belegdaten are append-only at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  // ADR 0021/0022: `orders` ist der veraenderliche Ist-Zustand-Kopf — die Laufzeitrolle darf `status`
  // und die Projektionsspalten der gueltigen Fassung aendern (total_cents, order_type, …). Die echten
  // Belegspalten (order_number, business_date, …) bleiben verboten; als Beleg-Beispiel hier
  // `order_number`. Die feinkoernige Spalten-Matrix prueft order-status-update-grants.db.test.ts.
  it('allows UPDATE of status but denies UPDATE of a beleg column (order_number) on orders at runtime', async () => {
    const orderId = randomUUID();
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, '1', 'pickup', 'received', current_date, 'manual', 795, 795)`,
        [orderId, tenant.id],
      );
    });
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set status = 'delivered' where id = $1`, [orderId]),
      ),
    ).resolves.toBeDefined();
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set order_number = '999' where id = $1`, [orderId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE on orders at runtime (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`delete from orders where tenant_id = $1`, [tenant.id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
