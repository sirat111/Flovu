import {
  deleteExpiredOrderQuotes,
  discardConversationQuotes,
  OrderQuoteCleanupError,
  runOrderQuoteCleanup,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { orderTableCounts, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  minutesAfter,
  pickupDraft,
  QUOTE_CONTACT_PHONE,
  quoteIdsOf,
  saveQuote,
  savedQuote,
} from './helpers/stored-quotes.js';

// Loeschweg des Angebots (ADR 0070, Abschnitt „Loeschweg“, Weg a): Abgelaufene Angebote loescht ein Aufraeum-Takt je
// Restaurant in dessen eigenem `withTenant`; abgelaufen heisst `expires_at <= now`. Gueltige Angebote bleiben. Das
// Ende eines Gespraechs loescht dessen Angebote sofort. Beides schreibt kein Ereignis. Als Laufzeitrolle, die Uhr
// hereingereicht, erfundene Daten.

describe('deleting order quotes', () => {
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

  const at = (minutes: number): Date => minutesAfter(TUESDAY_NOON_BERLIN, minutes);

  async function quoteAt(f: QuoteFixture, now: Date, conversation = randomUUID()) {
    return savedQuote(
      await saveQuote(f.tenantId, conversation, pickupDraft([{ dish: f.pizza }]), now),
    ).quote_id;
  }

  describe('deleteExpiredOrderQuotes', () => {
    let shop: QuoteFixture;

    beforeAll(async () => {
      shop = await seedQuoteFixture(migrator, 'Angebot aufraeumen (erfunden)');
    });

    it('deletes what expired, including a quote expiring right now, and keeps what is still valid', async () => {
      const long = await quoteAt(shop, TUESDAY_NOON_BERLIN);
      const exactlyNow = await quoteAt(shop, at(5));
      const valid = await quoteAt(shop, at(6));
      const eventsBefore = await orderTableCounts(migrator, shop.tenantId);

      // `at(15)` ist genau der Ablauf des zweiten Angebots; das dritte gilt bis `at(16)`.
      expect(
        await withTenant(shop.tenantId, (tx) =>
          deleteExpiredOrderQuotes(tx, { now: () => at(15) }),
        ),
      ).toEqual({ deleted: 2 });

      const left = await quoteIdsOf(reader, shop.tenantId);
      expect(left).not.toContain(long);
      expect(left).not.toContain(exactlyNow);
      expect(left).toContain(valid);
      expect(await orderTableCounts(migrator, shop.tenantId)).toEqual(eventsBefore);
    });

    it('deletes nothing a second time', async () => {
      await quoteAt(shop, TUESDAY_NOON_BERLIN);
      await withTenant(shop.tenantId, (tx) => deleteExpiredOrderQuotes(tx, { now: () => at(30) }));
      expect(
        await withTenant(shop.tenantId, (tx) =>
          deleteExpiredOrderQuotes(tx, { now: () => at(30) }),
        ),
      ).toEqual({ deleted: 0 });
    });
  });

  describe('runOrderQuoteCleanup over all restaurants', () => {
    let a: QuoteFixture;
    let b: QuoteFixture;
    let c: QuoteFixture;

    beforeAll(async () => {
      a = await seedQuoteFixture(migrator, 'Angebot Takt A (erfunden)');
      b = await seedQuoteFixture(migrator, 'Angebot Takt B (erfunden)');
      c = await seedQuoteFixture(migrator, 'Angebot Takt C (erfunden)');
    });

    it('deletes the expired quotes of each named restaurant and keeps the valid ones', async () => {
      await quoteAt(a, TUESDAY_NOON_BERLIN);
      const validA = await quoteAt(a, at(25));
      await quoteAt(b, TUESDAY_NOON_BERLIN);
      const validB = await quoteAt(b, at(25));

      expect(
        await runOrderQuoteCleanup({
          now: () => at(30),
          listTenants: () => Promise.resolve([a.tenantId, b.tenantId]),
        }),
      ).toEqual({ tenants: 2, deleted: 2 });

      expect(await quoteIdsOf(reader, a.tenantId)).toEqual([validA]);
      expect(await quoteIdsOf(reader, b.tenantId)).toEqual([validB]);
    });

    it('leaves a restaurant the pass does not name untouched, even with expired quotes', async () => {
      const expiredC = await quoteAt(c, TUESDAY_NOON_BERLIN);
      await runOrderQuoteCleanup({
        now: () => at(60),
        listTenants: () => Promise.resolve([a.tenantId]),
      });
      expect(await quoteIdsOf(reader, c.tenantId)).toContain(expiredC);
    });

    it('goes on with the other restaurants when one fails, and throws only the restaurant and the error class', async () => {
      const expiredA = await quoteAt(a, TUESDAY_NOON_BERLIN);
      const broken = 'kein-restaurant';

      const error: unknown = await runOrderQuoteCleanup({
        now: () => at(90),
        listTenants: () => Promise.resolve([broken, a.tenantId]),
      }).then(
        () => undefined,
        (thrown: unknown) => thrown,
      );

      expect(error).toBeInstanceOf(OrderQuoteCleanupError);
      if (!(error instanceof OrderQuoteCleanupError)) return;
      expect(error.summary).toMatchObject({ tenants: 2 });
      // Genau Kennung und Klasse: keine Meldung, kein Feld, das Text aus dem Fehler tragen koennte (Regel 8).
      expect(error.tenantFailures).toEqual([{ tenantId: broken, errorClass: 'validation' }]);
      expect(await quoteIdsOf(reader, a.tenantId)).not.toContain(expiredA);
    });
  });

  describe('discardConversationQuotes', () => {
    let shop: QuoteFixture;

    beforeAll(async () => {
      shop = await seedQuoteFixture(migrator, 'Angebot Gespraechsende (erfunden)');
    });

    it('deletes all quotes of the conversation at once, valid or not, and only those', async () => {
      const ended = randomUUID();
      const running = randomUUID();
      const first = await quoteAt(shop, TUESDAY_NOON_BERLIN, ended);
      const latest = await quoteAt(shop, at(1), ended);
      const ofRunning = await quoteAt(shop, at(1), running);
      const before = await orderTableCounts(migrator, shop.tenantId);

      expect(
        await withTenant(shop.tenantId, (tx) =>
          discardConversationQuotes(tx, { conversation_ref: ended }),
        ),
      ).toEqual({ ok: true, discarded: 2 });

      const left = await quoteIdsOf(reader, shop.tenantId);
      expect(left).not.toContain(first);
      expect(left).not.toContain(latest);
      expect(left).toContain(ofRunning);
      expect(await orderTableCounts(migrator, shop.tenantId)).toEqual(before);
    });

    it('discards nothing for a conversation without quotes', async () => {
      expect(
        await withTenant(shop.tenantId, (tx) =>
          discardConversationQuotes(tx, { conversation_ref: randomUUID() }),
        ),
      ).toEqual({ ok: true, discarded: 0 });
    });

    it('rejects a phone number as the conversation and deletes nothing', async () => {
      const kept = await quoteAt(shop, TUESDAY_NOON_BERLIN);
      expect(
        await withTenant(shop.tenantId, (tx) =>
          discardConversationQuotes(tx, { conversation_ref: QUOTE_CONTACT_PHONE }),
        ),
      ).toEqual({ ok: false, error: 'invalid_input' });
      expect(await quoteIdsOf(reader, shop.tenantId)).toContain(kept);
    });
  });
});
