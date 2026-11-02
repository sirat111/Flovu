import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// ADR 0021/0022: Mit dem Fassungsmodell (FA-11, K5) ist der Kopf `orders` die materialisierte
// Projektion der gueltigen Fassung. Dieser Test prueft das tatsaechliche Laufzeit-Verhalten der
// spaltenbeschraenkten UPDATE-Grants (Projektionsspalten aenderbar, Belegspalten/DELETE verboten).
// Die reine Spalten-Grant-Matrix (welche Spalte per has_column_privilege aenderbar ist) steht in
// grants-matrix.db.test.ts.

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

describe('orders projection columns are updatable at runtime, beleg columns are not (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let orderId: string;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    orderId = await seedBareOrder(migrator, tenant.id);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('allows UPDATE of total_cents (projection of the valid revision)', async () => {
    // Zusammen mit subtotal_cents, weil total_cents ohne gesetzten Preis gleich
    // Warenwert plus Gebuehr sein muss (orders_total_cents_computed_ck, ADR 0048).
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set subtotal_cents = 1000, total_cents = 1000 where id = $1`, [
          orderId,
        ]),
      ),
    ).resolves.toBeDefined();
  });

  it('allows UPDATE of order_type (set with the current order type on an amend)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set order_type = 'delivery' where id = $1`, [orderId]),
      ),
    ).resolves.toBeDefined();
  });

  it('allows UPDATE of current_revision', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set current_revision = 2 where id = $1`, [orderId]),
      ),
    ).resolves.toBeDefined();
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

  // Quittieren ist ein Merkmal am Kopf (ADR 0010): fluvo_app darf genau diese Spalte setzen.
  it('allows UPDATE of acknowledged (acknowledgement flag)', async () => {
    await runAsTenant(app, tenant.id, () =>
      app.query(`update orders set acknowledged = true where id = $1`, [orderId]),
    );
    const res = await runAsTenant(migrator, tenant.id, () =>
      migrator.query<{ acknowledged: boolean }>(`select acknowledged from orders where id = $1`, [
        orderId,
      ]),
    );
    expect(res.rows[0]?.acknowledged).toBe(true);
  });

  it('denies UPDATE of channel (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set channel = 'voice' where id = $1`, [orderId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies UPDATE of created_at (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set created_at = now() where id = $1`, [orderId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE on orders (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () => app.query(`delete from orders where id = $1`, [orderId])),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
