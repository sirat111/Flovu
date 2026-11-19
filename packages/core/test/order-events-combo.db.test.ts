import { amendOrder, readOwnerLog } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  OrderCombosPayloadSchema,
  OwnerLogResponseSchema,
  type AmendOrderItem,
  type AmendOrderResult,
  type ComboChoice,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  choice,
  COMBO_NAME,
  createdOrder,
  eveningItems,
  seedEveningCombo,
  seedMargheritaExtras,
  type MargheritaExtras,
} from './helpers/combo-order.js';
import { OFFER_DESK, seedOfferShop, type OfferShop } from './helpers/offer-shop.js';

// Kombi-Gruppen im Event-Log (ADR 0065 Nachtrag 2026-11-19, ADR 0052): `order.created` und `order.amended` tragen die
// Zahl der Gruppen der Fassung und je Gruppe die Angebots-ID, nie Name oder Betrag. Das Protokoll des Inhabers nennt bei
// einer Aenderung die Kombis mit dem heutigen Namen aus den Stammdaten. Als Laufzeitrolle gegen echtes PostgreSQL; zwei
// Restaurants. Erfundene Werte.

const TUESDAY_NOON = new Date('2026-11-17T11:00:00.000Z');
const RENAMED = 'Abend-Kombi neu (erfunden)';

type EventRow = { type: string; payload: Record<string, unknown> };

describe('combo groups in order events', () => {
  let migrator: DbClient;
  let a: OfferShop;
  let b: OfferShop;
  let comboA: string;
  let extrasA: MargheritaExtras;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedOfferShop(migrator, 'Kombi-Ereignis A');
    b = await seedOfferShop(migrator, 'Kombi-Ereignis B');
    comboA = await seedEveningCombo(migrator, a);
    extrasA = await seedMargheritaExtras(migrator, a);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function eventsOf(shop: OfferShop, orderId: string): Promise<EventRow[]> {
    return runAsTenant(migrator, shop.tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function payloadOf(shop: OfferShop, orderId: string, type: string) {
    const event = (await eventsOf(shop, orderId)).find((row) => row.type === type);
    if (event === undefined) throw new Error(`test: no ${type}`);
    return event.payload;
  }

  function amend(
    orderId: string,
    items: readonly AmendOrderItem[],
    combos: readonly ComboChoice[] = [],
  ): Promise<AmendOrderResult> {
    return withTenant<AmendOrderResult>(a.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: OFFER_DESK,
          idempotency_key: `combo-event-amend-${randomUUID()}`,
          expected_revision: 1,
          items,
          ...(combos.length === 0 ? {} : { combos }),
        },
        fixedDeps(TUESDAY_NOON),
      ),
    );
  }

  const carry = (positionNo: number) => ({ from_position_no: positionNo, quantity: 1 });

  it('writes the count and the offer id of each group into order.created, nothing else of the combo', async () => {
    const items = [...eveningItems(a, extrasA), ...eveningItems(a, extrasA)];
    const orderId = await createdOrder(a, items, [
      choice(comboA, [0, 1, 2, 3]),
      choice(comboA, [4, 5, 6, 7]),
    ]);

    const payload = await payloadOf(a, orderId, 'order.created');

    expect(payload['combo_groups']).toEqual({ count: 2, offer_ids: [comboA, comboA] });
    expect(JSON.stringify(payload)).not.toContain(COMBO_NAME);
    expect(JSON.stringify(payload)).not.toContain('Schinken');
  });

  it('writes no combo into order.created without a chosen combo', async () => {
    const orderId = await createdOrder(a, eveningItems(a, extrasA), []);

    expect((await payloadOf(a, orderId, 'order.created'))['combo_groups']).toEqual({
      count: 0,
      offer_ids: [],
    });
  });

  it('writes the groups of the new revision into order.amended: carried first, then the new choice', async () => {
    const orderId = await createdOrder(a, eveningItems(a, extrasA), [choice(comboA, [0, 1, 2, 3])]);
    const result = await amend(
      orderId,
      [carry(1), carry(2), carry(3), carry(4), ...eveningItems(a, extrasA)],
      [choice(comboA, [4, 5, 6, 7])],
    );
    expect(result).toMatchObject({ ok: true, revision: 2 });

    const payload = await payloadOf(a, orderId, 'order.amended');

    expect(payload['combo_groups']).toEqual({ count: 2, offer_ids: [comboA, comboA] });
    expect(OrderCombosPayloadSchema.safeParse(payload).success).toBe(true);
  });

  it('writes no combo into order.amended when the group is dissolved', async () => {
    const orderId = await createdOrder(a, eveningItems(a, extrasA), [choice(comboA, [0, 1, 2, 3])]);
    const result = await amend(orderId, eveningItems(a, extrasA));
    expect(result).toMatchObject({ ok: true, revision: 2 });

    expect((await payloadOf(a, orderId, 'order.amended'))['combo_groups']).toEqual({
      count: 0,
      offer_ids: [],
    });
  });

  it('owner log: a change names its combos with the name of today; B never sees the change of A', async () => {
    const shop = await seedOfferShop(migrator, 'Kombi-Protokoll');
    const combo = await seedEveningCombo(migrator, shop);
    const extras = await seedMargheritaExtras(migrator, shop);
    const orderId = await createdOrder(shop, eveningItems(shop, extras), [
      choice(combo, [0, 1, 2, 3]),
    ]);
    const result = await withTenant<AmendOrderResult>(shop.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: OFFER_DESK,
          idempotency_key: `combo-log-amend-${randomUUID()}`,
          expected_revision: 1,
          items: [
            carry(1),
            carry(2),
            carry(3),
            carry(4),
            { item_id: shop.cola, variant_id: shop.cola05, quantity: 1 },
          ],
        },
        fixedDeps(TUESDAY_NOON),
      ),
    );
    expect(result).toMatchObject({ ok: true, revision: 2 });
    await runAsTenant(migrator, shop.tenantId, async () => {
      await migrator.query(`update offers set name = $1 where id = $2`, [RENAMED, combo]);
    });

    const log = await withTenant(shop.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));
    const foreign = await withTenant(b.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));

    expect(OwnerLogResponseSchema.safeParse(log.page).success).toBe(true);
    const change = log.page.entries.find((entry) => entry.change.type === 'order.amended')?.change;
    expect(change).toMatchObject({ type: 'order.amended', revision: 2, combos: [RENAMED] });
    const foreignText = JSON.stringify(foreign.page);
    expect(foreignText).not.toContain(orderId);
    expect(foreignText).not.toContain(RENAMED);
    expect(foreignText).not.toContain(combo);
  });
});
