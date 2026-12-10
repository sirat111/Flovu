import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  minutesAfter,
  orderFromQuote,
  pickupDraft,
  saveQuote,
  savedQuote,
  storedQuote,
} from './helpers/stored-quotes.js';

// Die Uhr des Servers kann zurueckspringen (Zeitabgleich). Kommt ein neues Ablegen mit einer Zeit vor der Anlage des
// gueltigen Angebots, wirft es nicht und scheitert nicht an der Regel „ungueltig nie vor der Anlage“ (ADR 0070 Punkt 2):
// Das aeltere Angebot ist danach ungueltig, und das neue gilt. Als Laufzeitrolle, die Uhr hereingereicht, erfundene
// Daten.

describe('saveOrderQuote when the clock went back', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Angebot Uhr zurueck (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  it('supersedes the quote created a minute later, and the new quote is valid', async () => {
    const conversation = randomUUID();
    const earlier = savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    ).quote_id;
    const minuteBefore = minutesAfter(TUESDAY_NOON_BERLIN, -1);

    // Ein Wurf (etwa 23514) laesst den Test hier mit seinem SQLSTATE scheitern.
    const saving = saveQuote(
      a.tenantId,
      conversation,
      pickupDraft([{ dish: a.drink }]),
      minuteBefore,
    );
    await expect(saving).resolves.toMatchObject({ ok: true });
    const laterId = savedQuote(await saving).quote_id;

    const old = await storedQuote(reader, a.tenantId, earlier);
    expect(old?.superseded_at).not.toBeNull();
    expect(Date.parse(old?.superseded_at ?? '')).toBeGreaterThanOrEqual(
      Date.parse(old?.created_at ?? ''),
    );
    expect(await storedQuote(reader, a.tenantId, laterId)).toMatchObject({ superseded_at: null });
    expect(await orderFromQuote(a.tenantId, earlier, conversation, minuteBefore)).toEqual({
      ok: false,
      error: 'quote_superseded',
    });
    expect(await orderFromQuote(a.tenantId, laterId, conversation, minuteBefore)).toMatchObject({
      ok: true,
    });
  });
});
