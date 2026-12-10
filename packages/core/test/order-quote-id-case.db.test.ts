import { discardConversationQuotes } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { orderTableCounts, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  minutesAfter,
  orderFromQuote,
  pickupDraft,
  quoteIdsOf,
  quoteKey,
  saveQuote,
  savedQuote,
  storedQuote,
} from './helpers/stored-quotes.js';

// Nummer und Gespraech sind uuids, als Text gross oder klein geschrieben (ADR 0070 Punkte 2 und 3). Wie geschrieben,
// es ist dasselbe Angebot und dasselbe Gespraech: Aus einem Angebot entsteht genau eine Bestellung, gleich ob seine
// Nummer klein, gross oder gemischt kommt; ein klein abgelegtes Gespraech laesst sich gross anlegen, verwerfen und
// abloesen. Als Laufzeitrolle, die Uhr hereingereicht, erfundene Daten.

function mixedCase(id: string): string {
  return [...id].map((char, index) => (index % 2 === 0 ? char.toUpperCase() : char)).join('');
}

describe('order quote ids in upper and mixed case', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Angebot Gross und Klein (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const at = (minutes: number): Date => minutesAfter(TUESDAY_NOON_BERLIN, minutes);

  async function pizzaQuote(conversation: string): Promise<string> {
    return savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    ).quote_id;
  }

  // Alle Bestellungen, deren Schluessel ohne Ruecksicht auf die Schreibweise zu dieser Nummer gehoert.
  async function ordersOfQuote(quoteId: string): Promise<number> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<{ n: number }>(
        `select count(*)::int as n from orders where lower(idempotency_key) = $1`,
        [quoteKey(quoteId.toLowerCase())],
      );
      return res.rows[0]?.n ?? -1;
    });
  }

  describe('the quote number', () => {
    it('creates one order from a quote whatever case its number comes in', async () => {
      const conversation = randomUUID();
      const quote = await pizzaQuote(conversation);
      const before = await orderTableCounts(migrator, a.tenantId);

      const lower = createdFromQuote(await orderFromQuote(a.tenantId, quote, conversation, at(1)));
      const upper = createdFromQuote(
        await orderFromQuote(a.tenantId, quote.toUpperCase(), conversation, at(2)),
      );
      const mixed = createdFromQuote(
        await orderFromQuote(a.tenantId, mixedCase(quote), conversation, at(3)),
      );

      expect(upper.order_id).toBe(lower.order_id);
      expect(mixed.order_id).toBe(lower.order_id);
      expect(upper.order_number).toBe(lower.order_number);
      expect(await ordersOfQuote(quote)).toBe(1);
      expect((await orderTableCounts(migrator, a.tenantId)).orders).toBe(before.orders + 1);
    });

    it('creates one order when the first call comes in upper case', async () => {
      const conversation = randomUUID();
      const quote = await pizzaQuote(conversation);

      const upper = createdFromQuote(
        await orderFromQuote(a.tenantId, quote.toUpperCase(), conversation, at(1)),
      );
      const lower = createdFromQuote(await orderFromQuote(a.tenantId, quote, conversation, at(2)));

      expect(lower.order_id).toBe(upper.order_id);
      expect(await ordersOfQuote(quote)).toBe(1);
    });
  });

  describe('the conversation reference', () => {
    it('creates from a quote saved in lower case with the conversation in upper case', async () => {
      const conversation = randomUUID();
      const quote = await pizzaQuote(conversation);
      expect(
        await orderFromQuote(a.tenantId, quote, conversation.toUpperCase(), at(1)),
      ).toMatchObject({ ok: true });
      expect(await ordersOfQuote(quote)).toBe(1);
    });

    it('discards a quote saved in lower case with the conversation in upper case', async () => {
      const conversation = randomUUID();
      const quote = await pizzaQuote(conversation);
      expect(
        await withTenant(a.tenantId, (tx) =>
          discardConversationQuotes(tx, { conversation_ref: conversation.toUpperCase() }),
        ),
      ).toEqual({ ok: true, discarded: 1 });
      expect(await quoteIdsOf(reader, a.tenantId)).not.toContain(quote);
    });

    it('supersedes a quote saved in lower case by a save with the conversation in upper case', async () => {
      const conversation = randomUUID();
      const earlier = await pizzaQuote(conversation);
      const later = savedQuote(
        await saveQuote(
          a.tenantId,
          conversation.toUpperCase(),
          pickupDraft([{ dish: a.drink }]),
          at(1),
        ),
      ).quote_id;

      expect(await storedQuote(reader, a.tenantId, earlier)).toMatchObject({
        superseded_at: at(1).toISOString(),
      });
      expect(await storedQuote(reader, a.tenantId, later)).toMatchObject({
        conversation_ref: conversation,
        superseded_at: null,
      });
      expect(await orderFromQuote(a.tenantId, earlier, conversation, at(2))).toEqual({
        ok: false,
        error: 'quote_superseded',
      });
    });
  });
});
