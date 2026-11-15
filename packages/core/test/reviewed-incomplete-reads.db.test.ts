import {
  readDayOrders,
  readTodayOrders,
  reviewIncompleteOrders,
  searchOrderIdsByPhoneSuffix,
} from '@fluvo/core';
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
import { insertBrokenDelivery } from './helpers/incomplete-order.js';

// Die Lesewege der Annahme nach „gesehen“ (ADR 0041, Ergänzung 2026-11-10): Eine Bestellung, die der Inhaber als
// gesehen markiert hat, steht weder unter `incomplete` noch in der Liste, auch nicht als Treffer der Suche — sonst
// bliebe „Inhaber verständigen“ stehen oder die Suche meldete einen Treffer ohne Zeile. Eine noch nicht gesehene
// bleibt. Offene Liste und Ausfall-Stand führen nur offene Bestellungen; gesehen werden nur beendete, deshalb stehen
// sie hier nicht. Zwei-Tenant: Was A gesehen hat, blendet bei B nichts aus. Erfundene Testdaten.

const NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Berlin, Geschäftstag 2026-10-06
const TODAY = '2026-10-06';
const LIMIT = 500;
const SUFFIX = '551'; // Ende der erfundenen Rufnummer der kaputten Bestellungen
const deps = fixedDeps(NOW);
const OWNER = 'user:0a11ce00-0000-4000-8000-0000000115c1';

describe('reads of the annahme leave out what the owner reviewed', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function review(tenant: SeededTenant, ids: readonly string[]) {
    return withTenant(tenant.id, (tx) =>
      reviewIncompleteOrders(tx, { order_ids: [...ids], role: 'owner', actor: OWNER }, deps),
    );
  }

  async function shownIds(tenant: SeededTenant) {
    return withTenant(tenant.id, async (tx) => {
      const done = await readTodayOrders(tx, 'done', NOW);
      const day = await readDayOrders(tx, NOW, { limit: LIMIT });
      const search = await searchOrderIdsByPhoneSuffix(tx, NOW, SUFFIX, { limit: LIMIT });
      return {
        doneIncomplete: done.incomplete.map((item) => item.id),
        doneOrders: done.orders.map((order) => order.id),
        dayIncomplete: day.incomplete.map((item) => item.id),
        dayOrders: day.orders.map((order) => order.id),
        searchHits: search.order_ids,
      };
    });
  }

  it('an ended order with an end event: gone from „done“, the day and the search', async () => {
    const tenant = await seedTenant(migrator);
    const reviewed = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    const notYet = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    const before = await shownIds(tenant);
    expect(new Set(before.doneIncomplete)).toEqual(new Set([reviewed, notYet]));
    expect(new Set(before.dayIncomplete)).toEqual(new Set([reviewed, notYet]));
    expect(new Set(before.searchHits)).toEqual(new Set([reviewed, notYet]));

    await review(tenant, [reviewed]);

    expect(await shownIds(tenant)).toEqual({
      doneIncomplete: [notYet],
      doneOrders: [],
      dayIncomplete: [notYet],
      dayOrders: [],
      searchHits: [notYet],
    });
  });

  it('an ended order without an end event: gone from „done“, the day and the search', async () => {
    const tenant = await seedTenant(migrator);
    const reviewed = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_without_event',
      businessDate: TODAY,
    });
    expect((await shownIds(tenant)).doneIncomplete).toEqual([reviewed]);

    await review(tenant, [reviewed]);

    expect(await shownIds(tenant)).toEqual({
      doneIncomplete: [],
      doneOrders: [],
      dayIncomplete: [],
      dayOrders: [],
      searchHits: [],
    });
  });

  it('a new incompletely saved order shows up again for the annahme', async () => {
    const tenant = await seedTenant(migrator);
    const reviewed = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    await review(tenant, [reviewed]);

    const fresh = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });

    const after = await shownIds(tenant);
    expect(after.doneIncomplete).toEqual([fresh]);
    expect(after.dayIncomplete).toEqual([fresh]);
  });

  it('two tenants: what A reviewed hides nothing of B, with the same phone ending', async () => {
    const tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria Zwilling (erfunden)' });
    const tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria Zwilling (erfunden)' });
    const ofA = await insertBrokenDelivery(migrator, tenantA.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    const ofB = await insertBrokenDelivery(migrator, tenantB.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });

    await review(tenantA, [ofA]);

    const asA = await shownIds(tenantA);
    const asB = await shownIds(tenantB);
    expect(asA.dayIncomplete).toEqual([]);
    expect(asB.dayIncomplete).toEqual([ofB]);
    expect(asB.doneIncomplete).toEqual([ofB]);
    expect(asB.searchHits).toEqual([ofB]);
  });
});
