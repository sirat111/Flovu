// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen die gehaltene Transaktion des
// Tests und die Anfrage der Route wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { createOffer, updateOffer } from '@fluvo/core';
import type { LightMyRequestResponse } from 'fastify';
import { sql, withTenant, type Tx } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { CreateOfferBodySchema, CreateOfferResponseSchema, type ErrorReport } from '@fluvo/schemas';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { favouritesBody, seedOfferFixture, type OfferFixture } from './helpers/offer-fixture.js';

// Derselbe Idempotenz-Schluessel im selben Augenblick in zwei Anfragen (ADR 0065 Punkt 2): Beide finden ihn frei, die
// spaetere trifft beim Schreiben des Ereignisses auf die fruehere. Die Route meldet das als wiederholbaren Konflikt
// (409 `request_in_progress`), nie als Serverfehler — sonst wiederholte die Offline-Warteschlange der App endlos. Die
// Wiederholung derselben Aktion bekommt danach die Antwort der ersten. Kehrt der Konflikt fuer dasselbe Restaurant und
// dieselbe Route immer wieder, geht er einmal auf den Meldeweg. Zwei Restaurants teilen sich keinen Schluessel. Die
// Reihenfolge wird ohne feste Wartezeit erzwungen: Die erste
// Anfrage haelt ihre Transaktion offen, bis die Route nachweislich an deren Sperre wartet (`pg_blocking_pids`).
// Erfundene Testdaten.

const LOCK_WAIT_LIMIT_MS = 10_000;

interface Gate {
  readonly wait: Promise<void>;
  readonly open: () => void;
}

