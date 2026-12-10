import { cancelOrder, orderForQuote, readOrderDetail, readQuotedTerms } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { orderTableCounts, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  minutesAfter,
  orderFromQuote,
  pickupDraft,
  saveQuote,
  savedQuote,
} from './helpers/stored-quotes.js';

// Nachsehen, ob es zu einer Angebotsnummer schon eine Bestellung gibt (ADR 0070 Punkt 3): Die Telefon-KI fragt so,
// bevor sie einem Gast „Preis geaendert“ sagt oder eine zweite Bestellung je Anruf ablehnt. Die Abfrage liefert die
// Bestellung in der Form des Anlegens mit ihrem heutigen Status, oder `undefined`. Sie schreibt nichts. Eine Nummer in
// Grossbuchstaben ist dieselbe Nummer; eine Nummer, die keine ist, ergibt `undefined`, ohne die Transaktion zu
// brechen. Zwei Restaurants: B sieht die Bestellung von A nie, auch nicht mit derselben Nummer. Als Laufzeitrolle,
// erfundene Daten.

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000330';

describe('orderForQuote', () => {
  let migrator: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedQuoteFixture(migrator, 'Bestellung zum Angebot A (erfunden)');
    b = await seedQuoteFixture(migrator, 'Bestellung zum Angebot B (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const at = (minutes: number): Date => minutesAfter(TUESDAY_NOON_BERLIN, minutes);

  function lookUp(tenantId: string, quoteId: string) {
    return withTenant(tenantId, (tx) => orderForQuote(tx, quoteId));
  }

  async function quoteOf(f: QuoteFixture, conversation: string) {
    return savedQuote(
      await saveQuote(
        f.tenantId,
        conversation,
        pickupDraft([{ dish: f.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    );
  }

  async function orderedQuote(f: QuoteFixture) {
    const conversation = randomUUID();
    const quote = await quoteOf(f, conversation);
    const created = createdFromQuote(
      await orderFromQuote(f.tenantId, quote.quote_id, conversation, at(1)),
    );
    return { quote, created };
  }

  it('returns the order created from the quote', async () => {
    const { quote, created } = await orderedQuote(a);
    expect(await lookUp(a.tenantId, quote.quote_id)).toEqual(created);
  });

  it('finds the order whatever case the number comes in', async () => {
    const { quote, created } = await orderedQuote(a);
    expect(await lookUp(a.tenantId, quote.quote_id.toUpperCase())).toEqual(created);
  });

  it('returns nothing for a quote that has no order yet, and writes nothing', async () => {
    const quote = await quoteOf(a, randomUUID());
    const before = await orderTableCounts(migrator, a.tenantId);
    expect(await lookUp(a.tenantId, quote.quote_id)).toBeUndefined();
    expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
  });

  it('returns nothing for a number never given', async () => {
    expect(await lookUp(a.tenantId, randomUUID())).toBeUndefined();
  });

  it('returns nothing for a number that is no quote number, and the transaction stays usable', async () => {
    const result = await withTenant(a.tenantId, async (tx) => {
      const found = await orderForQuote(tx, 'angebot-1');
      // Die Transaktion ist danach noch benutzbar.
      const again = await orderForQuote(tx, randomUUID());
      return { found, again };
    });
    expect(result).toEqual({ found: undefined, again: undefined });
  });

  it('returns the order with its status of today', async () => {
    const { quote, created } = await orderedQuote(a);
    const cancelled = await withTenant(a.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: created.order_id,
          role: 'annahme',
          actor: STAFF,
          reason: 'kunde_abgesagt',
          idempotency_key: `storno-${randomUUID()}`,
        },
        fixedDeps(at(3)),
      ),
    );
    expect(cancelled).toMatchObject({ ok: true });
    expect(await lookUp(a.tenantId, quote.quote_id)).toEqual({ ...created, status: 'cancelled' });
  });

  it('returns nothing for an order from a quote of the other restaurant', async () => {
    const { quote, created } = await orderedQuote(a);
    expect(await lookUp(a.tenantId, quote.quote_id)).toEqual(created);
    expect(await lookUp(b.tenantId, quote.quote_id)).toBeUndefined();
  });

  it('each restaurant finds only its own order', async () => {
    const ofA = await orderedQuote(a);
    const ofB = await orderedQuote(b);
    expect(await lookUp(a.tenantId, ofB.quote.quote_id)).toBeUndefined();
    expect(await lookUp(b.tenantId, ofB.quote.quote_id)).toEqual(ofB.created);
    expect(await lookUp(b.tenantId, ofA.quote.quote_id)).toBeUndefined();
  });
});

// Was die Telefon-KI nach dem Anlegen vorliest: Bestellart und vorgelesene Zeit, gelesen aus der Bestellung selbst, ohne
// Name, Adresse oder Rufnummer. Zwei Restaurants: B liest die Bestellung von A nicht.
describe('readQuotedTerms', () => {
  let migrator: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedQuoteFixture(migrator, 'Vorgelesen A (erfunden)');
    b = await seedQuoteFixture(migrator, 'Vorgelesen B (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function orderOf(f: QuoteFixture): Promise<string> {
    const conversation = randomUUID();
    const quote = savedQuote(
      await saveQuote(
        f.tenantId,
        conversation,
        pickupDraft([{ dish: f.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    );
    return createdFromQuote(
      await orderFromQuote(
        f.tenantId,
        quote.quote_id,
        conversation,
        minutesAfter(TUESDAY_NOON_BERLIN, 1),
      ),
    ).order_id;
  }

  it('returns order type and the minutes read out, the same as the detail of the order', async () => {
    const orderId = await orderOf(a);
    const detail = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, orderId));
    if (!detail.ok) throw new Error('order not readable');

    const terms = await withTenant(a.tenantId, (tx) => readQuotedTerms(tx, orderId));

    expect(terms).toEqual({
      order_type: detail.detail.order_type,
      quoted_minutes: detail.detail.quoted_minutes,
    });
    expect(terms?.quoted_minutes).toEqual(expect.any(Number));
  });

  it('B reads nothing of an order of A', async () => {
    const orderId = await orderOf(a);
    expect(await withTenant(b.tenantId, (tx) => readQuotedTerms(tx, orderId))).toBeUndefined();
  });

  it('returns nothing for an order id never given', async () => {
    expect(await withTenant(a.tenantId, (tx) => readQuotedTerms(tx, randomUUID()))).toBeUndefined();
  });
});
