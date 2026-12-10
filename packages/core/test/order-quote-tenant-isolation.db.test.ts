import {
  countValidConversationQuotes,
  deleteExpiredOrderQuotes,
  discardConversationQuotes,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { ORDER_QUOTE_VALIDITY_SECONDS } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { orderTableCounts, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  minutesAfter,
  orderFromQuote,
  ordersWithKey,
  pickupDraft,
  quoteIdsOf,
  quoteKey,
  saveQuote,
  savedQuote,
  storedQuote,
} from './helpers/stored-quotes.js';

// Zwei Restaurants (Regel 6, ADR 0070 Punkt 2): Ein Angebot von A ist unter B wie unbekannt — B kann es weder lesen
// noch anlegen, ungueltig machen, loeschen oder aufraeumen, und die Antwort unterscheidet sich nicht von einer nie
// vergebenen Nummer. Beide Restaurants nutzen dieselbe Gespraechs-Kennung, damit nur der Tenant sie trennt. Als
// Laufzeitrolle, erfundene Daten.

describe('order quotes across two restaurants', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Angebot Trennung A (erfunden)');
    b = await seedQuoteFixture(migrator, 'Angebot Trennung B (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const at = (minutes: number): Date => minutesAfter(TUESDAY_NOON_BERLIN, minutes);

  async function quoteOfA(conversation: string, now = TUESDAY_NOON_BERLIN) {
    return savedQuote(
      await saveQuote(a.tenantId, conversation, pickupDraft([{ dish: a.pizza }]), now),
    );
  }

  it('B does not see a quote of A', async () => {
    const quote = await quoteOfA(randomUUID());
    expect(await quoteIdsOf(reader, a.tenantId)).toContain(quote.quote_id);
    expect(await quoteIdsOf(reader, b.tenantId)).not.toContain(quote.quote_id);
  });

  it('a quote of A is quote_unknown under B, like a number never given, and writes nothing in either', async () => {
    const conversation = randomUUID();
    const quote = await quoteOfA(conversation);
    // B fuehrt dasselbe Gespraech, damit nur der Tenant das Angebot trennt.
    savedQuote(await saveQuote(b.tenantId, conversation, pickupDraft([{ dish: b.pizza }]), at(1)));
    const aBefore = await orderTableCounts(migrator, a.tenantId);
    const bBefore = await orderTableCounts(migrator, b.tenantId);

    const foreign = await orderFromQuote(b.tenantId, quote.quote_id, conversation, at(2));
    const neverGiven = await orderFromQuote(b.tenantId, randomUUID(), conversation, at(2));
    expect(foreign).toEqual({ ok: false, error: 'quote_unknown' });
    expect(foreign).toEqual(neverGiven);

    expect(await orderTableCounts(migrator, a.tenantId)).toEqual(aBefore);
    expect(await orderTableCounts(migrator, b.tenantId)).toEqual(bBefore);
    expect(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(3))).toMatchObject({
      ok: true,
    });
  });

  it('an order of A from its quote is not returned under B', async () => {
    const conversation = randomUUID();
    const quote = await quoteOfA(conversation);
    createdFromQuote(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1)));

    expect(await orderFromQuote(b.tenantId, quote.quote_id, conversation, at(2))).toEqual({
      ok: false,
      error: 'quote_unknown',
    });
    expect(await ordersWithKey(reader, b.tenantId, quoteKey(quote.quote_id))).toBe(0);
  });

  it('a new quote of B in the same conversation does not supersede the quote of A', async () => {
    const conversation = randomUUID();
    const quote = await quoteOfA(conversation);
    savedQuote(await saveQuote(b.tenantId, conversation, pickupDraft([{ dish: b.drink }]), at(1)));

    expect(await storedQuote(reader, a.tenantId, quote.quote_id)).toMatchObject({
      superseded_at: null,
    });
  });

  it('B discarding the same conversation removes only its own quotes', async () => {
    const conversation = randomUUID();
    const quote = await quoteOfA(conversation);
    const ofB = savedQuote(
      await saveQuote(b.tenantId, conversation, pickupDraft([{ dish: b.pizza }]), at(1)),
    );

    expect(
      await withTenant(b.tenantId, (tx) =>
        discardConversationQuotes(tx, { conversation_ref: conversation }),
      ),
    ).toEqual({ ok: true, discarded: 1 });

    expect(await quoteIdsOf(reader, b.tenantId)).not.toContain(ofB.quote_id);
    expect(await quoteIdsOf(reader, a.tenantId)).toContain(quote.quote_id);
  });

  it('the cleanup under B leaves the expired quotes of A', async () => {
    const quote = await quoteOfA(randomUUID());
    await withTenant(b.tenantId, (tx) => deleteExpiredOrderQuotes(tx, { now: () => at(60) }));
    expect(await quoteIdsOf(reader, a.tenantId)).toContain(quote.quote_id);
  });

  function validQuotes(tenantId: string, conversation: string, now: Date): Promise<number> {
    return withTenant(tenantId, (tx) =>
      countValidConversationQuotes(tx, { conversation_ref: conversation }, { now: () => now }),
    );
  }

  // Ob ein Anruf ohne Bestellung womoeglich eine verloren hat, zaehlt nur die Angebote des eigenen Restaurants.
  it('B counts no valid quote of A in the same conversation, A counts its own', async () => {
    const conversation = randomUUID();
    await quoteOfA(conversation);

    expect(await validQuotes(b.tenantId, conversation, at(1))).toBe(0);
    expect(await validQuotes(a.tenantId, conversation, at(1))).toBe(1);
  });

  it('B counts only its own quote, even when A has one in the same conversation', async () => {
    const conversation = randomUUID();
    await quoteOfA(conversation);
    savedQuote(await saveQuote(b.tenantId, conversation, pickupDraft([{ dish: b.pizza }]), at(1)));
    await quoteOfA(randomUUID());

    expect(await validQuotes(b.tenantId, conversation, at(2))).toBe(1);
  });

  // Gezaehlt wird zur hereingereichten Uhr, beim Ende des Anrufs also zu seinem `ended_at`: Ein Angebot, das dann schon
  // abgelaufen war (`expires_at <= now`), haette sich ohnehin nicht mehr anlegen lassen und zaehlt nicht als verloren.
  it('a quote that had expired at the given time does not count', async () => {
    const conversation = randomUUID();
    await quoteOfA(conversation);
    const expiresAt = new Date(TUESDAY_NOON_BERLIN.getTime() + ORDER_QUOTE_VALIDITY_SECONDS * 1000);

    expect(await validQuotes(a.tenantId, conversation, new Date(expiresAt.getTime() - 1))).toBe(1);
    expect(await validQuotes(a.tenantId, conversation, expiresAt)).toBe(0);
    expect(await validQuotes(a.tenantId, conversation, at(30))).toBe(0);
  });

  // Fremd ist wie unbekannt: Ein Gericht von A ergibt unter B kein Angebot und verraet keinen Preis.
  it('rejects a dish of the other restaurant as not found and stores no quote', async () => {
    const before = await quoteIdsOf(reader, b.tenantId);
    expect(
      await saveQuote(
        b.tenantId,
        randomUUID(),
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    ).toEqual({ ok: false, error: 'not_found' });
    expect(await quoteIdsOf(reader, b.tenantId)).toEqual(before);
  });
});
