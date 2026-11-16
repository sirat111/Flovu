import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { KeyedThrottleConfig } from '../src/throttle.js';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import { seedMenuFixture } from './helpers/menu-fixture.js';
import { SLOW_MACHINE_TIMEOUT_MS } from './helpers/throttle.js';

// Karte und Orte des Liefergebiets teilen sich einen Drossel-Topf je Geraet, je Tenant und global
// (ADR 0061 Punkt 8, Q52; Muster aus ADR 0036 D2): Standard 60 je Minute und Geraet, darueber 429 mit
// `Retry-After` und festem Body. Der Topf bremst die Lesewege der Bestellungen und die Suchen nicht. Die
// Uhr wird von Hand vorgestellt, keine Wartezeiten.

const START = new Date('2026-10-13T10:00:00.000Z');
const WINDOW_MS = 60_000;
const DEFAULT_LIMIT = 60;

type MasterDataRoute = '/api/menu' | '/api/delivery-places';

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

describe('master data throttle', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function restaurant(label: string): Promise<SessionFixture> {
    const menu = await seedMenuFixture(migrator, label);
    return seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: menu.session.tenant,
      now: START,
    });
  }

  function secondDevice(session: SessionFixture): Promise<SessionFixture> {
    return seedSignedInSession(migrator, { role: 'annahme', tenant: session.tenant, now: START });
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

  describe.each<MasterDataRoute>(['/api/menu', '/api/delivery-places'])('GET %s', (url) => {
    it('answers 429 with Retry-After and a fixed body once the device limit is reached', async () => {
      const s = await restaurant('Stammdaten Drossel Geraet');
      const other = await secondDevice(s);
      const clock = movableClock(START);
      const app = buildApp({ deps: clock.deps, masterDataThrottle: small() });
      try {
        expect(await codes(app, s, url, 2)).toEqual([200, 200]);

        const limited = await get(app, s, url);
        expect(limited.statusCode).toBe(429);
        expect(limited.headers['retry-after']).toBe('60');
        expect(limited.json()).toEqual({ error: 'too_many_requests' });

        // Je Geraet: ein anderes Geraet desselben Restaurants hat sein eigenes Budget.
        expect((await get(app, other, url)).statusCode).toBe(200);

        clock.advance(WINDOW_MS);
        expect((await get(app, s, url)).statusCode).toBe(200);
      } finally {
        await app.close();
      }
    });

    it('caps a tenant across its devices without slowing down another tenant', async () => {
      const a = await restaurant('Stammdaten Drossel A');
      const aSecond = await secondDevice(a);
      const b = await restaurant('Stammdaten Drossel B');
      const app = buildApp({
        deps: movableClock(START).deps,
        masterDataThrottle: small({ limit: 10, tenantLimit: 3 }),
      });
      try {
        expect(await codes(app, a, url, 2)).toEqual([200, 200]);
        expect(await codes(app, aSecond, url, 2)).toEqual([200, 429]);

        expect(await codes(app, b, url, 3)).toEqual([200, 200, 200]);
      } finally {
        await app.close();
      }
    });
  });

  it('menu and delivery places share one budget per device', async () => {
    const s = await restaurant('Stammdaten Drossel geteilt');
    const app = buildApp({ deps: movableClock(START).deps, masterDataThrottle: small() });
    try {
      expect((await get(app, s, '/api/menu')).statusCode).toBe(200);
      expect((await get(app, s, '/api/delivery-places')).statusCode).toBe(200);

      expect((await get(app, s, '/api/menu')).statusCode).toBe(429);
      expect((await get(app, s, '/api/delivery-places')).statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });

  it('does not slow down the order reads or the searches', async () => {
    const s = await restaurant('Stammdaten Drossel getrennt');
    const app = buildApp({ deps: movableClock(START).deps, masterDataThrottle: small() });
    try {
      await codes(app, s, '/api/menu', 2);
      expect((await get(app, s, '/api/delivery-places')).statusCode).toBe(429);

      expect((await get(app, s, '/api/orders?view=open')).statusCode).toBe(200);
      const menuSearch = await app.inject({
        method: 'POST',
        url: '/api/menu/search',
        headers: { cookie: s.cookie },
        payload: { query: 'margh' },
      });
      expect(menuSearch.statusCode).toBe(200);
      const streetSearch = await app.inject({
        method: 'POST',
        url: '/api/streets/search',
        headers: { cookie: s.cookie },
        payload: { prefix: 'Te' },
      });
      expect(streetSearch.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('logs only the event name and the tenant when the device limit bites', async () => {
    const s = await restaurant('Stammdaten Drossel Log');
    const lines: string[] = [];
    const app = buildApp({
      deps: movableClock(START).deps,
      masterDataThrottle: small(),
      log: collectingLog(lines),
    });
    try {
      await codes(app, s, '/api/menu', 4);
      const warnings = lines.filter((line) => line.includes('throttle.master_data.key_limited'));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(s.tenantId);
      for (const forbidden of [s.deviceId, s.userId, s.sessionToken]) {
        expect(warnings[0], `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
      }
    } finally {
      await app.close();
    }
  });

  it(
    'allows 60 reads per minute and device by default',
    async () => {
      const s = await restaurant('Stammdaten Drossel Standard');
      const app = buildApp({ deps: movableClock(START).deps });
      try {
        const allowed = await codes(app, s, '/api/delivery-places', DEFAULT_LIMIT);
        expect(allowed).toEqual(Array.from({ length: DEFAULT_LIMIT }, () => 200));
        expect((await get(app, s, '/api/menu')).statusCode).toBe(429);
      } finally {
        await app.close();
      }
    },
    SLOW_MACHINE_TIMEOUT_MS,
  );
});
