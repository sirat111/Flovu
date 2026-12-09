import { closeBusinessDay } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { SavedQuoteDraft } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  orderTableCounts,
  POSTAL,
  seedQuoteFixture,
  type QuoteFixture,
} from './helpers/quote-fixture.js';
import {
  deliveryDraft,
  minutesAfter,
  orderFromQuote,
  ordersWithKey,
  pickupDraft,
  quoteKey,
  saveQuote,
  savedQuote,
  storedQuote,
  storedQuotes,
} from './helpers/stored-quotes.js';

// Ein neues Angebot, dessen Urteil abgelehnt wird (ADR 0070 Punkt 2, nur der juengste Stand gilt): Der Gast hat seine
// Bestellung geaendert, also darf kein aelteres Angebot desselben Gespraechs mehr angelegt werden. Die Ablehnung kommt
// typisiert zurueck, eine neue Zeile entsteht nicht, aber alle aelteren Angebote des Gespraechs werden ungueltig
// (`superseded_at` = jetzt). Andere Gespraeche und andere Restaurants bleiben unberuehrt. Dasselbe gilt fuer einen
// ungueltigen Entwurf (`invalid_input`), solange das Gespraech lesbar ist; nur eine unlesbare Gespraechs-Kennung aendert
// nichts. Als Laufzeitrolle, die Uhr hereingereicht, erfundene Daten.

const OWNER_UUID = '0a11ce00-0000-4000-8000-000000000341';
const OWNER = `user:${OWNER_UUID}`;
// Geschaeftstag von TUESDAY_NOON_BERLIN.
const TUESDAY_DATE = '2026-10-06';
const ONE_MINUTE_LATER_ISO = '2026-10-06T10:01:00.000Z';

