import { readQuoteDraft } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { orderTableCounts, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  deliveryDraft,
  minutesAfter,
  pickupDraft,
  saveQuote,
  savedQuote,
  storedQuote,
  storedQuotes,
} from './helpers/stored-quotes.js';

// Der Entwurf eines Angebots (ADR 0070 Punkt 3): Hat sich der Preis seit dem Vorlesen geaendert, legt die Telefon-KI
// aus demselben Entwurf ein neues Angebot ab und liest Name und Adresse daraus vor. Die Abfrage liefert den Entwurf nur
// im eigenen Gespraech und im eigenen Restaurant, auch wenn das Angebot inzwischen ungueltig gemacht oder abgelaufen
// ist; sonst `undefined`. Sie schreibt nichts. Als Laufzeitrolle, erfundene Daten.

describe('readQuoteDraft', () => {
  let migrator: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedQuoteFixture(migrator, 'Entwurf zum Angebot A (erfunden)');
    b = await seedQuoteFixture(migrator, 'Entwurf zum Angebot B (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function read(tenantId: string, quoteId: string, conversation: string) {
    return withTenant(tenantId, (tx) =>
      readQuoteDraft(tx, { quote_id: quoteId, conversation_ref: conversation }),
    );
  }

  it('returns the draft of a quote of the same conversation, in any spelling of the number', async () => {
    const conversation = randomUUID();
    const draft = deliveryDraft([{ dish: a.pizza, quantity: 2 }]);
    const quote = savedQuote(await saveQuote(a.tenantId, conversation, draft, TUESDAY_NOON_BERLIN));

    expect(await read(a.tenantId, quote.quote_id, conversation)).toEqual(draft);
    expect(
      await read(a.tenantId, quote.quote_id.toUpperCase(), conversation.toUpperCase()),
    ).toEqual(draft);
  });

  it('returns the draft of a superseded quote as well', async () => {
    const conversation = randomUUID();
    const draft = pickupDraft([{ dish: a.pizza }]);
    const first = savedQuote(await saveQuote(a.tenantId, conversation, draft, TUESDAY_NOON_BERLIN));
    await saveQuote(
      a.tenantId,
      conversation,
      pickupDraft([{ dish: a.pizza, quantity: 2 }]),
      minutesAfter(TUESDAY_NOON_BERLIN, 1),
    );
    expect((await storedQuote(migrator, a.tenantId, first.quote_id))?.superseded_at).not.toBeNull();

    expect(await read(a.tenantId, first.quote_id, conversation)).toEqual(draft);
  });

  it('knows no quote of another conversation, another restaurant or an unknown number, and writes nothing', async () => {
    const conversation = randomUUID();
    const quote = savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    );
    const before = await orderTableCounts(migrator, a.tenantId);
    const quotesBefore = await storedQuotes(migrator, a.tenantId);

    expect(await read(a.tenantId, quote.quote_id, randomUUID())).toBeUndefined();
    expect(await read(b.tenantId, quote.quote_id, conversation)).toBeUndefined();
    expect(await read(a.tenantId, randomUUID(), conversation)).toBeUndefined();
    expect(await read(a.tenantId, 'angebot-1', conversation)).toBeUndefined();
    expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    expect(await storedQuotes(migrator, a.tenantId)).toEqual(quotesBefore);
  });
});
