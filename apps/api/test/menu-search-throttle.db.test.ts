import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { seedMenuFixture, type MenuFixture } from './helpers/menu-fixture.js';

// Die Artikelsuche wird beim Tippen oft aufgerufen und ist gedrosselt — mit einer eigenen Instanz,
// getrennt von der Rufnummernsuche (ADR 0036 D2): Standard 60 je Minute und Geraet, darueber 429 mit
// `Retry-After` und festem Body ohne Echo. Die Uhr wird von Hand vorgestellt, keine Wartezeiten.
//
// Gezaehlt wird vor der Body-Pruefung. Deshalb ist bis zur Grenze nur die erste Anfrage echt; die uebrigen
// tragen einen leeren Body und enden mit 400, ohne Transaktion und Suche. Je Anfrage bleibt nur die
// Sitzungspruefung als Datenbankzugriff. Das eigene Zeitlimit deckt einen langsamen Rechner ab, ohne die
// Aussage zu schwaechen: 60 Anfragen gehen durch, die 61. bekommt 429.

const START = new Date('2026-10-06T10:00:00.000Z');
const DEFAULT_LIMIT = 60;
const WINDOW_MS = 60_000;
const SLOW_MACHINE_TIMEOUT_MS = 60_000;
const QUERY = 'margh';

function movableClock(start: Date): { readonly deps: ApiDeps; advance(ms: number): void } {
  let now = start;
  return {
    deps: { now: () => now, newId: () => randomUUID(), randomBytes: (n) => randomBytes(n) },
    advance(ms: number): void {
      now = new Date(now.getTime() + ms);
    },
  };
}

describe('POST /api/menu/search throttle', () => {
  let migrator: DbClient;
  let f: MenuFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    f = await seedMenuFixture(migrator, 'Suche Drossel');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function signedIn(): Promise<SessionFixture> {
    return seedSignedInSession(migrator, { role: 'annahme', tenant: f.session.tenant, now: START });
  }

  function search(app: ReturnType<typeof buildApp>, s: SessionFixture) {
    return app.inject({
      method: 'POST',
      url: '/api/menu/search',
      headers: { cookie: s.cookie },
      payload: { query: QUERY },
    });
  }

  function emptySearch(app: ReturnType<typeof buildApp>, s: SessionFixture) {
    return app.inject({
      method: 'POST',
      url: '/api/menu/search',
      headers: { cookie: s.cookie },
      payload: {},
    });
  }

  async function burst(app: ReturnType<typeof buildApp>, s: SessionFixture, n: number) {
    const codes: number[] = [];
    for (let i = 0; i < n; i += 1) codes.push((await search(app, s)).statusCode);
    return codes;
  }

  it(
    'allows 60 searches per minute and device; then 429 with Retry-After and no echo',
    async () => {
      const s = await signedIn();
      const clock = movableClock(START);
      const app = buildApp({ deps: clock.deps });
      try {
        expect((await search(app, s)).statusCode).toBe(200);
        const codes: number[] = [];
        for (let i = 1; i < DEFAULT_LIMIT; i += 1)
          codes.push((await emptySearch(app, s)).statusCode);
        expect(codes).toEqual(Array.from({ length: DEFAULT_LIMIT - 1 }, () => 400));

        const limited = await search(app, s);
        expect(limited.statusCode).toBe(429);
        expect(limited.json()).toEqual({ error: 'too_many_requests' });
        expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
        expect(limited.body).not.toContain(QUERY);

        clock.advance(WINDOW_MS);
        expect((await search(app, s)).statusCode).toBe(200);
      } finally {
        await app.close();
      }
    },
    SLOW_MACHINE_TIMEOUT_MS,
  );

  it('has its own budget, separate from the phone number search and the menu', async () => {
    const s = await signedIn();
    const clock = movableClock(START);
    const app = buildApp({
      deps: clock.deps,
      menuSearchThrottle: { limit: 2, windowMs: WINDOW_MS, maxKeys: 100, globalLimit: 1_000 },
    });
    try {
      expect(await burst(app, s, 3)).toEqual([200, 200, 429]);
      const phone = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: s.cookie },
        payload: { phone_suffix: '50748' },
      });
      expect(phone.statusCode).toBe(200);
      const menu = await app.inject({
        method: 'GET',
        url: '/api/menu',
        headers: { cookie: s.cookie },
      });
      expect(menu.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('caps a tenant across its devices without slowing down another tenant', async () => {
    const first = await signedIn();
    const second = await signedIn();
    const other = await seedMenuFixture(migrator, 'Suche Drossel Fremd');
    const otherSession = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: other.session.tenant,
      now: START,
    });
    const clock = movableClock(START);
    const app = buildApp({
      deps: clock.deps,
      menuSearchThrottle: {
        limit: 10,
        tenantLimit: 3,
        windowMs: WINDOW_MS,
        maxKeys: 100,
        globalLimit: 1_000,
      },
    });
    try {
      expect(await burst(app, first, 2)).toEqual([200, 200]);
      expect(await burst(app, second, 2)).toEqual([200, 429]);
      expect((await search(app, otherSession)).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
