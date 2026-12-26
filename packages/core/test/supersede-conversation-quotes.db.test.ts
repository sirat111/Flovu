// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { createOrderFromQuote, supersedeConversationQuotes } from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import type {
  CreateOrderFromQuoteResult,
  SupersedeConversationQuotesInput,
  SupersedeConversationQuotesResult,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { barrieredTx, makeBarrier } from './helpers/barrier.js';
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

// Angebote eines Gespraechs ungueltig machen, ohne ein neues abzulegen (ADR 0070, nur das juengste Angebot gilt): Fragt
// die KI nach Name oder Strasse oder ruft sie mit ungueltigen Argumenten auf, hat sich die Bestellung geaendert, und
// kein aelteres Angebot darf mehr angelegt werden. Eine unlesbare Kennung aendert nichts. Ein anderes Restaurant mit
// derselben Kennung ist ein anderes Gespraech. Gleichzeitig mit dem Anlegen aus einem Angebot ergibt sich eine serielle
// Reihenfolge: entweder `quote_superseded` oder eine Bestellung. Als Laufzeitrolle, Uhr hereingereicht, erfundene Daten.

const QUOTE_LIMIT = 10;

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

describe('supersedeConversationQuotes', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Angebot abloesen A (erfunden)');
    b = await seedQuoteFixture(migrator, 'Angebot abloesen B (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const at = (minutes: number): Date => minutesAfter(TUESDAY_NOON_BERLIN, minutes);

  function supersede(
    tenantId: string,
    input: SupersedeConversationQuotesInput,
    now: Date = at(1),
  ): Promise<SupersedeConversationQuotesResult> {
    return withTenant<SupersedeConversationQuotesResult>(tenantId, (tx) =>
      supersedeConversationQuotes(tx, input, fixedDeps(now)),
    );
  }

  async function saved(tenant: QuoteFixture, conversation: string, now: Date = at(0)) {
    return savedQuote(
      await saveQuote(tenant.tenantId, conversation, pickupDraft([{ dish: tenant.pizza }]), now),
    ).quote_id;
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

  // Der erste Befehl laeuft ganz durch und haelt seine Transaktion offen; dann startet der zweite.
  async function firstHeldThenSecond<A, B>(
    first: (tx: Tx) => Promise<A>,
    second: (tx: Tx) => Promise<B>,
  ): Promise<{ readonly first: A; readonly second: B; readonly secondWaited: boolean }> {
    const done = gate();
    const release = gate();
    const holder = gate<number>();
    const running = withTenant(a.tenantId, async (tx) => {
      holder.open(await pidOf(tx));
      const result = await first(tx);
      done.open();
      await release.wait;
      return result;
    });
    await Promise.race([done.wait, running.then(() => undefined)]);

    const pid = gate<number>();
    let finished = false;
    const waiting = withTenant(a.tenantId, async (tx) => {
      pid.open(await pidOf(tx));
      return second(tx);
    }).finally(() => {
      finished = true;
    });
    waiting.catch(() => undefined);
    let secondWaited: boolean;
    try {
      secondWaited = await waitsFor(await pid.wait, await holder.wait, () => finished);
    } finally {
      release.open();
    }
    return { first: await running, second: await waiting, secondWaited };
  }

  it('makes the valid quote of the conversation invalid; creating from it is quote_superseded', async () => {
    const conversation = randomUUID();
    const quoteId = await saved(a, conversation);

    expect(await supersede(a.tenantId, { conversation_ref: conversation })).toEqual({
      ok: true,
      superseded: 1,
    });

    expect(await storedQuote(reader, a.tenantId, quoteId)).toMatchObject({
      superseded_at: at(1).toISOString(),
    });
    expect(await orderFromQuote(a.tenantId, quoteId, conversation, at(2))).toEqual({
      ok: false,
      error: 'quote_superseded',
    });
    expect(await ordersWithKey(reader, a.tenantId, quoteKey(quoteId))).toBe(0);
  });

  it('leaves the quotes of another conversation of the restaurant valid', async () => {
    const conversation = randomUUID();
    const other = randomUUID();
    await saved(a, conversation);
    const otherQuote = await saved(a, other);

    await supersede(a.tenantId, { conversation_ref: conversation });

    expect(await storedQuote(reader, a.tenantId, otherQuote)).toMatchObject({
      superseded_at: null,
    });
  });

  it('is without effect a second time and for a conversation without quotes', async () => {
    const conversation = randomUUID();
    const quoteId = await saved(a, conversation);
    await supersede(a.tenantId, { conversation_ref: conversation }, at(1));

    expect(await supersede(a.tenantId, { conversation_ref: conversation }, at(3))).toEqual({
      ok: true,
      superseded: 0,
    });
    expect(await storedQuote(reader, a.tenantId, quoteId)).toMatchObject({
      superseded_at: at(1).toISOString(),
    });
    expect(await supersede(a.tenantId, { conversation_ref: randomUUID() })).toEqual({
      ok: true,
      superseded: 0,
    });
  });

  it('an unreadable conversation is invalid_input and changes nothing', async () => {
    const conversation = randomUUID();
    await saved(a, conversation);
    const before = await storedQuotes(reader, a.tenantId);

    const inputs: readonly unknown[] = [
      { conversation_ref: 'keine-kennung' },
      { conversation_ref: conversation, actor: 'voice' },
      {},
      null,
    ];
    for (const input of inputs) {
      const result = await withTenant(a.tenantId, (tx) =>
        // Absichtlich ungepruefte Eingabe: der Befehl prueft sie an seiner Grenze selbst.
        supersedeConversationQuotes(
          tx,
          input as SupersedeConversationQuotesInput,
          fixedDeps(at(1)),
        ),
      );
      expect(result, JSON.stringify(input)).toEqual({ ok: false, error: 'invalid_input' });
    }

    expect(await storedQuotes(reader, a.tenantId)).toEqual(before);
  });

  it('two restaurants: A cannot make the quotes of B with the same conversation invalid', async () => {
    const conversation = randomUUID();
    const quoteOfB = await saved(b, conversation);

    expect(await supersede(a.tenantId, { conversation_ref: conversation })).toEqual({
      ok: true,
      superseded: 0,
    });

    expect(await storedQuote(reader, b.tenantId, quoteOfB)).toMatchObject({ superseded_at: null });
    expect(await orderFromQuote(b.tenantId, quoteOfB, conversation, at(2))).toMatchObject({
      ok: true,
    });
  });

  it('two restaurants: the quotes of B do not count towards the limit of A', async () => {
    const conversation = randomUUID();
    for (let index = 0; index < QUOTE_LIMIT; index += 1) {
      await saved(b, conversation, minutesAfter(TUESDAY_NOON_BERLIN, index / 10));
    }
    for (let index = 0; index < QUOTE_LIMIT - 1; index += 1) {
      await saved(a, conversation, minutesAfter(TUESDAY_NOON_BERLIN, index / 10));
    }

    const tenthOfA = await saveQuote(
      a.tenantId,
      conversation,
      pickupDraft([{ dish: a.drink }]),
      at(2),
    );
    expect(tenthOfA).toMatchObject({ ok: true });
    const eleventhOfA = await saveQuote(
      a.tenantId,
      conversation,
      pickupDraft([{ dish: a.small }]),
      at(3),
    );
    expect(eleventhOfA).toEqual({ ok: false, error: 'quote_limit_reached' });
  });

  it('at the same time as creating from the quote: either quote_superseded or an order, never both', async () => {
    const conversation = randomUUID();
    const quoteId = await saved(a, conversation);
    const barrier = makeBarrier(2);

    const [superseded, created] = await Promise.all([
      withTenant<SupersedeConversationQuotesResult>(a.tenantId, (tx) =>
        supersedeConversationQuotes(
          barrieredTx(tx, barrier),
          { conversation_ref: conversation },
          fixedDeps(at(1)),
        ),
      ),
      withTenant<CreateOrderFromQuoteResult>(a.tenantId, (tx) =>
        createOrderFromQuote(
          barrieredTx(tx, barrier),
          { quote_id: quoteId, conversation_ref: conversation, actor: 'voice', channel: 'voice' },
          fixedDeps(at(1)),
        ),
      ),
    ]);

    expect(superseded).toEqual({ ok: true, superseded: 1 });
    const orders = await ordersWithKey(reader, a.tenantId, quoteKey(quoteId));
    if (created.ok) {
      expect(orders).toBe(1);
    } else {
      expect(created).toEqual({ ok: false, error: 'quote_superseded' });
      expect(orders).toBe(0);
    }
  });

  // Deterministisch: Das Abloesen ist fertig, aber noch nicht committet, wenn das Anlegen beginnt. Das Anlegen muss
  // warten und sieht danach ein ungueltiges Angebot.
  it('creating while superseding is still open waits and is quote_superseded, without an order', async () => {
    const conversation = randomUUID();
    const quoteId = await saved(a, conversation);

    const run = await firstHeldThenSecond<
      SupersedeConversationQuotesResult,
      CreateOrderFromQuoteResult
    >(
      (tx) => supersedeConversationQuotes(tx, { conversation_ref: conversation }, fixedDeps(at(1))),
      (tx) =>
        createOrderFromQuote(
          tx,
          { quote_id: quoteId, conversation_ref: conversation, actor: 'voice', channel: 'voice' },
          fixedDeps(at(1)),
        ),
    );

    expect(run.secondWaited).toBe(true);
    expect(run.first).toEqual({ ok: true, superseded: 1 });
    expect(run.second).toEqual({ ok: false, error: 'quote_superseded' });
    expect(await ordersWithKey(reader, a.tenantId, quoteKey(quoteId))).toBe(0);
  });

  // Umgekehrt: Das Anlegen ist offen, das Abloesen wartet. Die Bestellung bleibt, das Angebot ist danach ungueltig.
  it('superseding while creating is still open waits; the order stands', async () => {
    const conversation = randomUUID();
    const quoteId = await saved(a, conversation);

    const run = await firstHeldThenSecond<
      CreateOrderFromQuoteResult,
      SupersedeConversationQuotesResult
    >(
      (tx) =>
        createOrderFromQuote(
          tx,
          { quote_id: quoteId, conversation_ref: conversation, actor: 'voice', channel: 'voice' },
          fixedDeps(at(1)),
        ),
      (tx) => supersedeConversationQuotes(tx, { conversation_ref: conversation }, fixedDeps(at(1))),
    );

    expect(run.secondWaited).toBe(true);
    expect(run.first).toMatchObject({ ok: true });
    expect(run.second).toEqual({ ok: true, superseded: 1 });
    expect(await ordersWithKey(reader, a.tenantId, quoteKey(quoteId))).toBe(1);
  });
});
