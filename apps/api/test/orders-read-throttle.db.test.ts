import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { KeyedThrottleConfig } from '../src/throttle.js';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import { buildReceivedOrder } from './helpers/state-fixture.js';
import { SLOW_MACHINE_TIMEOUT_MS } from './helpers/throttle.js';

// Die Lesewege der Uebersicht (Liste, Detail, Verlauf) teilen sich einen Drossel-Topf je Geraet, je Tenant
// und global (ADR 0061 Punkt 8, Q52; Muster aus ADR 0036 D2): Standard 120 je Minute und Geraet, darueber
// 429 mit `Retry-After` und festem Body. Der Topf bremst weder die Stammdaten noch die Wege mit eigener
// oder ohne Bremse. Die Uhr wird von Hand vorgestellt, keine Wartezeiten.

const START = new Date('2026-10-13T10:00:00.000Z');
const WINDOW_MS = 60_000;
const DEFAULT_LIMIT = 120;

type ReadRoute = 'list' | 'detail' | 'history';

function pathOf(route: ReadRoute, orderId: string): string {
  if (route === 'list') return '/api/orders?view=open';
  if (route === 'detail') return `/api/orders/${orderId}`;
  return `/api/orders/${orderId}/history`;
}

function small(overrides: Partial<KeyedThrottleConfig> = {}): KeyedThrottleConfig {
  return { limit: 2, windowMs: WINDOW_MS, maxKeys: 100, globalLimit: 1_000, ...overrides };
}

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

interface Restaurant {
  readonly session: SessionFixture;
  readonly orderId: string;
}

describe('order read throttle', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function restaurant(): Promise<Restaurant> {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: START });
    const orderId = await buildReceivedOrder(migrator, session.tenantId);
    return { session, orderId };
  }

  function secondDevice(r: Restaurant): Promise<SessionFixture> {
    return seedSignedInSession(migrator, { role: 'annahme', tenant: r.session.tenant, now: START });
  }

  function get(app: ReturnType<typeof buildApp>, session: SessionFixture, url: string) {
    return app.inject({ method: 'GET', url, headers: { cookie: session.cookie } });
  }

  async function codes(
    app: ReturnType<typeof buildApp>,
    session: SessionFixture,
    url: string,
    count: number,
  ): Promise<number[]> {
    const result: number[] = [];
    for (let i = 0; i < count; i += 1) result.push((await get(app, session, url)).statusCode);
    return result;
  }

  describe.each<ReadRoute>(['list', 'detail', 'history'])('GET %s', (route) => {
    it('answers 429 with Retry-After and a fixed body once the device limit is reached', async () => {
      const r = await restaurant();
      const other = await secondDevice(r);
      const url = pathOf(route, r.orderId);
      const clock = movableClock(START);
      const app = buildApp({ deps: clock.deps, orderReadThrottle: small() });
      try {
        expect(await codes(app, r.session, url, 2)).toEqual([200, 200]);

        const limited = await get(app, r.session, url);
        expect(limited.statusCode).toBe(429);
        expect(limited.headers['retry-after']).toBe('60');
        expect(limited.json()).toEqual({ error: 'too_many_requests' });
        expect(limited.body).not.toContain(r.orderId);

        // Je Geraet: ein anderes Geraet desselben Restaurants hat sein eigenes Budget.
        expect((await get(app, other, url)).statusCode).toBe(200);

        clock.advance(WINDOW_MS);
        expect((await get(app, r.session, url)).statusCode).toBe(200);
      } finally {
        await app.close();
      }
    });

    it('caps a tenant across its devices without slowing down another tenant', async () => {
      const a = await restaurant();
      const aSecond = await secondDevice(a);
      const b = await restaurant();
      const app = buildApp({
        deps: movableClock(START).deps,
        orderReadThrottle: small({ limit: 10, tenantLimit: 3 }),
      });
      try {
        expect(await codes(app, a.session, pathOf(route, a.orderId), 2)).toEqual([200, 200]);
        expect(await codes(app, aSecond, pathOf(route, a.orderId), 2)).toEqual([200, 429]);

        expect(await codes(app, b.session, pathOf(route, b.orderId), 3)).toEqual([200, 200, 200]);
      } finally {
        await app.close();
      }
    });
  });

  it('list, detail and history share one budget per device', async () => {
    const r = await restaurant();
    const app = buildApp({
      deps: movableClock(START).deps,
      orderReadThrottle: small({ limit: 3 }),
    });
    try {
      const first = [
        (await get(app, r.session, pathOf('list', r.orderId))).statusCode,
        (await get(app, r.session, pathOf('detail', r.orderId))).statusCode,
        (await get(app, r.session, pathOf('history', r.orderId))).statusCode,
      ];
      expect(first).toEqual([200, 200, 200]);

      const after = [
        (await get(app, r.session, pathOf('list', r.orderId))).statusCode,
        (await get(app, r.session, pathOf('detail', r.orderId))).statusCode,
        (await get(app, r.session, pathOf('history', r.orderId))).statusCode,
      ];
      expect(after).toEqual([429, 429, 429]);
    } finally {
      await app.close();
    }
  });

  it('does not slow down the master data or the routes with their own or no throttle', async () => {
    const r = await restaurant();
    const app = buildApp({ deps: movableClock(START).deps, orderReadThrottle: small() });
    try {
      await codes(app, r.session, pathOf('list', r.orderId), 2);
      expect((await get(app, r.session, pathOf('detail', r.orderId))).statusCode).toBe(429);

      expect((await get(app, r.session, '/api/menu')).statusCode).not.toBe(429);
      expect((await get(app, r.session, '/api/delivery-places')).statusCode).not.toBe(429);
      expect((await get(app, r.session, `/api/orders/${r.orderId}/time`)).statusCode).not.toBe(429);
      expect((await get(app, r.session, '/api/orders/outage-snapshot')).statusCode).toBe(200);
      const search = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: r.session.cookie },
        payload: { phone_suffix: '50748' },
      });
      expect(search.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('logs only the event name and the tenant when the device limit bites', async () => {
    const r = await restaurant();
    const lines: string[] = [];
    const app = buildApp({
      deps: movableClock(START).deps,
      orderReadThrottle: small(),
      log: collectingLog(lines),
    });
    try {
      await codes(app, r.session, pathOf('detail', r.orderId), 4);
      const warnings = lines.filter((line) => line.includes('throttle.order_read.key_limited'));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(r.session.tenantId);
      for (const forbidden of [r.session.deviceId, r.session.userId, r.session.sessionToken]) {
        expect(warnings[0], `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
      }
    } finally {
      await app.close();
    }
  });

  // Gezaehlt wird vor der Pruefung von `view`: ohne `view` endet jede Anfrage mit 400, ohne Datenbankarbeit
  // der Route. So bleibt nur die Sitzungspruefung als Datenbankzugriff.
  it(
    'allows 120 reads per minute and device by default',
    async () => {
      const r = await restaurant();
      const app = buildApp({ deps: movableClock(START).deps });
      try {
        const allowed = await codes(app, r.session, '/api/orders', DEFAULT_LIMIT);
        expect(allowed.filter((code) => code === 429)).toEqual([]);
        expect((await get(app, r.session, pathOf('detail', r.orderId))).statusCode).toBe(429);
      } finally {
        await app.close();
      }
    },
    SLOW_MACHINE_TIMEOUT_MS,
  );
});
