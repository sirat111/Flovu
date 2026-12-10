import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderInput, CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { orderTableCounts, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  orderFromQuote,
  ordersWithKey,
  pickupDraft,
  quoteKey,
  saveQuote,
  savedQuote,
} from './helpers/stored-quotes.js';

// Der Praefix `quote:` gehoert der Anlage aus einem Angebot (ADR 0070): Unter `quote:<Nummer>` findet eine Wiederholung
// ihre Bestellung. Kein Kanal darf den Schluessel selbst belegen — weder die Annahme von Hand noch kuenftige Kanaele —,
// sonst entstuende eine Bestellung, die eine spaetere Anlage aus dem Angebot als ihre eigene zurueckgaebe. `createOrder`
// lehnt den Praefix deshalb in jeder Schreibweise ab (`invalid_input`), und zwar vor der Wiederholungs-Abfrage: Es
// entsteht nichts, keine Bestellnummer wird verbraucht, und eine schon angelegte Bestellung unter dem Schluessel kommt
// nicht zurueck. Ein Schluessel, der `quote:` nur weiter hinten traegt, ist erlaubt. Als Laufzeitrolle, erfundene Daten.

describe('createOrder — the key prefix quote: is reserved', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Angebot Schluessel reserviert (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function inputWithKey(key: string): CreateOrderInput {
    return {
      ...pickupDraft([{ dish: a.pizza }]),
      actor: 'voice',
      channel: 'voice',
      idempotency_key: key,
    };
  }

  function create(key: string): Promise<CreateOrderResult> {
    return withTenant<CreateOrderResult>(a.tenantId, (tx) =>
      createOrder(tx, inputWithKey(key), fixedDeps(TUESDAY_NOON_BERLIN)),
    );
  }

  // Die naechste Bestellnummer des Restaurants; ohne Zaehlerzeile `null`.
  async function nextOrderNumber(): Promise<string | null> {
    return runAsTenant(migrator, a.tenantId, async () => {
      const res = await migrator.query<{ next: string }>(
        `select next_order_number::text as next from order_counters where tenant_id = $1`,
        [a.tenantId],
      );
      return res.rows[0]?.next ?? null;
    });
  }

  it.each([
    ['lower case', (id: string) => `quote:${id}`],
    ['upper case', (id: string) => `QUOTE:${id}`],
    ['mixed case', (id: string) => `Quote:${id}`],
    ['any text after the prefix', () => 'quote:angebot-1'],
  ] as const)(
    'rejects the prefix in %s as invalid input; nothing is written and no number used',
    async (_label, keyOf) => {
      // Eine Bestellung vorab, damit es eine Zaehlerzeile gibt, deren Stand sich vergleichen laesst.
      expect(await create(`vorab-${randomUUID()}`)).toMatchObject({ ok: true });
      const before = await orderTableCounts(migrator, a.tenantId);
      const numberBefore = await nextOrderNumber();

      expect(await create(keyOf(randomUUID()))).toEqual({ ok: false, error: 'invalid_input' });

      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
      expect(await nextOrderNumber()).toBe(numberBefore);
    },
  );

  // Vor der Wiederholungs-Abfrage: Wer den Schluessel einer Anlage aus einem Angebot kennt, bekommt deren Bestellung
  // ueber `createOrder` nicht zurueck.
  it('rejects the key of an order created from a quote instead of returning that order', async () => {
    const conversation = randomUUID();
    const quote = savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    );
    createdFromQuote(
      await orderFromQuote(a.tenantId, quote.quote_id, conversation, TUESDAY_NOON_BERLIN),
    );
    const before = await orderTableCounts(migrator, a.tenantId);

    expect(await create(quoteKey(quote.quote_id))).toEqual({ ok: false, error: 'invalid_input' });
    expect(await create(quoteKey(quote.quote_id).toUpperCase())).toEqual({
      ok: false,
      error: 'invalid_input',
    });

    expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    expect(await ordersWithKey(reader, a.tenantId, quoteKey(quote.quote_id))).toBe(1);
  });

  it('accepts a key that carries quote: only further on', async () => {
    expect(await create(`anruf-${randomUUID()}:quote:1`)).toMatchObject({ ok: true });
  });
});
