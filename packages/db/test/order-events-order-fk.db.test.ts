import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Migration 0005, Q42: Der zusammengesetzte Fremdschluessel
// `order_events (tenant_id, order_id) → orders (tenant_id, id)`. Ein bestellbezogenes Ereignis kann
// NICHT auf eine nicht existierende Bestellung zeigen → 23503. Ereignisse ohne Bestellbezug
// (order_id null) bleiben erlaubt. Fixtures mit bestellbezogenen Ereignissen brauchen deshalb echte
// Bestellungen (`seedOrder`).

describe('order_events -> orders foreign key (composite tenant_id, order_id)', () => {
  let migrator: Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('rejects an order event whose order_id has no matching orders row (SQLSTATE 23503)', async () => {
    await expect(
      runAsTenant(migrator, tenant.id, () =>
        migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, actor)
           values ($1, 1, $2, 'order.delivered', 'system')`,
          [tenant.id, randomUUID()],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('accepts an order event bound to an existing order', async () => {
    const orderId = randomUUID();
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, '1', 'pickup', 'received', current_date, 'manual', 795, 795)`,
        [orderId, tenant.id],
      );
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, actor)
         values ($1, 1, $2, 'order.delivered', 'system')`,
        [tenant.id, orderId],
      );
    });
    const res = await runAsTenant(migrator, tenant.id, async () =>
      migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where order_id = $1`,
        [orderId],
      ),
    );
    expect(Number(res.rows[0]?.n ?? '0')).toBe(1);
  });

  it('still accepts an event without an order_id (order_id null, seq null)', async () => {
    await expect(
      runAsTenant(migrator, tenant.id, () =>
        migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, actor)
           values ($1, null, null, 'consent.recorded', 'system')`,
          [tenant.id],
        ),
      ),
    ).resolves.toBeDefined();
  });
});
