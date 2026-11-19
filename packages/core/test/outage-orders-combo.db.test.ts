import { readOutageOrders } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { OutageOrderSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  choice,
  COMBO_NAME,
  createdOrder,
  eveningItems,
  MONDAY_NOON,
  seedEveningCombo,
  seedMargheritaExtras,
  type MargheritaExtras,
} from './helpers/combo-order.js';
import { seedOfferShop, type OfferShop } from './helpers/offer-shop.js';

// Kombi-Gruppen im Lese-Stand für den Internetausfall (ADR 0013, ADR 0065 Nachtrag 2026-11-19): Die Küche liest ohne
// Netz, welche Gerichte zu welcher Kombi gehören und welche Beläge darin inklusive sind — nur Name und Zuordnung, keine
// Beträge. Leer ohne Kombi. Als Laufzeitrolle gegen echtes PostgreSQL; zwei Restaurants. Erfundene Werte.

describe('readOutageOrders with combo groups', () => {
  let migrator: DbClient;
  let a: OfferShop;
  let b: OfferShop;
  let comboA: string;
  let extrasA: MargheritaExtras;
  let extrasB: MargheritaExtras;
  let comboB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedOfferShop(migrator, 'Kombi-Notbetrieb A');
    b = await seedOfferShop(migrator, 'Kombi-Notbetrieb B');
    comboA = await seedEveningCombo(migrator, a);
    comboB = await seedEveningCombo(migrator, b, 'Kombi von B (erfunden)');
    extrasA = await seedMargheritaExtras(migrator, a);
    extrasB = await seedMargheritaExtras(migrator, b);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function snapshotOf(shop: OfferShop) {
    return withTenant(shop.tenantId, (tx) => readOutageOrders(tx, MONDAY_NOON, { limit: 50 }));
  }

  it('names the group and its positions and marks the included toppings, without amounts', async () => {
    const withCombo = await createdOrder(a, eveningItems(a, extrasA), [
      choice(comboA, [0, 1, 2, 3]),
    ]);
    const without = await createdOrder(a, eveningItems(a, extrasA), []);

    const page = await snapshotOf(a);
    const combo = page.orders.find((order) => order.id === withCombo);
    const plain = page.orders.find((order) => order.id === without);

    expect(page.incomplete).toEqual([]);
    expect(combo?.combo_groups).toEqual([
      { group_no: 1, name: COMBO_NAME, position_nos: [1, 2, 3, 4] },
    ]);
    expect(combo?.positions[0]).toMatchObject({
      extras: ['Schinken', 'Pilze', 'extra Käse'],
      included_extras: ['Schinken', 'Pilze'],
    });
    expect(combo?.positions.slice(1).map((position) => position.included_extras)).toEqual([
      [],
      [],
      [],
    ]);
    expect(plain?.combo_groups).toEqual([]);
    expect(plain?.positions[0]?.included_extras).toEqual([]);
    expect(OutageOrderSchema.safeParse(combo).success).toBe(true);
    expect(JSON.stringify(combo?.combo_groups)).not.toMatch(/cents|offer_id/);
  });

  it('two-tenant: B reads its own group only and never an order of A', async () => {
    const ofA = await createdOrder(a, eveningItems(a, extrasA), [choice(comboA, [0, 1, 2, 3])]);
    const ofB = await createdOrder(b, eveningItems(b, extrasB), [choice(comboB, [0, 1, 2, 3])]);

    const page = await snapshotOf(b);

    expect(page.orders.map((order) => order.id)).not.toContain(ofA);
    expect(page.orders.find((order) => order.id === ofB)?.combo_groups).toEqual([
      { group_no: 1, name: 'Kombi von B (erfunden)', position_nos: [1, 2, 3, 4] },
    ]);
    expect(JSON.stringify(page)).not.toContain(COMBO_NAME);
  });
});
