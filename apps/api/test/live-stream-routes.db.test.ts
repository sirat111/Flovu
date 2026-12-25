import { randomUUID } from 'node:crypto';
import { openCallbackTicket } from '@fluvo/core';
import {
  createTenantSignals,
  notifyTenantChanged,
  withTenant,
  type TenantSignals,
} from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  signalBarrier,
  type DbClient,
} from '@fluvo/db/testing';
import { LIVE_STREAM_BEAT_MS } from '@fluvo/schemas';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { LIVE_SESSION_CHECK_MS } from '../src/live-lines.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../src/plugins/auth.js';
import { CONTENT_SECURITY_POLICY } from '../src/plugins/security-headers.js';
import { createStaffAccessStore } from '../src/staff-access/session-store.js';
import { unknownSessionCookie } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import {
  fakeSignals,
  listenLocally,
  openLine,
  tickerByHand,
  type OpenedLine,
  type TickerByHand,
} from './helpers/live-line.js';
import { orderInput, placeOrder } from './helpers/printing-fixture.js';
import {
  deps,
  NOW,
  seedReprintRestaurant,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';
import { accessNameHeader } from './helpers/staff-access-name.js';
import { redeemTicket } from './helpers/staff-access-redeem.js';

// `GET /api/live/stream` (ADR 0076) ueber einen echten HTTP-Port: Die Leitung sagt nur „neu laden“, nie was. NOTIFY umgeht
// RLS, darum der Zwei-Tenant-Beleg mit echten Kern-Befehlen gegen PostgreSQL. Takte loest der Test von Hand aus.

const PHONE = '+49 30 23125 784';

// Der Server hat bemerkt, dass diese Antwort zu Ende ist, gleich ob geordnet oder abgerissen.
const closeOf = (reply: FastifyReply): Promise<void> =>
  new Promise((resolve) => reply.raw.once('close', () => resolve()));

describe('GET /api/live/stream', () => {
  let migrator: DbClient;
  let shop: ReprintRestaurant;
  let other: ReprintRestaurant;
  let apps: FastifyInstance[] = [];
  let lines: OpenedLine[] = [];
  let clock: TickerByHand;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  beforeEach(async () => {
    apps = [];
    lines = [];
    clock = tickerByHand();
    shop = await seedReprintRestaurant(migrator, { printer: false });
    other = await seedReprintRestaurant(migrator, { printer: false });
  });

  afterEach(async () => {
    for (const line of lines) line.leave();
    for (const app of apps) await app.close();
  });

  async function serve(options: BuildAppOptions): Promise<number> {
    const app = buildApp({ deps, ...options });
    apps.push(app);
    return listenLocally(app);
  }

  // Mit der echten lauschenden Verbindung; kommt erst zurueck, wenn sie steht.
  async function serveListening(): Promise<{ port: number; signals: TenantSignals }> {
    let connected: () => void = () => undefined;
    const up = new Promise<void>((resolve) => {
      connected = resolve;
    });
    const created: TenantSignals[] = [];
    const port = await serve({
      live: {
        ticker: clock.ticker,
        createSignals: (onNotice) => {
          const signals = createTenantSignals({
            onNotice: (notice) => {
              onNotice(notice);
              if (notice.kind === 'connected') connected();
            },
          });
          created.push(signals);
          return signals;
        },
      },
    });
    await up;
    const [signals] = created;
    if (signals === undefined) throw new Error('Testaufbau: keine Signalquelle');
    return { port, signals };
  }

  async function line(
    port: number,
    of: ReprintRestaurant = shop,
    headers: Record<string, string> = {},
  ): Promise<OpenedLine> {
    const opened = await openLine(port, { cookie: of.session.cookie, ...headers });
    lines.push(opened);
    return opened;
  }

  const post = (port: number, path: string, body?: unknown) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: {
        cookie: shop.session.cookie,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const changedBy = (of: ReprintRestaurant) => withTenant(of.tenantId, notifyTenantChanged);

  describe('what it says', () => {
    it('is an event stream that begins with ready and keeps the security headers', async () => {
      const { port } = await serveListening();
      const opened = await line(port);
      expect(await opened.received(1)).toEqual(['ready']);
      expect(opened.status).toBe(200);
      expect(opened.headers).toMatchObject({
        'content-type': expect.stringMatching(/^text\/event-stream/),
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
        // Bliebe die Verbindung nach dem Ende ruhend offen, wartete der Server beim Beenden je nach Ablauf auf sie.
        connection: 'close',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'content-security-policy': CONTENT_SECURITY_POLICY,
      });
    });

    // Verdichtet hielte eine Zwischenstufe die kurzen Zeilen zurueck, bis genug beisammen ist.
    it('is never compressed, whatever the browser offers', async () => {
      const { port } = await serveListening();
      const opened = await line(port, shop, { 'accept-encoding': 'gzip, deflate, br, zstd' });
      expect(await opened.received(1)).toEqual(['ready']);
      expect(opened.headers['content-encoding']).toBeUndefined();
      await changedBy(shop);
      expect(await opened.received(2)).toEqual(['ready', 'reload']);
    });

    it('an order tells its own restaurant to reload and no other', async () => {
      const { port, signals } = await serveListening();
      const [mine, theirs] = [await line(port), await line(port, other)];
      await Promise.all([mine.received(1), theirs.received(1)]);

      await placeOrder(shop.restaurant, orderInput(shop.restaurant, 'delivery'), NOW);
      expect(await mine.received(2)).toEqual(['ready', 'reload']);

      // Das andere Restaurant hoert genau seine eigene Aenderung; der Herzschlag schliesst beide Folgen ab.
      await changedBy(other);
      await signalBarrier(signals);
      await theirs.received(2);
      await clock.fire(LIVE_STREAM_BEAT_MS);
      expect(await theirs.received(3)).toEqual(['ready', 'reload', 'beat']);
      expect(await mine.received(3)).toEqual(['ready', 'reload', 'beat']);
    });

    it('a new and a resolved callback ticket tell only their restaurant to reload', async () => {
      const { port } = await serveListening();
      const [mine, theirs] = [await line(port), await line(port, other)];
      await Promise.all([mine.received(1), theirs.received(1)]);

      const opened = await withTenant(shop.tenantId, (tx) =>
        openCallbackTicket(
          tx,
          { conversation_ref: randomUUID(), reason: 'other', callback_phone: PHONE },
          deps,
        ),
      );
      if (!opened.ok) throw new Error('Testaufbau: Zettel abgelehnt');
      expect(await mine.received(2)).toEqual(['ready', 'reload']);

      const resolved = await post(port, `/api/callback-tickets/${opened.ticket_id}/resolve`, {});
      expect(resolved.status).toBe(200);
      expect(await mine.received(3)).toEqual(['ready', 'reload', 'reload']);

      await clock.fire(LIVE_STREAM_BEAT_MS);
      expect(await theirs.received(2)).toEqual(['ready', 'beat']);
    });

    it('carries nothing but event names and a data line without content', async () => {
      const { port } = await serveListening();
      const opened = await line(port);
      await opened.received(1);
      await placeOrder(shop.restaurant, orderInput(shop.restaurant, 'delivery'), NOW);
      await opened.received(2);
      await clock.fire(LIVE_STREAM_BEAT_MS);
      await opened.received(3);
      expect(opened.text()).toMatch(
        /^retry: \d+\nevent: ready\ndata: 1\n\nevent: reload\ndata: 1\n\nevent: beat\ndata: 1\n\n$/,
      );
    });
  });

  describe('who gets one', () => {
    it('answers 401 without a session and with an unknown one', async () => {
      const port = await serve({ live: { createSignals: fakeSignals().create } });
      for (const headers of [{}, { cookie: unknownSessionCookie() }]) {
        const refused = await openLine(port, headers);
        lines.push(refused);
        expect(refused.status).toBe(401);
      }
    });

    it('refuses the operator inside the restaurant', async () => {
      const store = createStaffAccessStore({ randomBytes: (size) => deps.randomBytes(size) });
      const ticket = store.issueTicket(
        {
          accountId: randomUUID(),
          tenantId: shop.tenantId,
          credentialsMark: '2026-12-14 08:00:00.123456+00',
        },
        NOW,
      );
      const redeemed = redeemTicket(store, ticket, NOW);
      if (redeemed === null) throw new Error('Testaufbau: Ticket nicht eingeloest');
      const signals = fakeSignals();
      const port = await serve({
        live: { createSignals: signals.create },
        operator: {
          host: 'betreiber.test',
          port: 443,
          totpKey: Buffer.alloc(32, 7),
          checkSession: async () => true,
          customerAccess: {
            store,
            audit: async () => undefined,
            restaurantOrigin: 'https://app.flovu.test',
          },
        },
      });
      const refused = await openLine(port, {
        cookie: `${STAFF_ACCESS_COOKIE_NAME}=${redeemed.session}`,
        ...accessNameHeader(shop.tenantId, NOW),
      });
      lines.push(refused);
      expect(refused.status).toBe(403);
      expect(signals.subscriberCount()).toBe(0);
    });

    it('refuses a reader from elsewhere and takes the own origin', async () => {
      const signals = fakeSignals();
      const port = await serve({
        corsOrigins: new Set(['https://erlaubt.test']),
        live: { createSignals: signals.create },
      });
      const statusWith = async (headers: Record<string, string>) =>
        (await line(port, shop, headers)).status;
      for (const site of ['cross-site', 'same-site', 'none']) {
        expect(await statusWith({ 'sec-fetch-site': site })).toBe(403);
      }
      expect(await statusWith({ origin: 'https://fremd.test' })).toBe(403);
      expect(await statusWith({ origin: 'null' })).toBe(403);
      expect(signals.subscriberCount()).toBe(0);

      expect(await statusWith({ 'sec-fetch-site': 'same-origin' })).toBe(200);
      expect(await statusWith({ origin: `http://127.0.0.1:${port}` })).toBe(200);
      expect(await statusWith({ origin: 'https://erlaubt.test' })).toBe(200);
    });

    it('answers 503 while nobody listens for changes, and without the option', async () => {
      const signals = fakeSignals();
      signals.lose();
      const port = await serve({ live: { createSignals: signals.create } });
      const refused = await line(port);
      expect(refused.status).toBe(503);
      expect(refused.headers['retry-after']).toBe('5');
      signals.restore();
      expect((await line(port)).status).toBe(200);

      expect((await line(await serve({}))).status).toBe(503);
    });

    it('a HEAD request opens nothing', async () => {
      const signals = fakeSignals();
      const port = await serve({ live: { createSignals: signals.create } });
      const answer = await fetch(`http://127.0.0.1:${port}/api/live/stream`, {
        method: 'HEAD',
        headers: { cookie: shop.session.cookie },
      });
      expect(answer.status).toBe(404);
      expect(signals.subscriberCount()).toBe(0);
    });
  });

  describe('when it ends', () => {
    it('a sign-out closes it at the next check, and only it', async () => {
      const { port } = await serveListening();
      const [mine, theirs] = [await line(port), await line(port, other)];
      await Promise.all([mine.received(1), theirs.received(1)]);
      await clock.fire(LIVE_SESSION_CHECK_MS);
      await changedBy(shop);
      await mine.received(2);

      expect((await post(port, '/api/auth/logout')).ok).toBe(true);
      await clock.fire(LIVE_SESSION_CHECK_MS);
      await mine.ended;
      expect(mine.events()).toEqual(['ready', 'reload']);
      await clock.fire(LIVE_STREAM_BEAT_MS);
      expect(await theirs.received(2)).toEqual(['ready', 'beat']);
    });

    it('a revoked device and an expired session close it at the next check', async () => {
      const moving = movableClock(NOW);
      const signals = fakeSignals();
      const port = await serve({
        deps: moving.deps,
        live: { createSignals: signals.create, ticker: clock.ticker },
      });
      const [revoked, expired] = [await line(port), await line(port, other)];
      await runAsTenant(migrator, shop.tenantId, async () => {
        await migrator.query(`update devices set revoked_at = $1 where id = $2`, [
          NOW,
          shop.session.deviceId,
        ]);
      });
      await clock.fire(LIVE_SESSION_CHECK_MS);
      await revoked.ended;
      expect(signals.subscriberCount()).toBe(1);

      moving.advance(25 * 60 * 60 * 1000);
      await clock.fire(LIVE_SESSION_CHECK_MS);
      await expired.ended;
      expect(signals.subscriberCount()).toBe(0);
    });

    it('a loss of the signal connection closes every line', async () => {
      const signals = fakeSignals();
      const port = await serve({ live: { createSignals: signals.create } });
      const opened = [await line(port), await line(port), await line(port, other)];
      signals.lose();
      await Promise.all(opened.map((one) => one.ended));
      expect((await line(port)).status).toBe(503);
    });

    it('refuses too many lines with 429 and frees the place when a reader leaves', async () => {
      const signals = fakeSignals();
      const closed: Promise<void>[] = [];
      const app = buildApp({
        deps,
        live: {
          createSignals: signals.create,
          limits: { perDevice: 2, perTenant: 2, total: 3 },
        },
      });
      apps.push(app);
      app.addHook('onRequest', async (_request, reply) => {
        closed.push(closeOf(reply));
      });
      const port = await listenLocally(app);
      const first = await line(port);
      expect((await line(port)).status).toBe(200);
      const refused = await line(port);
      expect(refused.status).toBe(429);
      expect(refused.headers['retry-after']).toBe('30');
      expect((await line(port, other)).status).toBe(200);
      expect((await line(port, other)).status).toBe(429);

      first.leave();
      await closed[0];
      expect(signals.subscriberCount()).toBe(2);
      expect((await line(port)).status).toBe(200);
      expect((await line(port)).status).toBe(429);
    });

    it('keeps no place for a reader that left before the answer', async () => {
      const signals = fakeSignals();
      const app = buildApp({
        deps,
        live: { createSignals: signals.create, ticker: clock.ticker },
      });
      apps.push(app);
      let opened: () => void = () => undefined;
      const handled = new Promise<void>((resolve) => {
        opened = resolve;
      });
      // Vor dem Handler: Der Empfaenger ist schon weg, wenn die Leitung aufgehen will.
      app.addHook('preHandler', async (request, reply) => {
        const gone = closeOf(reply);
        request.raw.socket.destroy();
        await gone;
      });
      app.addHook('onSend', async () => {
        opened();
      });
      const port = await listenLocally(app);
      await expect(openLine(port, { cookie: shop.session.cookie })).rejects.toThrow();
      await handled;
      await app.close();
      expect(signals.subscriberCount()).toBe(0);
      expect(clock.scheduled()).toEqual([]);
    });

    it('shutting down ends open lines at once', async () => {
      const { port } = await serveListening();
      const opened = [await line(port), await line(port, other)];
      await Promise.all(opened.map((one) => one.received(1)));
      const started = performance.now();
      await apps[0]?.close();
      await Promise.all(opened.map((one) => one.ended));
      // Weit unter den 10 s, nach denen der Server sich hart beendet, und unter jeder Keep-Alive-Frist.
      expect(performance.now() - started).toBeLessThan(3_000);
    });
  });

  it('writes neither opening nor duration of a line to the log', async () => {
    const written: string[] = [];
    const port = await serve({
      live: { createSignals: fakeSignals().create },
      log: { level: 'info', stream: { write: (text) => void written.push(text) } },
    });
    const opened = await line(port);
    await opened.received(1);
    await fetch(`http://127.0.0.1:${port}/api/live/state`, {
      headers: { cookie: shop.session.cookie },
    });
    opened.leave();
    await apps[0]?.close();
    const text = written.join('');
    expect(text).toContain('/api/live/state');
    expect(text).not.toContain('/api/live/stream');
    expect(text).not.toContain('prematurely');
    expect(text.match(/responseTime/g)).toHaveLength(1);
    expect(text).not.toContain(shop.session.deviceId);
  });
});
