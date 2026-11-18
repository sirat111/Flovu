import { previewOrder, quoteOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  OrderPreviewResponseSchema,
  OrderQuoteDraftSchema,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  orderTableCounts,
  POSTAL,
  seedQuoteFixture,
  type QuoteFixture,
} from './helpers/quote-fixture.js';

// Gesamtpreis von Hand in der Vorschau (ADR 0048 §3, §7): Die Vorschau urteilt mit demselben Urteil
// wie `createOrder` — der gesetzte Preis kommt nach allen Pruefungen der berechneten Rechnung, hebt
// keine Ablehnung auf und loest keine aus; ueber der Summengrenze ist er eine Ablehnung im Urteil
// (`manual_total_exceeds_limit`), kein Wurf. Die Rechnung selbst bleibt unberuehrt (`charge` traegt
// die berechnete Summe als `computed_total_cents`); daneben steht `manual_total` mit zahlbarem und
// berechnetem Betrag, oder `null`. Gelesen wird ueber `withTenant` mit der Laufzeitrolle `fluvo_app`.

// Hoechster gesetzter Betrag, den die Summengrenze erlaubt (10.000 €).
const LIMIT_CENTS = 1_000_000;

describe('previewOrder — a manually set total', () => {
  let migrator: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedQuoteFixture(migrator, 'Vorschau Preis von Hand A');
    b = await seedQuoteFixture(migrator, 'Vorschau Preis von Hand B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Der Entwurf geht durch das Schema der Route, wie ihn die Route an den Kern reicht.
  function draft(body: Record<string, unknown>): OrderQuoteDraft {
    return OrderQuoteDraftSchema.parse(body);
  }

  // Eine Pizza zu 1200 Cent zum Abholen.
  function pickup(f: QuoteFixture, manualTotalCents?: number): Record<string, unknown> {
    return {
      order_type: 'pickup',
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 }],
      ...(manualTotalCents === undefined ? {} : { manual_total_cents: manualTotalCents }),
    };
  }

  // Zwei Pizzen (2400 Cent) in die Zone Mitte, Gebuehr 250 → berechnet 2650.
  function delivery(f: QuoteFixture, manualTotalCents?: number): Record<string, unknown> {
    return {
      order_type: 'delivery',
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }],
      delivery_address: { postal_code: POSTAL.centre },
      ...(manualTotalCents === undefined ? {} : { manual_total_cents: manualTotalCents }),
    };
  }

  function preview(f: QuoteFixture, body: Record<string, unknown>) {
    return withTenant(f.tenantId, (tx) => previewOrder(tx, draft(body), TUESDAY_NOON_BERLIN));
  }

  it('without a set total: manual_total is null and the charge carries the computed total', async () => {
    const result = await preview(a, pickup(a));
    expect(result).toMatchObject({
      quote: { charge: { kind: 'collect', computed_total_cents: 1200 } },
      verdict: { ok: true },
      manual_total: null,
    });
    expect(OrderPreviewResponseSchema.safeParse(result).success).toBe(true);
  });

  it('pickup with a set total: payable and computed total, verdict ok', async () => {
    const result = await preview(a, pickup(a, 1000));
    expect(result).toMatchObject({
      quote: { charge: { kind: 'collect', computed_total_cents: 1200 } },
      verdict: { ok: true },
      manual_total: { total_cents: 1000, computed_total_cents: 1200 },
    });
    expect(OrderPreviewResponseSchema.safeParse(result).success).toBe(true);
  });

  it('delivery with a set total: the fee stays in the computed total, the set total includes it', async () => {
    const result = await preview(a, delivery(a, 2000));
    expect(result).toMatchObject({
      quote: {
        delivery: { ok: true, terms: { delivery_fee_cents: 250 } },
        goods: { ok: true, subtotal_cents: 2400 },
        charge: { kind: 'delivery', computed_total_cents: 2650, minimum_order_shortfall_cents: 0 },
      },
      verdict: { ok: true },
      manual_total: { total_cents: 2000, computed_total_cents: 2650 },
    });
    expect(OrderPreviewResponseSchema.safeParse(result).success).toBe(true);
  });

  it('allows 0 cents and a set total below the delivery fee', async () => {
    expect(await preview(a, delivery(a, 0))).toMatchObject({
      verdict: { ok: true },
      manual_total: { total_cents: 0, computed_total_cents: 2650 },
    });
    expect(await preview(a, delivery(a, 100))).toMatchObject({
      verdict: { ok: true },
      manual_total: { total_cents: 100, computed_total_cents: 2650 },
    });
  });

  it('allows a set total above the computed total', async () => {
    expect(await preview(a, pickup(a, 1500))).toMatchObject({
      verdict: { ok: true },
      manual_total: { total_cents: 1500, computed_total_cents: 1200 },
    });
  });

  it('a set total equal to the computed total is no exception: manual_total is null', async () => {
    const result = await preview(a, pickup(a, 1200));
    expect(result).toMatchObject({ verdict: { ok: true }, manual_total: null });
  });

  it('the set total leaves the quote untouched: same quote as quoteOrder', async () => {
    const body = delivery(a, 2000);
    const result = await preview(a, body);
    const quote = await withTenant(a.tenantId, (tx) =>
      quoteOrder(tx, draft(delivery(a)), 'Europe/Berlin', TUESDAY_NOON_BERLIN, '04:00'),
    );
    expect(result.quote).toEqual(quote);
  });

  it('a set total exactly at the limit is accepted', async () => {
    expect(await preview(a, pickup(a, LIMIT_CENTS))).toMatchObject({
      verdict: { ok: true },
      manual_total: { total_cents: LIMIT_CENTS, computed_total_cents: 1200 },
    });
  });

  it('a set total above the limit is a rejection in the verdict, not a throw', async () => {
    const result = await preview(a, pickup(a, LIMIT_CENTS + 1));
    expect(result).toMatchObject({
      quote: { charge: { kind: 'collect', computed_total_cents: 1200 } },
      verdict: { ok: false, error: 'manual_total_exceeds_limit' },
      manual_total: null,
    });
    expect(OrderPreviewResponseSchema.safeParse(result).success).toBe(true);
  });

  it('a set total does not lift the minimum order value', async () => {
    const result = await preview(a, {
      order_type: 'delivery',
      items: [{ item_id: a.small.itemId, variant_id: a.small.variantId, quantity: 1 }],
      delivery_address: { postal_code: POSTAL.centre },
      manual_total_cents: 2000,
    });
    expect(result.verdict).toEqual({ ok: false, error: 'below_minimum_order' });
    expect(OrderPreviewResponseSchema.safeParse(result).success).toBe(true);
  });

  it('a set total does not lift the limits of the computed total', async () => {
    const result = await preview(a, {
      order_type: 'pickup',
      items: [{ item_id: a.overUnit.itemId, variant_id: a.overUnit.variantId, quantity: 1 }],
      manual_total_cents: 1000,
    });
    expect(result.verdict).toEqual({ ok: false, error: 'invalid_input' });
    expect(OrderPreviewResponseSchema.safeParse(result).success).toBe(true);
  });

  it('the order of the rejections stays: over the limits wins over a set total above the limit', async () => {
    const result = await preview(a, {
      order_type: 'pickup',
      items: [{ item_id: a.overUnit.itemId, variant_id: a.overUnit.variantId, quantity: 1 }],
      manual_total_cents: LIMIT_CENTS + 1,
    });
    expect(result.verdict).toEqual({ ok: false, error: 'invalid_input' });
  });

  it('with a set total the preview still writes nothing', async () => {
    const before = await orderTableCounts(migrator, a.tenantId);
    await preview(a, delivery(a, 2000));
    await preview(a, pickup(a, LIMIT_CENTS + 1));
    expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
  });

  describe('two tenants', () => {
    it('each tenant sees its own computed total next to its set total', async () => {
      expect(await preview(a, pickup(a, 1000))).toMatchObject({
        verdict: { ok: true },
        manual_total: { total_cents: 1000, computed_total_cents: 1200 },
      });
      expect(await preview(b, pickup(b, 900))).toMatchObject({
        verdict: { ok: true },
        manual_total: { total_cents: 900, computed_total_cents: 1200 },
      });
    });

    it('with the items of A, B gets not_found and no manual total; nothing written at A or B', async () => {
      const aBefore = await orderTableCounts(migrator, a.tenantId);
      const bBefore = await orderTableCounts(migrator, b.tenantId);

      const result = await preview(b, pickup(a, 1000));
      expect(result).toMatchObject({
        quote: { goods: { ok: false, error: 'not_found' }, charge: null },
        verdict: { ok: false, error: 'not_found' },
        manual_total: null,
      });

      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(aBefore);
      expect(await orderTableCounts(migrator, b.tenantId)).toEqual(bBefore);
    });
  });
});