describe('saveOrderQuote — a rejected new quote', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Angebot abgelehnt A (erfunden)');
    b = await seedQuoteFixture(migrator, 'Angebot abgelehnt B (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const at = (minutes: number): Date => minutesAfter(TUESDAY_NOON_BERLIN, minutes);

  async function pizzaQuote(f: QuoteFixture, conversation: string, now = TUESDAY_NOON_BERLIN) {
    return savedQuote(
      await saveQuote(f.tenantId, conversation, pickupDraft([{ dish: f.pizza }]), now),
    ).quote_id;
  }

  function quoteCount(f: QuoteFixture): Promise<number> {
    return storedQuotes(reader, f.tenantId).then((quotes) => quotes.length);
  }

  interface RejectionCase {
    readonly label: string;
    readonly draft: (f: QuoteFixture) => SavedQuoteDraft;
    readonly error: string;
  }

  describe('supersedes the earlier quotes of the conversation', () => {
    it.each<RejectionCase>([
      {
        label: 'an address outside the delivery area',
        draft: (f) => deliveryDraft([{ dish: f.pizza, quantity: 2 }], POSTAL.outside),
        error: 'outside_delivery_area',
      },
      {
        label: 'an unavailable dish',
        draft: (f) => pickupDraft([{ dish: f.soldOut }]),
        error: 'item_unavailable',
      },
      {
        label: 'a delivery below the minimum order',
        draft: (f) => deliveryDraft([{ dish: f.small }]),
        error: 'below_minimum_order',
      },
    ])(
      'after $label: no new row, the earlier quote is quote_superseded',
      async ({ draft, error }) => {
        const conversation = randomUUID();
        const earlier = await pizzaQuote(a, conversation);
        const quotesBefore = await quoteCount(a);
        const ordersBefore = await orderTableCounts(migrator, a.tenantId);

        expect(await saveQuote(a.tenantId, conversation, draft(a), at(1))).toEqual({
          ok: false,
          error,
        });

        expect(await quoteCount(a)).toBe(quotesBefore);
        expect(await orderTableCounts(migrator, a.tenantId)).toEqual(ordersBefore);
        expect(await storedQuote(reader, a.tenantId, earlier)).toMatchObject({
          superseded_at: ONE_MINUTE_LATER_ISO,
        });
        expect(await orderFromQuote(a.tenantId, earlier, conversation, at(2))).toEqual({
          ok: false,
          error: 'quote_superseded',
        });
      },
    );

    it('supersedes every earlier quote of the conversation, not only the latest', async () => {
      const conversation = randomUUID();
      const first = await pizzaQuote(a, conversation);
      const second = await pizzaQuote(a, conversation, at(1));

      expect(
        await saveQuote(a.tenantId, conversation, pickupDraft([{ dish: a.soldOut }]), at(2)),
      ).toEqual({ ok: false, error: 'item_unavailable' });

      expect(await orderFromQuote(a.tenantId, first, conversation, at(3))).toEqual({
        ok: false,
        error: 'quote_superseded',
      });
      expect(await orderFromQuote(a.tenantId, second, conversation, at(3))).toEqual({
        ok: false,
        error: 'quote_superseded',
      });
    });

    it('leaves the quotes of another conversation and of another restaurant valid', async () => {
      const conversation = randomUUID();
      const other = randomUUID();
      await pizzaQuote(a, conversation);
      const ofOther = await pizzaQuote(a, other);
      // Dasselbe Gespraech in einem anderen Restaurant: nur der Tenant trennt es.
      const ofB = await pizzaQuote(b, conversation);

      expect(
        await saveQuote(
          a.tenantId,
          conversation,
          deliveryDraft([{ dish: a.pizza, quantity: 2 }], POSTAL.outside),
          at(1),
        ),
      ).toEqual({ ok: false, error: 'outside_delivery_area' });

      expect(await storedQuote(reader, a.tenantId, ofOther)).toMatchObject({ superseded_at: null });
      expect(await storedQuote(reader, b.tenantId, ofB)).toMatchObject({ superseded_at: null });
      expect(await orderFromQuote(a.tenantId, ofOther, other, at(2))).toMatchObject({ ok: true });
      expect(await orderFromQuote(b.tenantId, ofB, conversation, at(2))).toMatchObject({
        ok: true,
      });
    });
  });

  describe('an invalid draft supersedes the earlier quotes too', () => {
    it.each<{ readonly label: string; readonly draft: (f: QuoteFixture) => unknown }>([
      { label: 'no positions', draft: () => ({ order_type: 'pickup', items: [] }) },
      {
        label: 'a total set by hand',
        draft: (f) => ({ ...pickupDraft([{ dish: f.pizza }]), manual_total_cents: 1000 }),
      },
      {
        label: 'a total from the caller',
        draft: (f) => ({ ...pickupDraft([{ dish: f.pizza }]), total_cents: 1 }),
      },
    ])('with $label no quote is stored and the earlier one is superseded', async ({ draft }) => {
      const conversation = randomUUID();
      const earlier = await pizzaQuote(a, conversation);
      const quotesBefore = await quoteCount(a);
      // Absichtlich ausserhalb des Typs: geprueft wird die Grenze am Befehlseingang.
      const unchecked = draft(a) as SavedQuoteDraft;

      expect(await saveQuote(a.tenantId, conversation, unchecked, at(1))).toEqual({
        ok: false,
        error: 'invalid_input',
      });

      expect(await quoteCount(a)).toBe(quotesBefore);
      expect(await storedQuote(reader, a.tenantId, earlier)).toMatchObject({
        superseded_at: ONE_MINUTE_LATER_ISO,
      });
      expect(await orderFromQuote(a.tenantId, earlier, conversation, at(2))).toEqual({
        ok: false,
        error: 'quote_superseded',
      });
    });
  });

  describe('an unreadable conversation changes nothing', () => {
    it.each([
      ['a phone number', '+49 30 23125 343'],
      ['an id that is not a uuid', 'gespraech-ohne-uuid'],
    ] as const)('with %s as the conversation no quote changes', async (_label, unreadable) => {
      const conversation = randomUUID();
      const earlier = await pizzaQuote(a, conversation);
      const before = await storedQuotes(reader, a.tenantId);
      // Absichtlich ausserhalb des Typs: ein ungueltiger Entwurf zusammen mit der unlesbaren Kennung.
      const unchecked: unknown = { order_type: 'pickup', items: [] };

      expect(await saveQuote(a.tenantId, unreadable, unchecked as SavedQuoteDraft, at(1))).toEqual({
        ok: false,
        error: 'invalid_input',
      });

      expect(await storedQuotes(reader, a.tenantId)).toEqual(before);
      expect(await orderFromQuote(a.tenantId, earlier, conversation, at(2))).toMatchObject({
        ok: true,
      });
    });
  });

  // Der Geschaeftstag ist abgeschlossen (Q50): dieselbe Ablehnung wie beim Anlegen, vor Rechnung und Urteil.
  describe('a closed business day', () => {
    let dayClosed: QuoteFixture;
    let conversation: string;
    let earlier: string;
    let toCreateConversation: string;
    let toCreate: string;

    beforeAll(async () => {
      dayClosed = await seedQuoteFixture(migrator, 'Angebot abgelehnt Tag zu (erfunden)');
      conversation = randomUUID();
      toCreateConversation = randomUUID();
      // Die Angebote entstehen, solange der Tag noch offen ist.
      earlier = await pizzaQuote(dayClosed, conversation);
      toCreate = await pizzaQuote(dayClosed, toCreateConversation);
      const closed = await withTenant(dayClosed.tenantId, (tx) =>
        closeBusinessDay(
          tx,
          { business_date: TUESDAY_DATE, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
          fixedDeps(at(1)),
        ),
      );
      expect(closed).toMatchObject({ ok: true, changed: true });
    });

    it('returns day_closed, stores no quote and supersedes the earlier quote of the conversation', async () => {
      const quotesBefore = await quoteCount(dayClosed);

      expect(
        await saveQuote(
          dayClosed.tenantId,
          conversation,
          pickupDraft([{ dish: dayClosed.pizza }]),
          at(2),
        ),
      ).toEqual({ ok: false, error: 'day_closed' });

      expect(await quoteCount(dayClosed)).toBe(quotesBefore);
      expect(await storedQuote(reader, dayClosed.tenantId, earlier)).toMatchObject({
        superseded_at: '2026-10-06T10:02:00.000Z',
      });
    });

    it('is day_closed when an order is created from a quote saved before the day was closed', async () => {
      const ordersBefore = await orderTableCounts(migrator, dayClosed.tenantId);

      expect(
        await orderFromQuote(dayClosed.tenantId, toCreate, toCreateConversation, at(2)),
      ).toEqual({ ok: false, error: 'day_closed' });

      expect(await orderTableCounts(migrator, dayClosed.tenantId)).toEqual(ordersBefore);
      expect(await ordersWithKey(reader, dayClosed.tenantId, quoteKey(toCreate))).toBe(0);
    });
  });
});
