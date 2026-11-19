import { amendOrder, readOrderDetail } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { OrderDetailSchema, type AmendOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  choice,
  COMBO_NAME,
  COMBO_PRICE,
  createdOrder,
  eveningItems,
  LIST,
  LIST_SUM,
  SHARES,
  seedEveningCombo,
  seedMargheritaExtras,
  type MargheritaExtras,
} from './helpers/combo-order.js';
import { OFFER_DESK, seedOfferShop, type OfferShop } from './helpers/offer-shop.js';

// Kombi-Gruppen im Bestelldetail (Annahme, Inhaber, Heute und Bon lesen dasselbe Detail; ADR 0065, Nachtrag
// 2026-11-19): Die Gruppe der aktuellen Fassung steht eingefroren mit Name, Angebot, Kombipreis, Summe der Kartenpreise
// und ihren Positionen samt Anteil und Kartenpreis; inklusive Belaege tragen ihr Kennzeichen. Ohne Kombi ist die Liste
// leer. Passt eine gespeicherte Gruppe nicht zu ihren Zeilen, bricht das Detail laut ab, ohne Inhalte zu nennen. Als
// Laufzeitrolle gegen echtes PostgreSQL; zwei Restaurants. Erfundene Werte.

const TUESDAY_NOON = new Date('2026-11-17T11:00:00.000Z');

describe('readOrderDetail with combo groups', () => {
  let migrator: DbClient;
  let a: OfferShop;
  let b: OfferShop;
  let comboA: string;
  let comboB: string;
  let extrasA: MargheritaExtras;
  let extrasB: MargheritaExtras;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedOfferShop(migrator, 'Kombi-Detail A');
    b = await seedOfferShop(migrator, 'Kombi-Detail B');
    comboA = await seedEveningCombo(migrator, a);
    comboB = await seedEveningCombo(migrator, b, 'Kombi von B (erfunden)');
    extrasA = await seedMargheritaExtras(migrator, a);
    extrasB = await seedMargheritaExtras(migrator, b);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function detailOf(shop: OfferShop, orderId: string) {
    const read = await withTenant(shop.tenantId, (tx) => readOrderDetail(tx, orderId));
    if (!read.ok) throw new Error('test: detail not readable');
    return read.detail;
  }

  const groupOf = (offerId: string, positionNos: readonly number[], name = COMBO_NAME) => ({
    group_no: 1,
    offer_id: offerId,
    name,
    combo_price_cents: COMBO_PRICE,
    list_price_sum_cents: LIST_SUM,
    positions: positionNos.map((positionNo, index) => ({
      position_no: positionNo,
      share_cents: SHARES[index],
      list_price_cents: LIST[index],
      // Nur die Margherita traegt etwas obendrauf: extra Kaese zu 1,20.
      on_top_cents: index === 0 ? 120 : 0,
    })),
  });

  it('names the frozen group with its positions, shares and menu prices', async () => {
    const orderId = await createdOrder(a, eveningItems(a, extrasA), [choice(comboA, [0, 1, 2, 3])]);

    const detail = await detailOf(a, orderId);

    expect(detail.combo_groups).toEqual([groupOf(comboA, [1, 2, 3, 4])]);
    expect(detail.positions.map((position) => position.unit_price_cents)).toEqual([...SHARES]);
    expect(detail.positions.map((position) => position.offer)).toEqual([null, null, null, null]);
    expect(detail.subtotal_cents).toBe(COMBO_PRICE + 120);
    expect(OrderDetailSchema.safeParse(detail).success).toBe(true);
  });

  it('marks the included toppings and keeps the extra on top, in the order of the menu', async () => {
    const orderId = await createdOrder(a, eveningItems(a, extrasA), [choice(comboA, [0, 1, 2, 3])]);

    const [margherita] = (await detailOf(a, orderId)).positions;

    expect(margherita?.options).toEqual([
      { name: 'Schinken', surcharge_cents: 0, included: true },
      { name: 'Pilze', surcharge_cents: 0, included: true },
      { name: 'extra Käse', surcharge_cents: 120 },
    ]);
    expect(margherita?.line_total_cents).toBe(SHARES[0] + 120);
  });

  it('reads an empty list for an order without combo', async () => {
    const orderId = await createdOrder(a, eveningItems(a, extrasA), []);

    const detail = await detailOf(a, orderId);

    expect(detail.combo_groups).toEqual([]);
    expect(detail.positions[0]?.options.some((option) => option.included === true)).toBe(false);
  });

  it('reads the group of the current revision after it was carried behind a new position', async () => {
    const orderId = await createdOrder(a, eveningItems(a, extrasA), [choice(comboA, [0, 1, 2, 3])]);
    const carry = (positionNo: number) => ({ from_position_no: positionNo, quantity: 1 });
    const amended = await withTenant<AmendOrderResult>(a.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: OFFER_DESK,
          idempotency_key: `combo-detail-amend-${randomUUID()}`,
          expected_revision: 1,
          items: [
            { item_id: a.cola, variant_id: a.cola05, quantity: 2 },
            carry(1),
            carry(2),
            carry(3),
            carry(4),
          ],
        },
        fixedDeps(TUESDAY_NOON),
      ),
    );
    expect(amended).toMatchObject({ ok: true, revision: 2 });

    const detail = await detailOf(a, orderId);

    expect(detail.current_revision).toBe(2);
    expect(detail.combo_groups).toEqual([groupOf(comboA, [2, 3, 4, 5])]);
    expect(OrderDetailSchema.safeParse(detail).success).toBe(true);
  });

  it('two-tenant: B reads its own group only and never the order of A', async () => {
    const ofA = await createdOrder(a, eveningItems(a, extrasA), [choice(comboA, [0, 1, 2, 3])]);
    const ofB = await createdOrder(b, eveningItems(b, extrasB), [choice(comboB, [0, 1, 2, 3])]);

    const foreign = await withTenant(b.tenantId, (tx) => readOrderDetail(tx, ofA));
    const own = await detailOf(b, ofB);

    expect(foreign).toEqual({ ok: false, reason: 'not_found' });
    expect(own.combo_groups).toEqual([groupOf(comboB, [1, 2, 3, 4], 'Kombi von B (erfunden)')]);
    expect(JSON.stringify(own)).not.toContain(COMBO_NAME);
  });

  it('breaks loudly, naming no content, when a stored group does not match its lines', async () => {
    const orderId = await createdOrder(a, eveningItems(a, extrasA), [choice(comboA, [0, 1, 2, 3])]);
    // Eine zweite Gruppe ohne Zeilen: Die Datenbank laesst sie zu (kein Trigger, Migration 0046), der Kern nicht.
    await runAsTenant(migrator, a.tenantId, async () => {
      await migrator.query(
        `insert into order_combo_groups
           (id, tenant_id, order_id, revision, group_no, offer_id, offer_name_snapshot, combo_price_cents,
            list_price_sum_cents)
         values ($1, $2, $3, 1, 2, $4, $5, 2800, 3190)`,
        [randomUUID(), a.tenantId, orderId, comboA, COMBO_NAME],
      );
    });

    const read = withTenant(a.tenantId, (tx) => readOrderDetail(tx, orderId));

    await expect(read).rejects.toThrow('order revision: combo groups inconsistent (invariant)');
    const error = await read.catch((caught: unknown) => caught);
    const message = error instanceof Error ? error.message : '';
    expect(message).not.toContain(COMBO_NAME);
    expect(message).not.toContain(comboA);
  });
});
