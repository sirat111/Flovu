import { archiveOffer, createOrder, quoteOrder, setOfferActive, updateOffer } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderResult, OrderQuote, UpdateOfferInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  createdOffer,
  favouritesInput,
  OFFER_CHANGED_AT,
  OFFER_OWNER,
  offerOwner,
  pizzaDayInput,
  seedOfferShop,
  type OfferShop,
} from './helpers/offer-shop.js';

// Wirkung der Angebotspflege auf die eine Rechnung (ADR 0065 Punkte 3 bis 5) gegen echtes PostgreSQL als `fluvo_app`:
// Eine neue Bestellung rechnet nach der Aenderung mit dem neuen Stand; eine bestehende Bestellung traegt nur Kopien und
// bleibt nach Aendern, Ausschalten und Entfernen wortgleich (Regel 7). Feste Betraege, Uhr hereingereicht. 2026-11-16
// ist ein Montag (Europe/Berlin, UTC+1). Erfundene Daten.

const TZ = 'Europe/Berlin';
const CUTOFF = '04:00';
const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');

describe('maintaining an offer in the order calculation', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  type Line = { readonly item_id: string; readonly variant_id: string };

  function quote(shop: OfferShop, lines: readonly Line[]): Promise<OrderQuote> {
    return withTenant(shop.tenantId, (tx) =>
      quoteOrder(
        tx,
        { order_type: 'pickup', items: lines.map((l) => ({ ...l, quantity: 1 })) },
        TZ,
        MONDAY_NOON,
        CUTOFF,
      ),
    );
  }

  async function unitPrices(shop: OfferShop, lines: readonly Line[]): Promise<readonly number[]> {
    const q = await quote(shop, lines);
    if (!q.goods.ok) throw new Error(`test: goods rejected (${q.goods.error})`);
    return q.goods.lines.map((line) => line.unit_price_cents);
  }

  async function update(
    shop: OfferShop,
    offerId: string,
    patch: Omit<UpdateOfferInput, 'role' | 'actor' | 'offer_id' | 'idempotency_key'>,
  ): Promise<void> {
    const result = await withTenant(shop.tenantId, (tx) =>
      updateOffer(
        tx,
        {
          ...offerOwner,
          offer_id: offerId,
          ...patch,
          idempotency_key: `offer-update-${randomUUID()}`,
        },
        fixedDeps(OFFER_CHANGED_AT),
      ),
    );
    expect(result).toEqual({ ok: true, changed: true });
  }

  async function switchTo(shop: OfferShop, offerId: string, active: boolean): Promise<void> {
    const result = await withTenant(shop.tenantId, (tx) =>
      setOfferActive(tx, { ...offerOwner, offer_id: offerId, active }, fixedDeps(OFFER_CHANGED_AT)),
    );
    expect(result).toEqual({ ok: true, changed: true });
  }

  async function archive(shop: OfferShop, offerId: string): Promise<void> {
    const result = await withTenant(shop.tenantId, (tx) =>
      archiveOffer(tx, { ...offerOwner, offer_id: offerId }, fixedDeps(OFFER_CHANGED_AT)),
    );
    expect(result).toEqual({ ok: true, changed: true });
  }

  async function ordered(shop: OfferShop, lines: readonly Line[]): Promise<string> {
    const order = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: OFFER_OWNER,
          idempotency_key: `order-${randomUUID()}`,
          items: lines.map((l) => ({ ...l, quantity: 2 })),
        },
        fixedDeps(MONDAY_NOON),
      ),
    );
    if (!order.ok) throw new Error(`test: order not created (${order.error})`);
    return order.order_id;
  }

  // Die Bestellung, wie sie gespeichert ist: Kopf und alle Zeilen als Text.
  async function storedOrder(shop: OfferShop, orderId: string): Promise<string> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ order_row: string; lines: string }>(
        `select (select row_to_json(o)::text from orders o where o.id = $1) as order_row,
                (select json_agg(i order by i.id)::text from order_items i where i.order_id = $1) as lines`,
        [orderId],
      );
      return JSON.stringify(res.rows[0]);
    });
  }

  async function frozenLines(shop: OfferShop, orderId: string) {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{
        unit_price_cents: number;
        line_total_cents: number;
        list_price_cents: number | null;
        offer_id: string | null;
        offer_name_snapshot: string | null;
      }>(
        `select unit_price_cents::int as unit_price_cents, line_total_cents::int as line_total_cents,
                list_price_cents::int as list_price_cents, offer_id, offer_name_snapshot
           from order_items where order_id = $1`,
        [orderId],
      );
      return res.rows;
    });
  }

  it('rates the new price, an exception and its taking back for a new order', async () => {
    const shop = await seedOfferShop(migrator, 'Rechnung Kategorie');
    const offerId = await createdOffer(shop, pizzaDayInput(shop));
    const lines: Line[] = [
      { item_id: shop.margherita, variant_id: shop.margherita28 },
      { item_id: shop.funghi, variant_id: shop.funghi28 },
      { item_id: shop.salami, variant_id: shop.salami28 },
    ];
    expect(await unitPrices(shop, lines)).toEqual([700, 700, 1050]);

    await update(shop, offerId, { price_cents: 650 });
    expect(await unitPrices(shop, lines)).toEqual([650, 650, 1050]);

    await update(shop, offerId, {
      add_excluded_item_ids: [shop.funghi],
      remove_excluded_item_ids: [shop.salami],
    });
    expect(await unitPrices(shop, lines)).toEqual([650, 1000, 650]);

    await update(shop, offerId, { remove_excluded_item_ids: [shop.funghi] });
    expect(await unitPrices(shop, lines)).toEqual([650, 650, 650]);
  });

  it('rates an added dish with the offer and a removed one without it', async () => {
    const shop = await seedOfferShop(migrator, 'Rechnung Liste');
    const offerId = await createdOffer(shop, favouritesInput(shop));
    const lines: Line[] = [
      { item_id: shop.margherita, variant_id: shop.margherita28 },
      { item_id: shop.margherita, variant_id: shop.margherita32 },
      { item_id: shop.penne, variant_id: shop.pennePlain },
    ];
    expect(await unitPrices(shop, lines)).toEqual([800, 1250, 890]);

    await update(shop, offerId, {
      add_items: [
        { item_id: shop.margherita, size_id: shop.s32 },
        { item_id: shop.penne, size_id: null },
      ],
      remove_items: [{ item_id: shop.margherita, size_id: shop.s28 }],
    });
    expect(await unitPrices(shop, lines)).toEqual([950, 800, 800]);
  });

  it('does not apply an offer switched off or removed, and applies it again when switched on', async () => {
    const shop = await seedOfferShop(migrator, 'Rechnung Schalten');
    const offerId = await createdOffer(shop, pizzaDayInput(shop));
    const lines: Line[] = [{ item_id: shop.margherita, variant_id: shop.margherita28 }];
    expect(await unitPrices(shop, lines)).toEqual([700]);
    await switchTo(shop, offerId, false);
    expect(await unitPrices(shop, lines)).toEqual([950]);
    await switchTo(shop, offerId, true);
    expect(await unitPrices(shop, lines)).toEqual([700]);
    await archive(shop, offerId);
    expect(await unitPrices(shop, lines)).toEqual([950]);
  });

  it('leaves an order with the frozen offer word for word after changing, switching off and removing', async () => {
    const shop = await seedOfferShop(migrator, 'Bestellung bleibt');
    const offerId = await createdOffer(shop, pizzaDayInput(shop));
    const orderId = await ordered(shop, [
      { item_id: shop.margherita, variant_id: shop.margherita28 },
    ]);
    expect(await frozenLines(shop, orderId)).toEqual([
      {
        unit_price_cents: 700,
        line_total_cents: 1400,
        list_price_cents: 950,
        offer_id: offerId,
        offer_name_snapshot: 'Pizzatag (erfunden)',
      },
    ]);
    const before = await storedOrder(shop, orderId);

    await update(shop, offerId, {
      name: 'Montagspizza (erfunden)',
      price_cents: 650,
      add_excluded_item_ids: [shop.margherita],
    });
    expect(await storedOrder(shop, orderId)).toBe(before);
    await switchTo(shop, offerId, false);
    expect(await storedOrder(shop, orderId)).toBe(before);
    await archive(shop, offerId);
    expect(await storedOrder(shop, orderId)).toBe(before);
  });
});
