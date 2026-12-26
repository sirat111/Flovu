// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { createOrderFromQuote, discardConversationQuotes, saveOrderQuote } from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import type {
  CreateOrderFromQuoteResult,
  DiscardConversationQuotesResult,
  SavedQuoteDraft,
  SaveOrderQuoteResult,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { LOCK_WAIT_LIMIT_MS } from './helpers/lock-wait.js';
import { seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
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

// Ein Gespraech, zwei Verbindungen (ADR 0070 Punkte 2 und 3, nur das juengste Angebot gilt): Ablegen und Anlegen
// desselben Gespraechs laufen hintereinander, als haette einer auf den anderen gewartet. Gleichzeitiges Ablegen
// hinterlaesst genau ein gueltiges Angebot, ohne dass ein Aufruf wirft. Ablegen und Anlegen ergeben eine serielle
// Reihenfolge: Nie entsteht eine Bestellung aus einem Angebot, das vor ihrem Commit schon abgeloest war.
// Verwerfen am Gespraechsende wartet ebenso. Die Sperre gilt je Restaurant: Dieselbe Kennung woanders wartet nicht.
//
// Ohne feste Wartezeit: Beim gleichzeitigen Ablegen schicken beide Befehle ihre erste Abfrage gemeinsam ab (Barriere).
// Beim Ablegen gegen Anlegen laeuft der erste Befehl ganz durch und haelt seine Transaktion offen; der zweite muss dann
// auf dessen Sperre warten (`pg_blocking_pids`), bis der erste committet. Laeuft er stattdessen durch, ist die Reihenfolge nicht
// seriell. Erfundene Daten.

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

interface Gate<T = void> {
  readonly wait: Promise<T>;
  readonly open: (value: T) => void;
}

function gate<T = void>(): Gate<T> {
  let open!: (value: T) => void;
  const wait = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

async function pidOf(tx: Tx): Promise<number> {
  const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  const pid = res.rows[0]?.pid;
  if (pid === undefined) throw new Error('Testaufbau: keine Verbindungs-ID');
  return Number(pid);
}

describe('order quotes of one conversation on two connections', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Angebot Gespraech gleichzeitig (erfunden)');
    b = await seedQuoteFixture(migrator, 'Angebot Gespraech gleichzeitig B (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const at = (minutes: number): Date => minutesAfter(TUESDAY_NOON_BERLIN, minutes);

  function saveIn(tx: Tx, conversation: string, draft: SavedQuoteDraft, now: Date) {
    return saveOrderQuote(
      tx,
      { conversation_ref: conversation, actor: 'voice', draft },
      fixedDeps(now),
    );
  }

  function createIn(tx: Tx, quoteId: string, conversation: string, now: Date) {
    return createOrderFromQuote(
      tx,
      { quote_id: quoteId, conversation_ref: conversation, actor: 'voice', channel: 'voice' },
      fixedDeps(now),
    );
  }

  // Wartet, bis die Verbindung `pid` auf `holder` wartet (`true`) oder der Befehl fertig ist (`false`). Ein kurzes
  // Warten auf andere Testdateien zaehlt nicht.
  async function waitsFor(pid: number, holder: number, finished: () => boolean): Promise<boolean> {
    const deadline = Date.now() + LOCK_WAIT_LIMIT_MS;
    while (Date.now() < deadline) {
      if (finished()) return false;
      const res = await migrator.query<{ waits: boolean }>(
        `select $2::int = any(pg_blocking_pids($1::int)) as waits`,
        [pid, holder],
      );
      if (res.rows[0]?.waits === true) return true;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error(
      `Testaufbau: Verbindung ${pid} wartet nach ${LOCK_WAIT_LIMIT_MS} ms weder noch ist sie fertig.`,
    );
  }

  // Der erste Befehl laeuft ganz durch und haelt seine Transaktion offen; dann startet der zweite. Ergebnis: ob der
  // zweite an einer Sperre wartete, und beide Ergebnisse nach dem Commit des ersten. Ohne Angabe laufen beide im
  // Restaurant A.
  async function firstHeldThenSecond<A, B>(
    first: (tx: Tx) => Promise<A>,
    second: (tx: Tx) => Promise<B>,
    tenants: { readonly first: string; readonly second: string } = {
      first: a.tenantId,
      second: a.tenantId,
    },
  ): Promise<{ readonly first: A; readonly second: B; readonly secondWaited: boolean }> {
    const done = gate();
    const release = gate();
    const holder = gate<number>();
    const running = withTenant(tenants.first, async (tx) => {
      holder.open(await pidOf(tx));
      const result = await first(tx);
      done.open();
      await release.wait;
      return result;
    });
    // Wirft der erste Befehl, wird der Lauf sofort rot, statt auf sein Halten zu warten.
    await Promise.race([done.wait, running.then(() => undefined)]);

    const pid = gate<number>();
    let finished = false;
    const waiting = withTenant(tenants.second, async (tx) => {
      pid.open(await pidOf(tx));
      return second(tx);
    }).finally(() => {
      finished = true;
    });
    // Ein Wurf des zweiten gilt als behandelt, bis der Test ihn prueft.
    waiting.catch(() => undefined);
    let secondWaited: boolean;
    try {
      secondWaited = await waitsFor(await pid.wait, await holder.wait, () => finished);
    } finally {
      release.open();
    }
    return { first: await running, second: await waiting, secondWaited };
  }

  it('saving twice at once leaves exactly one valid quote, and neither call throws', async () => {
    const conversation = randomUUID();
    const earlier = savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    ).quote_id;
    const barrier = makeBarrier(2);

    const settled = await Promise.allSettled([
      withTenant<SaveOrderQuoteResult>(a.tenantId, (tx) =>
        saveIn(barrieredTx(tx, barrier), conversation, pickupDraft([{ dish: a.drink }]), at(1)),
      ),
      withTenant<SaveOrderQuoteResult>(a.tenantId, (tx) =>
        saveIn(barrieredTx(tx, barrier), conversation, pickupDraft([{ dish: a.small }]), at(1)),
      ),
    ]);

    expect(settled.map((outcome) => outcome.status)).toEqual(['fulfilled', 'fulfilled']);
    const ids = settled.map((outcome) => {
      if (outcome.status !== 'fulfilled') throw new Error('Ablegen warf');
      return savedQuote(outcome.value).quote_id;
    });

    const valid = (await storedQuotes(reader, a.tenantId))
      .filter((quote) => quote.conversation_ref === conversation && quote.superseded_at === null)
      .map((quote) => quote.id);
    expect(valid).toHaveLength(1);
    expect(ids).toContain(valid[0]);
    expect(await storedQuote(reader, a.tenantId, earlier)).toMatchObject({
      superseded_at: expect.any(String),
    });

    const [loser] = ids.filter((id) => id !== valid[0]);
    if (loser === undefined) throw new Error('Testaufbau: kein abgeloestes Angebot');
    expect(await orderFromQuote(a.tenantId, loser, conversation, at(2))).toEqual({
      ok: false,
      error: 'quote_superseded',
    });
  });

  // Deterministisch: Das erste Ablegen ist fertig, aber noch nicht committet, wenn das zweite beginnt. Das zweite sieht
  // danach das Angebot des ersten und loest es ab — als haette es gewartet.
  it('saving while another save of the conversation is still open leaves only the later quote valid', async () => {
    const conversation = randomUUID();
    const earlier = savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    ).quote_id;

    const run = await firstHeldThenSecond<SaveOrderQuoteResult, SaveOrderQuoteResult>(
      (tx) => saveIn(tx, conversation, pickupDraft([{ dish: a.drink }]), at(1)),
      (tx) => saveIn(tx, conversation, pickupDraft([{ dish: a.small }]), at(1)),
    );

    expect(run.secondWaited).toBe(true);
    const first = savedQuote(run.first).quote_id;
    const second = savedQuote(run.second).quote_id;
    const valid = (await storedQuotes(reader, a.tenantId))
      .filter((quote) => quote.conversation_ref === conversation && quote.superseded_at === null)
      .map((quote) => quote.id);
    expect(valid).toEqual([second]);
    for (const id of [earlier, first]) {
      expect(await storedQuote(reader, a.tenantId, id)).toMatchObject({
        superseded_at: expect.any(String),
      });
    }
  });

  it('creating from Q1 first: saving Q2 waits; the order from Q1 stands and Q2 is valid', async () => {
    const conversation = randomUUID();
    const q1 = savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    ).quote_id;

    const run = await firstHeldThenSecond<CreateOrderFromQuoteResult, SaveOrderQuoteResult>(
      (tx) => createIn(tx, q1, conversation, at(2)),
      (tx) => saveIn(tx, conversation, pickupDraft([{ dish: a.drink }]), at(2)),
    );

    expect(run.secondWaited).toBe(true);
    expect(run.first).toMatchObject({ ok: true });
    const q2 = savedQuote(run.second).quote_id;
    expect(await ordersWithKey(reader, a.tenantId, quoteKey(q1))).toBe(1);
    expect(await storedQuote(reader, a.tenantId, q1)).toMatchObject({
      superseded_at: expect.any(String),
    });
    expect(await storedQuote(reader, a.tenantId, q2)).toMatchObject({ superseded_at: null });
  });

  it('saving Q2 first: creating from Q1 waits and is quote_superseded; no order, Q2 is valid', async () => {
    const conversation = randomUUID();
    const q1 = savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    ).quote_id;

    const run = await firstHeldThenSecond<SaveOrderQuoteResult, CreateOrderFromQuoteResult>(
      (tx) => saveIn(tx, conversation, pickupDraft([{ dish: a.drink }]), at(2)),
      (tx) => createIn(tx, q1, conversation, at(2)),
    );

    expect(run.secondWaited).toBe(true);
    const q2 = savedQuote(run.first).quote_id;
    expect(run.second).toEqual({ ok: false, error: 'quote_superseded' });
    expect(await ordersWithKey(reader, a.tenantId, quoteKey(q1))).toBe(0);
    expect(await storedQuote(reader, a.tenantId, q2)).toMatchObject({ superseded_at: null });
  });

  // Am Ende des Gespraechs wird verworfen, waehrend ein Ablegen noch offen ist: Das Verwerfen wartet auf das Ablegen und
  // nimmt dessen neues Angebot mit. Danach bleibt keines uebrig, das sich noch anlegen liesse.
  it('discarding while a save of the conversation is still open waits and leaves no quote', async () => {
    const conversation = randomUUID();

    const run = await firstHeldThenSecond<SaveOrderQuoteResult, DiscardConversationQuotesResult>(
      (tx) => saveIn(tx, conversation, pickupDraft([{ dish: a.pizza }]), at(1)),
      (tx) => discardConversationQuotes(tx, { conversation_ref: conversation }),
    );

    expect(run.secondWaited).toBe(true);
    const saved = savedQuote(run.first).quote_id;
    expect(run.second).toEqual({ ok: true, discarded: 1 });
    expect(
      (await storedQuotes(reader, a.tenantId)).filter(
        (quote) => quote.conversation_ref === conversation,
      ),
    ).toEqual([]);
    expect(await orderFromQuote(a.tenantId, saved, conversation, at(2))).toEqual({
      ok: false,
      error: 'quote_unknown',
    });
  });

  // Am Ende des Gespraechs wird verworfen, waehrend das Anlegen aus Q1 noch offen ist: Das Verwerfen wartet. Die
  // Bestellung bleibt, das Angebot ist danach weg.
  it('discarding while an order is still being created from a quote of the conversation waits', async () => {
    const conversation = randomUUID();
    const q1 = savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    ).quote_id;

    const run = await firstHeldThenSecond<
      CreateOrderFromQuoteResult,
      DiscardConversationQuotesResult
    >(
      (tx) => createIn(tx, q1, conversation, at(1)),
      (tx) => discardConversationQuotes(tx, { conversation_ref: conversation }),
    );

    expect(run.secondWaited).toBe(true);
    expect(run.first).toMatchObject({ ok: true });
    expect(run.second).toEqual({ ok: true, discarded: 1 });
    expect(await ordersWithKey(reader, a.tenantId, quoteKey(q1))).toBe(1);
    expect(await storedQuote(reader, a.tenantId, q1)).toBeUndefined();
  });

  // Die Sperre gilt je Restaurant und Gespraech: Dieselbe Kennung in einem anderen Restaurant ist ein anderes Gespraech.
  it('a save in another restaurant with the same conversation does not wait', async () => {
    const conversation = randomUUID();

    const run = await firstHeldThenSecond<SaveOrderQuoteResult, SaveOrderQuoteResult>(
      (tx) => saveIn(tx, conversation, pickupDraft([{ dish: a.pizza }]), at(1)),
      (tx) => saveIn(tx, conversation, pickupDraft([{ dish: b.pizza }]), at(1)),
      { first: a.tenantId, second: b.tenantId },
    );

    expect(run.secondWaited).toBe(false);
    expect(run.first).toMatchObject({ ok: true });
    expect(run.second).toMatchObject({ ok: true });
  });
});
