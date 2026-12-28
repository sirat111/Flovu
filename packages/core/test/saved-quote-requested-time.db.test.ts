import { checkOrderQuote, readQuotedTerms } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { RequestedTime, SavedQuoteDraft, SaveOrderQuoteResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  POSTAL,
  seedQuoteFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  type QuoteFixture,
} from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  deliveryDraft,
  minutesAfter,
  orderFromQuote,
  pickupDraft,
  quoteIdsOf,
  savedQuote,
  saveQuote,
  storedQuote,
} from './helpers/stored-quotes.js';

// Ein Angebot auf eine Wunschzeit (FA-01 3b, ADR 0070): Zugesagt ist dann die Uhrzeit, keine Dauer. Aus dem Angebot wird
// eine Vorbestellung wie jede andere, unquittiert. Frueher als die uebliche Liefer- oder Abholzeit laesst sich nichts
// zusagen. Offen ist dienstags 11 bis 22 Uhr. Als Laufzeitrolle, die Uhr hereingereicht, erfundene Daten.

// Standard-Abholzeit und Lieferzeit der Zone Mitte in `seedQuoteFixture`; die Zone Rand hat keine.
const PICKUP_MINUTES = 20;
const CENTRE_MINUTES = 35;
const TONIGHT: RequestedTime = { date: '2026-10-06', time: '19:00' };
const NEXT_TUESDAY: RequestedTime = { date: '2026-10-13', time: '19:00' };

interface OrderRow {
  readonly is_preorder: boolean;
  readonly requested_time: Date | null;
  readonly quoted_minutes: number | null;
  readonly confirmed_minutes: number | null;
  readonly acknowledged: boolean;
  readonly business_date: string;
  readonly payload: Record<string, unknown>;
}

