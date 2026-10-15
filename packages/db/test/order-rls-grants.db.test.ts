import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Laufzeit-Verhalten der Bestell-Belegdaten (fluvo_app): spaltenbeschraenktes UPDATE auf `orders`
// (status ja, order_number nein), kein DELETE. Die reinen Rechte-/RLS-Flag-Pruefungen stehen in
// grants-matrix.db.test.ts und rls-catalogue.db.test.ts.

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
