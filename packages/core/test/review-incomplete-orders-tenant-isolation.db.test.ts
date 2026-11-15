import { readDaySummary, readReviewedIncompleteIds, reviewIncompleteOrders } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedTenant,
  type DbClient,
  type SeededTenant,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  insertBrokenDelivery,
  reviewEventCountOf,
  reviewEventsOf,
} from './helpers/incomplete-order.js';

// Zwei-Tenant auf Befehls- und Abfrageebene: Unter dem Kontext von B ist eine Bestellung von A per RLS unsichtbar,
// „gesehen“ darauf ist `not_found` wie bei einer unbekannten ID, bei A entsteht kein Ereignis und sein Hinweis bleibt.
// Eine fremde ID in einer sonst eigenen Anfrage lässt die ganze Anfrage scheitern. Was B gesehen hat, nennt die
// Abfrage für A nie. Beide Tenants bekommen bewusst dieselben Daten. Erfundene Testdaten.

const NOW = new Date('2026-10-06T10:00:00.000Z');
const TODAY = '2026-10-06';
const deps = fixedDeps(NOW);
const OWNER_A = 'user:0a11ce00-0000-4000-8000-0000000115b1';
const OWNER_B = 'user:0a11ce00-0000-4000-8000-0000000115b2';

describe('reviewIncompleteOrders and readReviewedIncompleteIds honour tenant isolation', () => {
  let migrator: DbClient;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria Gleich (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria Gleich (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function endedBroken(tenant: SeededTenant): Promise<string> {
    return insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
  }

  function review(tenant: SeededTenant, ids: readonly string[], actor: string) {
    return withTenant(tenant.id, (tx) =>
      reviewIncompleteOrders(tx, { order_ids: [...ids], role: 'owner', actor }, deps),
    );
  }

  async function summaryIds(tenant: SeededTenant): Promise<string[]> {
    const summary = await withTenant(tenant.id, (tx) => readDaySummary(tx, NOW));
    return summary.incomplete.orders.map((order) => order.id);
  }

  it("B reviewing an order of A is not found; A's note stays and A gets no event", async () => {
    const ofA = await endedBroken(tenantA);

    expect(await review(tenantB, [ofA], OWNER_B)).toEqual({ ok: false, error: 'not_found' });

    expect(await reviewEventsOf(migrator, tenantA.id, ofA)).toEqual([]);
    expect(await summaryIds(tenantA)).toContain(ofA);

    // Gegenprobe: A markiert die eigene Bestellung.
    expect(await review(tenantA, [ofA], OWNER_A)).toEqual({ ok: true, changed: true });
    expect(await summaryIds(tenantA)).not.toContain(ofA);
  });

  it('a foreign ID among own ones fails the whole request; neither tenant gets an event', async () => {
    const ownA = await endedBroken(tenantA);
    const ofB = await endedBroken(tenantB);
    const beforeA = await reviewEventCountOf(migrator, tenantA.id);
    const beforeB = await reviewEventCountOf(migrator, tenantB.id);

    expect(await review(tenantA, [ownA, ofB], OWNER_A)).toEqual({ ok: false, error: 'not_found' });

    expect(await reviewEventCountOf(migrator, tenantA.id)).toBe(beforeA);
    expect(await reviewEventCountOf(migrator, tenantB.id)).toBe(beforeB);
    expect(await summaryIds(tenantA)).toContain(ownA);
    expect(await summaryIds(tenantB)).toContain(ofB);
  });

  it('what B reviewed is never named for A, and does not hide anything of A', async () => {
    const ofA = await endedBroken(tenantA);
    const ofB = await endedBroken(tenantB);
    await review(tenantB, [ofB], OWNER_B);

    const asA = await withTenant(tenantA.id, (tx) => readReviewedIncompleteIds(tx, [ofA, ofB]));
    const asB = await withTenant(tenantB.id, (tx) => readReviewedIncompleteIds(tx, [ofA, ofB]));

    expect([...asA]).toEqual([]);
    expect([...asB]).toEqual([ofB]);
    expect(await summaryIds(tenantA)).toContain(ofA);
    expect(await summaryIds(tenantB)).not.toContain(ofB);
  });
});
