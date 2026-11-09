import { listUnclosedBusinessDays } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
} from '@fluvo/db/testing';

// Kern-Leseabfrage (FA-16-T33, K3-T24, ADR 0023): `listUnclosedBusinessDays(now)` zeigt vergangene Geschaeftstage
// OHNE `business_day_closings`-Satz (der Hinweis „<Tag> noch nicht abgeschlossen"; der Betrieb bleibt
// unbeeintraechtigt — kein automatischer Abschluss). Zwei-Tenant: A sieht nie B. Die Zaehlung je Person (FA-16-T28)
// pruefen die Tests von `readBusinessDayClosing`.

const FIXED_NOW = new Date('2026-10-09T09:00:00.000Z');

describe('business-day read projections', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedReceivedOrder(tenantId: string, businessDate: string): Promise<string> {
    const orderId = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'received', $4::date, 'manual', 795, 795)`,
        [orderId, tenantId, orderId, businessDate],
      );
    });
    return orderId;
  }

  async function seedClosing(tenantId: string, businessDate: string): Promise<void> {
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
         values ($1, $2, $3::date, $4, now())`,
        [randomUUID(), tenantId, businessDate, randomUUID()],
      );
    });
  }

  it('FA-16-T33/K3-T24: lists a past business day without a closing (the forgotten-close hint)', async () => {
    const tenant = await seedTenant(migrator);
    await seedReceivedOrder(tenant.id, '2026-10-06'); // offener Vortag, kein Abschluss
    await seedReceivedOrder(tenant.id, '2026-10-07');
    await seedClosing(tenant.id, '2026-10-07'); // dieser Tag ist abgeschlossen
    const unclosed = await withTenant(tenant.id, (tx) => listUnclosedBusinessDays(tx, FIXED_NOW));
    const dates = unclosed.map((d) => d.business_date);
    expect(dates).toContain('2026-10-06');
    expect(dates).not.toContain('2026-10-07');
  });

  it('a tenant never sees another tenant unclosed days (two-tenant)', async () => {
    const tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    await seedReceivedOrder(tenantA.id, '2026-10-05');
    const bUnclosed = await withTenant(tenantB.id, (tx) => listUnclosedBusinessDays(tx, FIXED_NOW));
    expect(bUnclosed.map((d) => d.business_date)).not.toContain('2026-10-05');
  });
});
