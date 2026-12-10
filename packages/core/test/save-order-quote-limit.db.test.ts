// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { saveOrderQuote } from '@fluvo/core';
import { withTenant, type Tx } from '@fluvo/db';
import type { SaveOrderQuoteResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { barrieredTx, makeBarrier } from './helpers/barrier.js';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  minutesAfter,
  orderFromQuote,
  pickupDraft,
  saveQuote,
  savedQuote,
  storedQuotes,
} from './helpers/stored-quotes.js';

// Obergrenze je Gespraech (ADR 0070): Ein Gespraech legt hoechstens zehn Angebote ab. Das elfte wird mit
// `quote_limit_reached` abgelehnt, legt keine Zeile an und macht wie jede Ablehnung die aelteren Angebote des
// Gespraechs ungueltig; danach laesst sich aus keinem mehr eine Bestellung anlegen. Zwei gleichzeitige Ablagen an der
// Grenze ergeben genau ein Angebot und eine Ablehnung. Als Laufzeitrolle, Uhr hereingereicht, erfundene Daten.

const QUOTE_LIMIT = 10;

describe('saveOrderQuote — at most ten quotes per conversation', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Angebot Obergrenze (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const at = (minutes: number): Date => minutesAfter(TUESDAY_NOON_BERLIN, minutes / 10);

  async function quotesOf(conversation: string) {
    return (await storedQuotes(reader, a.tenantId)).filter(
      (quote) => quote.conversation_ref === conversation,
    );
  }

  async function saveMany(conversation: string, count: number): Promise<readonly string[]> {
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const result = await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza, quantity: index + 1 }]),
        at(index),
      );
      ids.push(savedQuote(result).quote_id);
    }
    return ids;
  }

  it('accepts the tenth quote of a conversation', async () => {
    const conversation = randomUUID();
    const ids = await saveMany(conversation, QUOTE_LIMIT);
    expect(ids).toHaveLength(QUOTE_LIMIT);
    const valid = (await quotesOf(conversation)).filter((quote) => quote.superseded_at === null);
    expect(valid.map((quote) => quote.id)).toEqual([ids[QUOTE_LIMIT - 1]]);
  });

  it('rejects the eleventh with quote_limit_reached and adds no row', async () => {
    const conversation = randomUUID();
    await saveMany(conversation, QUOTE_LIMIT);

    const eleventh = await saveQuote(
      a.tenantId,
      conversation,
      pickupDraft([{ dish: a.drink }]),
      at(QUOTE_LIMIT),
    );

    expect(eleventh).toEqual({ ok: false, error: 'quote_limit_reached' });
    expect(await quotesOf(conversation)).toHaveLength(QUOTE_LIMIT);
  });

  it('leaves no quote of the conversation valid after the eleventh', async () => {
    const conversation = randomUUID();
    const ids = await saveMany(conversation, QUOTE_LIMIT);
    await saveQuote(a.tenantId, conversation, pickupDraft([{ dish: a.drink }]), at(QUOTE_LIMIT));

    const quotes = await quotesOf(conversation);
    expect(quotes.filter((quote) => quote.superseded_at === null)).toEqual([]);
    const last = ids[QUOTE_LIMIT - 1];
    if (last === undefined) throw new Error('Testaufbau: kein zehntes Angebot');
    expect(await orderFromQuote(a.tenantId, last, conversation, at(QUOTE_LIMIT + 1))).toEqual({
      ok: false,
      error: 'quote_superseded',
    });
  });

  it('stays at the limit: a twelfth is rejected the same way', async () => {
    const conversation = randomUUID();
    await saveMany(conversation, QUOTE_LIMIT);
    await saveQuote(a.tenantId, conversation, pickupDraft([{ dish: a.drink }]), at(QUOTE_LIMIT));
    const twelfth = await saveQuote(
      a.tenantId,
      conversation,
      pickupDraft([{ dish: a.small }]),
      at(QUOTE_LIMIT + 1),
    );
    expect(twelfth).toEqual({ ok: false, error: 'quote_limit_reached' });
    expect(await quotesOf(conversation)).toHaveLength(QUOTE_LIMIT);
  });

  it('counts per conversation: another conversation of the restaurant starts at zero', async () => {
    const full = randomUUID();
    await saveMany(full, QUOTE_LIMIT);
    const other = await saveQuote(
      a.tenantId,
      randomUUID(),
      pickupDraft([{ dish: a.pizza }]),
      at(QUOTE_LIMIT),
    );
    expect(other).toMatchObject({ ok: true });
  });

  it('two saves at once with nine quotes give exactly one quote and one rejection', async () => {
    const conversation = randomUUID();
    await saveMany(conversation, QUOTE_LIMIT - 1);
    const barrier = makeBarrier(2);
    const saveIn = (tx: Tx, quantity: number) =>
      saveOrderQuote(
        barrieredTx(tx, barrier),
        {
          conversation_ref: conversation,
          actor: 'voice',
          draft: pickupDraft([{ dish: a.drink, quantity }]),
        },
        fixedDeps(at(QUOTE_LIMIT)),
      );

    const settled = await Promise.allSettled([
      withTenant<SaveOrderQuoteResult>(a.tenantId, (tx) => saveIn(tx, 1)),
      withTenant<SaveOrderQuoteResult>(a.tenantId, (tx) => saveIn(tx, 2)),
    ]);

    expect(settled.map((outcome) => outcome.status)).toEqual(['fulfilled', 'fulfilled']);
    const results = settled.map((outcome) => {
      if (outcome.status !== 'fulfilled') throw new Error('Ablegen warf');
      return outcome.value;
    });
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, error: 'quote_limit_reached' },
    ]);
    expect(await quotesOf(conversation)).toHaveLength(QUOTE_LIMIT);
  });
});
