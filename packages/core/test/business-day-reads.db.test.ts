import {
  advanceOrder,
  cancelOrder,
  countEndReasonsByActor,
  listUnclosedBusinessDays,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedTenant } from '../../db/test/helpers/seed.js';

// AP-024, Plan B6: Kern-Leseabfragen (FA-16-T33/T28, K3-T24/T15, ADR 0023).
//  - `listUnclosedBusinessDays(now)` zeigt vergangene Geschaeftstage OHNE `business_day_closings`-Satz
//    (der Hinweis „<Tag> noch nicht abgeschlossen"; der Betrieb bleibt unbeeintraechtigt — kein
//    automatischer Abschluss). Zwei-Tenant: A sieht nie B.
//  - `countEndReasonsByActor(businessDate)` zaehlt `ended_unpaid`/`cancelled` je Mitarbeiter-ID (actor),
//    ohne Vorab-Freigabe/Warnschwelle.
//
// ROT AUS DEM RICHTIGEN GRUND: beide Lesefunktionen sind Phase-2-Stubs (werfen).

const FIXED_NOW = new Date('2026-10-09T09:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const M1 = 'user:0a11ce00-0000-4000-8000-000000000801';
const M2 = 'user:0a11ce00-0000-4000-8000-000000000802';

describe('business-day read projections', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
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

  it('FA-16-T28/K3-T15: counts ended_unpaid and cancelled per actor for a business date', async () => {
    const tenant = await seedTenant(migrator);
    const day = '2026-10-08';
    // M1: zwei ended_unpaid + ein Storno.
    for (let i = 0; i < 2; i += 1) {
      const orderId = await seedReceivedOrder(tenant.id, day);
      await withTenant(tenant.id, (tx) =>
        advanceOrder(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: M1,
            to: 'ended_unpaid',
            reason: 'nicht_abgeholt',
          },
          deps,
        ),
      );
    }
    const m1Cancel = await seedReceivedOrder(tenant.id, day);
    await withTenant(tenant.id, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: m1Cancel,
          role: 'annahme',
          actor: M1,
          reason: 'kunde_abgesagt',
        },
        deps,
      ),
    );
    // M2: ein Storno.
    const m2Cancel = await seedReceivedOrder(tenant.id, day);
    await withTenant(tenant.id, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: m2Cancel,
          role: 'annahme',
          actor: M2,
          reason: 'fehleingabe',
        },
        deps,
      ),
    );

    const counts = await withTenant(tenant.id, (tx) => countEndReasonsByActor(tx, day));
    const m1 = counts.find((c) => c.actor === M1);
    const m2 = counts.find((c) => c.actor === M2);
    expect(m1).toMatchObject({ ended_unpaid: 2, cancelled: 1 });
    expect(m2).toMatchObject({ ended_unpaid: 0, cancelled: 1 });
  });

  it('two-tenant: countEndReasonsByActor for A never counts B events of the same actor id', async () => {
    const day = '2026-10-08';
    const tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    // Derselbe actor-ID-String in BEIDEN Tenants (nur zur Pruefung der Trennung — erfundene IDs).
    const endBy = async (tenantId: string): Promise<void> => {
      const orderId = await seedReceivedOrder(tenantId, day);
      await withTenant(tenantId, (tx) =>
        advanceOrder(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: M1,
            to: 'ended_unpaid',
            reason: 'nicht_abgeholt',
          },
          deps,
        ),
      );
    };
    await endBy(tenantA.id);
    await endBy(tenantB.id);
    const countsA = await withTenant(tenantA.id, (tx) => countEndReasonsByActor(tx, day));
    const m1A = countsA.find((c) => c.actor === M1);
    // Nur A's eine Beendigung, nicht B's (sonst waere es 2).
    expect(m1A).toMatchObject({ ended_unpaid: 1, cancelled: 0 });
  });
});
