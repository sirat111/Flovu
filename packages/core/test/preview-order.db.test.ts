import { previewOrder, quoteOrder } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  setRequireNameTakeaway,
  type DbClient,
} from '@fluvo/db/testing';
import { OrderPreviewResponseSchema, type OrderPreviewResponse } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  orderTableCounts,
  POSTAL,
  seedQuoteFixture,
  type QuoteFixture,
} from './helpers/quote-fixture.js';

// Vorschau einer Bestellung fuer die Annahme: dieselbe Rechnung wie `createOrder`, das Urteil nur als
// ok oder Fehlercode. Die Zeitzone kommt aus dem Tenant, die Uhr wird hereingereicht; die Vorschau
// laeuft in einer Nur-Lese-Transaktion, in der PostgreSQL jeden Schreibversuch ablehnt. Daneben meldet
// sie, ob fuer die Bestellart ein Name erwartet wird — Hinweis fuer die Oberflaeche, keine Sperre (Q62);
// die Regel und die Einstellung des Tenants liest nur der Server.

describe('previewOrder — quote and verdict for the preview', () => {
  let migrator: DbClient;
  let berlin: QuoteFixture;
  let newYork: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    berlin = await seedQuoteFixture(migrator, 'Vorschau Berlin');
    // Dieselben Oeffnungszeiten (Di 11–22 Ortszeit); um 12:00 Berlin ist es in New York 06:00.
    newYork = await seedQuoteFixture(migrator, 'Vorschau New York', 'America/New_York');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function draftFor(f: QuoteFixture, itemCount = 2) {
    return {
      order_type: 'delivery',
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: itemCount }],
      delivery_address: { postal_code: POSTAL.centre },
    } as const;
  }

  it('returns the same quote as quoteOrder and an ok verdict without the frozen order', async () => {
    const draft = draftFor(berlin);
    const preview = await withTenant(berlin.tenantId, (tx) =>
      previewOrder(tx, draft, TUESDAY_NOON_BERLIN),
    );
    const quote = await withTenant(berlin.tenantId, (tx) =>
      quoteOrder(tx, draft, 'Europe/Berlin', TUESDAY_NOON_BERLIN, '04:00'),
    );
    expect(preview).toEqual({
      quote,
      verdict: { ok: true },
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: expect.anything(),
      manual_total: null,
    });
  });

  it('judges a rejection as its code only', async () => {
    const preview = await withTenant(berlin.tenantId, (tx) =>
      previewOrder(tx, draftFor(berlin, 1), TUESDAY_NOON_BERLIN),
    );
    expect(preview.verdict).toEqual({ ok: false, error: 'below_minimum_order' });
  });

  describe('delivery without a place', () => {
    const noPlace = (f: QuoteFixture, item: 'pizza' | 'soldOut' = 'pizza') =>
      ({
        order_type: 'delivery',
        items: [{ item_id: f[item].itemId, variant_id: f[item].variantId, quantity: 1 }],
      }) as const;

    it('calls priced goods incomplete and fits the response schema', async () => {
      const preview = await withTenant(berlin.tenantId, (tx) =>
        previewOrder(tx, noPlace(berlin), TUESDAY_NOON_BERLIN),
      );
      expect(preview).toMatchObject({
        quote: { delivery: { awaiting_place: true }, goods: { ok: true, subtotal_cents: 1200 } },
        verdict: { ok: false, incomplete: 'delivery_place_missing' },
        contact_name_expected: true,
        combo_suggestions: [],
        chosen_combos: { ok: true, groups: [] },
        time: expect.anything(),
        manual_total: null,
      });
      expect(OrderPreviewResponseSchema.safeParse(preview).success).toBe(true);
    });

    it('reports a rejected position with its code', async () => {
      const preview = await withTenant(berlin.tenantId, (tx) =>
        previewOrder(tx, noPlace(berlin, 'soldOut'), TUESDAY_NOON_BERLIN),
      );
      expect(preview.verdict).toEqual({ ok: false, error: 'item_unavailable' });
      expect(preview.quote).toMatchObject({
        delivery: { awaiting_place: true },
        goods: { ok: false, error: 'item_unavailable', item_index: 0 },
        charge: null,
      });
      expect(OrderPreviewResponseSchema.safeParse(preview).success).toBe(true);
    });

    it('takes no manual total without a place: there is no charge to set it against', async () => {
      const preview = await withTenant(berlin.tenantId, (tx) =>
        previewOrder(tx, { ...noPlace(berlin), manual_total_cents: 900 }, TUESDAY_NOON_BERLIN),
      );
      expect(preview.verdict).toEqual({ ok: false, incomplete: 'delivery_place_missing' });
      expect(preview.manual_total).toBeNull();
    });

    it('runs read-only: a write in the same transaction is rejected', async () => {
      const before = await orderTableCounts(migrator, berlin.tenantId);
      await expect(
        withTenant(berlin.tenantId, async (tx) => {
          await previewOrder(tx, noPlace(berlin), TUESDAY_NOON_BERLIN);
          await tx.execute(sql`insert into order_counters (tenant_id) values (${berlin.tenantId})`);
        }),
      ).rejects.toMatchObject({ cause: { code: '25006' } });
      expect(await orderTableCounts(migrator, berlin.tenantId)).toEqual(before);
    });
  });

  it('takes the timezone from the tenant, never from the caller', async () => {
    const preview = await withTenant(newYork.tenantId, (tx) =>
      previewOrder(tx, draftFor(newYork), TUESDAY_NOON_BERLIN),
    );
    expect(preview.verdict).toEqual({ ok: false, error: 'closed' });
  });

  it('runs read-only: a write in the same transaction is rejected', async () => {
    const before = await orderTableCounts(migrator, berlin.tenantId);
    await expect(
      withTenant(berlin.tenantId, async (tx) => {
        await previewOrder(tx, draftFor(berlin), TUESDAY_NOON_BERLIN);
        await tx.execute(sql`insert into order_counters (tenant_id) values (${berlin.tenantId})`);
      }),
    ).rejects.toMatchObject({ cause: { code: '25006' } });
    expect(await orderTableCounts(migrator, berlin.tenantId)).toEqual(before);
  });

  it('fits the response schema of the preview route', async () => {
    const preview = await withTenant(berlin.tenantId, (tx) =>
      previewOrder(tx, draftFor(berlin), TUESDAY_NOON_BERLIN),
    );
    // Typpruefung: die Kern-Form ist der Antwort-Form zuweisbar.
    const typed: OrderPreviewResponse = preview;
    expect(OrderPreviewResponseSchema.safeParse(typed).success).toBe(true);
  });

  describe('contact name hint', () => {
    function collectDraft(f: QuoteFixture, orderType: 'pickup' | 'takeaway') {
      return {
        order_type: orderType,
        items: [{ item_id: f.drink.itemId, variant_id: f.drink.variantId, quantity: 1 }],
      } as const;
    }

    it('expects a name for delivery and pickup, not for takeaway with the default setting', async () => {
      const f = await seedQuoteFixture(migrator, 'Vorschau Name Standard');
      const hint = (draft: Parameters<typeof previewOrder>[1]) =>
        withTenant(f.tenantId, (tx) => previewOrder(tx, draft, TUESDAY_NOON_BERLIN)).then(
          (p) => p.contact_name_expected,
        );
      expect(await hint(draftFor(f))).toBe(true);
      expect(await hint(collectDraft(f, 'pickup'))).toBe(true);
      expect(await hint(collectDraft(f, 'takeaway'))).toBe(false);
    });

    it('expects a name for takeaway when the tenant requires it', async () => {
      const f = await seedQuoteFixture(migrator, 'Vorschau Name Pflicht');
      await setRequireNameTakeaway(migrator, f.tenantId, true);
      const preview = await withTenant(f.tenantId, (tx) =>
        previewOrder(tx, collectDraft(f, 'takeaway'), TUESDAY_NOON_BERLIN),
      );
      expect(preview.contact_name_expected).toBe(true);
      // Nur ein Hinweis: das Urteil bleibt ok.
      expect(preview.verdict).toEqual({ ok: true });
    });

    it('reads the setting of its own tenant only', async () => {
      const strict = await seedQuoteFixture(migrator, 'Vorschau Name A');
      const relaxed = await seedQuoteFixture(migrator, 'Vorschau Name B');
      await setRequireNameTakeaway(migrator, strict.tenantId, true);
      await setRequireNameTakeaway(migrator, relaxed.tenantId, false);
      const strictPreview = await withTenant(strict.tenantId, (tx) =>
        previewOrder(tx, collectDraft(strict, 'takeaway'), TUESDAY_NOON_BERLIN),
      );
      const relaxedPreview = await withTenant(relaxed.tenantId, (tx) =>
        previewOrder(tx, collectDraft(relaxed, 'takeaway'), TUESDAY_NOON_BERLIN),
      );
      expect(strictPreview.contact_name_expected).toBe(true);
      expect(relaxedPreview.contact_name_expected).toBe(false);
    });
  });
});