describe('a quote for a requested time', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Wunschzeit im Angebot A');
    b = await seedQuoteFixture(migrator, 'Wunschzeit im Angebot B');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const pickupAt = (f: QuoteFixture, requested_time: RequestedTime): SavedQuoteDraft => ({
    ...pickupDraft([{ dish: f.pizza }]),
    requested_time,
  });
  const deliveryAt = (requested_time: RequestedTime, postalCode?: string): SavedQuoteDraft => ({
    ...deliveryDraft([{ dish: a.pizza, quantity: 2 }], postalCode),
    requested_time,
  });
  // Uhrzeit am selben Dienstag, so viele Minuten nach zwölf Uhr mittags.
  const inMinutes = (minutes: number): RequestedTime => ({
    date: TONIGHT.date,
    time: `12:${String(minutes).padStart(2, '0')}`,
  });
  const save = (draft: SavedQuoteDraft, conversation: string = randomUUID()) =>
    saveQuote(a.tenantId, conversation, draft, TUESDAY_NOON_BERLIN);

  async function orderRow(tenantId: string, orderId: string): Promise<OrderRow | undefined> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<OrderRow>(
        `select o.is_preorder, o.requested_time, o.quoted_minutes, o.confirmed_minutes, o.acknowledged,
                o.business_date::text as business_date, e.payload
           from orders o join order_events e on e.order_id = o.id and e.type = 'order.created'
          where o.id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  it('keeps the requested time and promises no minutes', async () => {
    for (const draft of [pickupAt(a, TONIGHT), deliveryAt(NEXT_TUESDAY)]) {
      const quote = savedQuote(await save(draft));
      expect(quote.promised_minutes).toBeNull();
      expect(await storedQuote(reader, a.tenantId, quote.quote_id)).toMatchObject({
        draft: { requested_time: draft.requested_time },
      });
    }
  });

  it('becomes a pre-order, not acknowledged, without minutes read out', async () => {
    const conversation = randomUUID();
    const quote = savedQuote(await save(pickupAt(a, NEXT_TUESDAY), conversation));
    const created = createdFromQuote(
      await orderFromQuote(
        a.tenantId,
        quote.quote_id,
        conversation,
        minutesAfter(TUESDAY_NOON_BERLIN, 2),
      ),
    );
    const row = await orderRow(a.tenantId, created.order_id);
    expect(row).toMatchObject({
      is_preorder: true,
      quoted_minutes: null,
      confirmed_minutes: null,
      acknowledged: false,
      business_date: NEXT_TUESDAY.date,
    });
    expect(row?.requested_time?.toISOString()).toBe('2026-10-13T17:00:00.000Z');
    expect(row?.payload).toMatchObject({ requested_time: '2026-10-13T17:00:00.000Z' });
    expect(row?.payload).not.toHaveProperty('quoted_minutes');
  });

  it('is taken while the restaurant is still closed, if it is open at the requested time', async () => {
    const before = await saveQuote(
      a.tenantId,
      randomUUID(),
      pickupAt(a, TONIGHT),
      TUESDAY_BEFORE_OPEN_BERLIN,
    );
    expect(before.ok).toBe(true);
    // Ohne Wunschzeit ist zur selben Uhrzeit geschlossen.
    expect(
      await saveQuote(
        a.tenantId,
        randomUUID(),
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_BEFORE_OPEN_BERLIN,
      ),
    ).toMatchObject({ ok: false, error: 'closed' });
  });

  describe('at short notice', () => {
    const TOO_SOON = { ok: false, error: 'requested_time_too_soon' };

    it('is refused before the usual pickup time and taken from then on', async () => {
      expect(await save(pickupAt(a, inMinutes(PICKUP_MINUTES - 1)))).toEqual(TOO_SOON);
      expect((await save(pickupAt(a, inMinutes(PICKUP_MINUTES)))).ok).toBe(true);
    });

    it('goes by the delivery time of the zone for a delivery', async () => {
      expect(await save(deliveryAt(inMinutes(CENTRE_MINUTES - 1)))).toEqual(TOO_SOON);
      expect((await save(deliveryAt(inMinutes(CENTRE_MINUTES)))).ok).toBe(true);
    });

    it('has no limit where the zone has no delivery time', async () => {
      expect((await save(deliveryAt(inMinutes(1), POSTAL.edge))).ok).toBe(true);
    });

    it('saves nothing and makes the earlier quote invalid, like every refusal', async () => {
      const conversation = randomUUID();
      const first = savedQuote(await save(pickupAt(a, TONIGHT), conversation));
      const before = await quoteIdsOf(reader, a.tenantId);
      const refused: SaveOrderQuoteResult = await save(pickupAt(a, inMinutes(5)), conversation);
      expect(refused).toEqual(TOO_SOON);
      expect(await quoteIdsOf(reader, a.tenantId)).toEqual(before);
      const stored = await storedQuote(reader, a.tenantId, first.quote_id);
      expect(stored?.superseded_at).not.toBeNull();
    });
  });

  describe('readQuotedTerms', () => {
    async function ordered(f: QuoteFixture, draft: SavedQuoteDraft): Promise<string> {
      const conversation = randomUUID();
      const quote = savedQuote(
        await saveQuote(f.tenantId, conversation, draft, TUESDAY_NOON_BERLIN),
      );
      const created = await orderFromQuote(
        f.tenantId,
        quote.quote_id,
        conversation,
        TUESDAY_NOON_BERLIN,
      );
      return createdFromQuote(created).order_id;
    }

    it('names the requested time by the clock of the restaurant instead of minutes', async () => {
      const orderId = await ordered(a, pickupAt(a, NEXT_TUESDAY));
      expect(await withTenant(a.tenantId, (tx) => readQuotedTerms(tx, orderId))).toEqual({
        order_type: 'pickup',
        quoted_minutes: null,
        requested_time: NEXT_TUESDAY,
      });
    });

    it('has no requested time for an order as soon as possible', async () => {
      const orderId = await ordered(a, pickupDraft([{ dish: a.pizza }]));
      const terms = await withTenant(a.tenantId, (tx) => readQuotedTerms(tx, orderId));
      expect(terms).toEqual({ order_type: 'pickup', quoted_minutes: PICKUP_MINUTES });
    });

    it('B reads nothing of a pre-order of A', async () => {
      const orderId = await ordered(a, pickupAt(a, TONIGHT));
      expect(await withTenant(b.tenantId, (tx) => readQuotedTerms(tx, orderId))).toBeUndefined();
    });
  });

  // Die feine Antwort auf eine Ablehnung rechnet mit derselben Wunschzeit wie das Angebot: Sonst hoerte der Gast
  // „geschlossen“, wo nur ein Gericht fehlt.
  it('checkOrderQuote explains a refusal as of the requested time', async () => {
    const args = {
      order_type: 'pickup',
      items: [{ item_id: a.soldOut.itemId, variant_id: a.soldOut.variantId, quantity: 1 }],
    } as const;
    const ctx = { now: TUESDAY_BEFORE_OPEN_BERLIN };
    expect(
      await withTenant(a.tenantId, (tx) =>
        checkOrderQuote(tx, args, ctx, { requested_time: TONIGHT }),
      ),
    ).toMatchObject({ outcome: 'item_rejected', error: 'item_unavailable' });
    expect(await withTenant(a.tenantId, (tx) => checkOrderQuote(tx, args, ctx))).toMatchObject({
      outcome: 'closed',
    });
  });
});