function gate(): Gate {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

const DEPS = { now: () => new Date(), newId: () => randomUUID() };

function collectingLog(lines: string[]) {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

describe('the same key in two requests at once', () => {
  let migrator: DbClient;
  let app: ReturnType<typeof buildApp>;
  let f: OfferFixture;
  let g: OfferFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    f = await seedOfferFixture(migrator, 'Gleichzeitig');
    g = await seedOfferFixture(migrator, 'Gleichzeitig Nachbar');
    app = buildApp();
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function pidOf(tx: Tx): Promise<number> {
    const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
    const pid = res.rows[0]?.pid;
    if (pid === undefined) throw new Error('test: no backend pid');
    return Number(pid);
  }

  // Wartet, bis irgendeine Verbindung an einer Sperre der Verbindung `holder` haengt.
  async function untilBlockedBy(holder: number): Promise<void> {
    const deadline = Date.now() + LOCK_WAIT_LIMIT_MS;
    while (Date.now() < deadline) {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`,
        [holder],
      );
      if (Number(res.rows[0]?.n ?? '0') > 0) return;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error(
      `test: no request waits on connection ${holder} after ${LOCK_WAIT_LIMIT_MS} ms`,
    );
  }

  // Die erste Anfrage laeuft im Test und haelt ihre Transaktion nach dem Befehl offen; die zweite kommt ueber die Route.
  async function race<T>(
    first: (tx: Tx) => Promise<T>,
    second: () => Promise<LightMyRequestResponse>,
    shop: OfferFixture = f,
  ) {
    const holding = gate();
    const release = gate();
    let holder = 0;
    const running = withTenant(shop.tenantId, async (tx) => {
      holder = await pidOf(tx);
      const result = await first(tx);
      holding.open();
      await release.wait;
      return result;
    });
    await Promise.race([holding.wait, running.then(() => undefined)]);
    const response = second();
    try {
      await untilBlockedBy(holder);
    } finally {
      release.open();
    }
    return { first: await running, response: await response };
  }

  function createAsOwner(tx: Tx, body: Record<string, unknown>, shop: OfferFixture = f) {
    return createOffer(
      tx,
      { ...CreateOfferBodySchema.parse(body), role: 'owner', actor: shop.owner.actor },
      DEPS,
    );
  }

  function postOffer(target: ReturnType<typeof buildApp>, owner: OfferFixture, body: object) {
    return target.inject({
      method: 'POST',
      url: '/api/offers',
      headers: { cookie: owner.owner.cookie },
      payload: body,
    });
  }

  async function offerCount(): Promise<number> {
    return runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ n: number }>(`select count(*)::int as n from offers`);
      return res.rows[0]?.n ?? -1;
    });
  }

  it('creating: the later request is 409 request_in_progress, its repeat gets the first offer', async () => {
    const body = favouritesBody(f, { name: 'Gleichzeitig (erfunden)' });
    const input = CreateOfferBodySchema.parse(body);
    const before = await offerCount();
    const { first, response } = await race(
      (tx) =>
        createOffer(
          tx,
          { ...input, role: 'owner', actor: f.owner.actor },
          { now: () => new Date(), newId: () => randomUUID() },
        ),
      () =>
        app.inject({
          method: 'POST',
          url: '/api/offers',
          headers: { cookie: f.owner.cookie },
          payload: body,
        }),
    );
    if (!first.ok) throw new Error(`test: first creation failed (${first.error})`);
    expect(response.statusCode).toBe(409);
    expect(response.headers['retry-after']).toBe('1');
    expect(response.json()).toEqual({ ok: false, error: 'request_in_progress' });
    expect(await offerCount()).toBe(before + 1);

    const repeat = await app.inject({
      method: 'POST',
      url: '/api/offers',
      headers: { cookie: f.owner.cookie },
      payload: body,
    });
    expect(repeat.statusCode).toBe(201);
    expect(CreateOfferResponseSchema.parse(repeat.json()).offerId).toBe(first.offerId);
    expect(await offerCount()).toBe(before + 1);
  });

  it('changing another offer under a key that is in use at the same moment is 409 as well', async () => {
    const created = async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/offers',
        headers: { cookie: f.owner.cookie },
        payload: favouritesBody(f),
      });
      return CreateOfferResponseSchema.parse(res.json()).offerId;
    };
    const one = await created();
    const other = await created();
    const key = `offer-update-${randomUUID()}`;
    const { first, response } = await race(
      (tx) =>
        updateOffer(
          tx,
          {
            role: 'owner',
            actor: f.owner.actor,
            offer_id: one,
            price_cents: 240,
            idempotency_key: key,
          },
          { now: () => new Date(), newId: () => randomUUID() },
        ),
      () =>
        app.inject({
          method: 'POST',
          url: `/api/offers/${other}`,
          headers: { cookie: f.owner.cookie },
          payload: { price_cents: 230, idempotency_key: key },
        }),
    );
    expect(first).toEqual({ ok: true, changed: true });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ ok: false, error: 'request_in_progress' });
    const prices = await runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ id: string; price_cents: number }>(
        `select id, price_cents from offers where id = any($1::uuid[])`,
        [[one, other]],
      );
      return Object.fromEntries(res.rows.map((r) => [r.id, r.price_cents]));
    });
    expect(prices).toEqual({ [one]: 240, [other]: 250 });
  });

  it('two restaurants with the same key at the same moment: both 201, neither waits for the other', async () => {
    const key = `offer-${randomUUID()}`;
    const bodyF = favouritesBody(f, { idempotency_key: key });
    const bodyG = favouritesBody(g, { idempotency_key: key });
    const holding = gate();
    const release = gate();
    // Das erste Restaurant haelt seine Transaktion mit dem Schluessel offen; das zweite kommt trotzdem ganz durch.
    const running = withTenant(f.tenantId, async (tx) => {
      const result = await createAsOwner(tx, bodyF);
      holding.open();
      await release.wait;
      return result;
    });
    await Promise.race([holding.wait, running.then(() => undefined)]);
    let neighbour: LightMyRequestResponse;
    try {
      neighbour = await postOffer(app, g, bodyG);
    } finally {
      release.open();
    }
    const first = await running;
    if (!first.ok) throw new Error(`test: first creation failed (${first.error})`);
    expect(neighbour.statusCode).toBe(201);
    const own = await postOffer(app, f, bodyF);
    expect(own.statusCode).toBe(201);
    expect(CreateOfferResponseSchema.parse(own.json()).offerId).toBe(first.offerId);
    expect(CreateOfferResponseSchema.parse(neighbour.json()).offerId).not.toBe(first.offerId);

    // Auch ueber die Route zugleich: keiner der beiden ist ein Konflikt.
    const shared = `offer-${randomUUID()}`;
    const both = await Promise.all([
      postOffer(app, f, favouritesBody(f, { idempotency_key: shared })),
      postOffer(app, g, favouritesBody(g, { idempotency_key: shared })),
    ]);
    expect(both.map((res) => res.statusCode)).toEqual([201, 201]);
  });

  it('a conflict that keeps recurring for the same restaurant and route is logged once and reported once, without ids of offers or keys', async () => {
    // Feste Uhr fuer Sitzung und Waechter: Das 60-s-Fenster haengt so nicht daran, wie schnell der Rechner ist.
    const fixedNow = new Date('2026-11-16T11:00:00.000Z');
    const shop = await seedOfferFixture(migrator, 'Gleichzeitig wiederkehrend', fixedNow);
    const lines: string[] = [];
    const reports: ErrorReport[] = [];
    const watched = buildApp({
      deps: {
        now: () => fixedNow,
        newId: () => randomUUID(),
        randomBytes: (size: number) => randomBytes(size),
      },
      log: collectingLog(lines),
      errorReporter: () => ({ report: (report: ErrorReport) => void reports.push(report) }),
      offerKeyConflictWatch: { threshold: 2, windowMs: 60_000, maxKeys: 100 },
    });
    const secrets: string[] = [];
    try {
      for (let i = 0; i < 3; i += 1) {
        const body = favouritesBody(shop, { name: `Wiederkehrend ${i} (erfunden)` });
        secrets.push(String(body.idempotency_key));
        const { first, response } = await race(
          (tx) => createAsOwner(tx, body, shop),
          () => postOffer(watched, shop, body),
          shop,
        );
        if (!first.ok) throw new Error(`test: first creation failed (${first.error})`);
        secrets.push(first.offerId);
        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({ ok: false, error: 'request_in_progress' });
      }
    } finally {
      await watched.close();
    }
    const unexpected = reports.filter((r) => r.kind === 'server.unexpected');
    expect(unexpected).toHaveLength(1);
    expect(unexpected[0]).toMatchObject({
      route: '/api/offers',
      tenant_id: shop.tenantId,
      error_type: 'ConcurrentKeyUseError',
    });
    expect(lines.filter((line) => line.includes('idempotency key used concurrently'))).toHaveLength(
      1,
    );
    expect(lines.filter((line) => line.includes('conflict keeps recurring'))).toHaveLength(1);
    const seen = [...lines, JSON.stringify(reports)].join(' ');
    for (const secret of [...secrets, 'Wiederkehrend']) expect(seen).not.toContain(secret);
  });
});
