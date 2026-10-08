import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// AP-022, Migration 0005, architect-Entscheidung 1: `orders` ist der veraenderliche Ist-Zustand-Kopf
// (K5). Die Laufzeitrolle darf GENAU die Spalte `status` aendern — spaltenbeschraenktes
// `GRANT UPDATE (status) ON orders`. Alle uebrigen Spalten (order_number, total_cents, business_date,
// order_type) bleiben unveraenderlich; DELETE bleibt verboten. Kein Uebergangs-Trigger (Regel 9),
// die Zustandsmaschine entscheidet im Kern. Rot aus dem richtigen Grund, solange Migration 0005 das
// Spalten-Grant nicht gesetzt hat (heute: KEIN UPDATE auf orders → `status`-Update scheitert 42501).

const APP_ROLE = process.env['FLUVO_APP_USER'] ?? 'fluvo_app';
const UPDATABLE = ['status'] as const;
const NOT_UPDATABLE = ['order_number', 'total_cents', 'business_date', 'order_type'] as const;

async function seedBareOrder(migrator: Client, tenantId: string): Promise<string> {
  const orderId = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into orders
         (id, tenant_id, order_number, order_type, status, business_date, channel,
          subtotal_cents, total_cents)
       values ($1, $2, '1', 'pickup', 'received', current_date, 'manual', 795, 795)`,
      [orderId, tenantId],
    );
  });
  return orderId;
}

describe('orders column-level UPDATE grants (fluvo_app)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function colPriv(column: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_column_privilege($1, 'public.orders', $2, 'UPDATE') as has`,
      [APP_ROLE, column],
    );
    return res.rows[0]?.has ?? false;
  }

  it.each(UPDATABLE)('fluvo_app may UPDATE column %s', async (column) => {
    expect(await colPriv(column)).toBe(true);
  });

  it.each(NOT_UPDATABLE)('fluvo_app may NOT UPDATE column %s', async (column) => {
    expect(await colPriv(column)).toBe(false);
  });

  it('fluvo_app may NOT DELETE from orders', async () => {
    const res = await migrator.query<{ has: boolean }>(
      `select has_table_privilege($1, 'public.orders', 'DELETE') as has`,
      [APP_ROLE],
    );
    expect(res.rows[0]?.has ?? false).toBe(false);
  });
});

describe('orders status is updatable at runtime, other columns are not (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let orderId: string;

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    orderId = await seedBareOrder(migrator, tenant.id);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  it('allows UPDATE of status', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set status = 'delivered' where id = $1`, [orderId]),
      ),
    ).resolves.toBeDefined();
  });

  it('denies UPDATE of total_cents (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set total_cents = 0 where id = $1`, [orderId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies UPDATE of order_number (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set order_number = '999' where id = $1`, [orderId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies UPDATE of business_date (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set business_date = current_date where id = $1`, [orderId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE on orders (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () => app.query(`delete from orders where id = $1`, [orderId])),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
