// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { createOrderFromQuote } from '@fluvo/core';
import type { CreateOrderFromQuoteResult } from '@fluvo/schemas';
import { withTenant, type Tx } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  minutesAfter,
  ordersWithKey,
  pickupDraft,
  quoteKey,
  saveQuote,
  savedQuote,
} from './helpers/stored-quotes.js';

// Dasselbe Angebot gleichzeitig auf zwei Verbindungen (Wiederholung der Telefon-KI nach einer Frist, ADR 0070 Punkte 3
// und 4): genau eine Bestellung, beide Aufrufer bekommen dieselbe Nummer. Deterministisch ohne Wartezeit: Eine
// Barriere laesst beide Befehle ihre erste Abfrage gemeinsam abschicken.

interface Barrier {
  arrive(): Promise<void>;
}

function makeBarrier(parties: number): Barrier {
  let count = 0;
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  return {
    arrive() {
      count += 1;
      if (count >= parties) release();
      return gate;
    },
  };
}

function barrieredTx(tx: Tx, barrier: Barrier): Tx {
  let first = true;
  return new Proxy(tx, {
    get(target, prop, receiver) {
      if (prop === 'execute') {
        return async (...args: unknown[]) => {
          if (first) {
            first = false;
            await barrier.arrive();
          }
          // @ts-expect-error — Spread auf die Overload-Signatur ist fuer den Proxy nicht ausdrueckbar.
          return target.execute(...args);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

describe('createOrderFromQuote — the same quote on two connections at once', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Angebot gleichzeitig (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  it('creates exactly one order and both callers get the same number', async () => {
    const conversation = randomUUID();
    const quote = savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    );
    const now = minutesAfter(TUESDAY_NOON_BERLIN, 1);
    const input = {
      quote_id: quote.quote_id,
      conversation_ref: conversation,
      actor: 'voice',
      channel: 'voice',
    } as const;

    const barrier = makeBarrier(2);
    const [first, second] = await Promise.all([
      withTenant<CreateOrderFromQuoteResult>(a.tenantId, (tx) =>
        createOrderFromQuote(barrieredTx(tx, barrier), input, fixedDeps(now)),
      ),
      withTenant<CreateOrderFromQuoteResult>(a.tenantId, (tx) =>
        createOrderFromQuote(barrieredTx(tx, barrier), input, fixedDeps(now)),
      ),
    ]);

    const one = createdFromQuote(first);
    const other = createdFromQuote(second);
    expect(other.order_id).toBe(one.order_id);
    expect(other.order_number).toBe(one.order_number);
    expect(await ordersWithKey(reader, a.tenantId, quoteKey(quote.quote_id))).toBe(1);
  });
});
