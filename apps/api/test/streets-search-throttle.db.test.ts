import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import {
  seedDeliveryFixture,
  seedDeliveryStreets,
  type DeliveryFixture,
} from './helpers/delivery-fixture.js';
import { movableClock } from './helpers/clock.js';

// Die Straßensuche wird beim Tippen oft aufgerufen und ist gedrosselt — mit einer eigenen Instanz,
// getrennt von Rufnummern- und Artikelsuche (ADR 0036 D2): Standard 60 je Minute und Gerät, darüber
// 429 mit `Retry-After` und festem Body ohne Echo. Die Uhr wird von Hand vorgestellt.

const START = new Date('2026-10-06T10:00:00.000Z');
const DEFAULT_LIMIT = 60;
const WINDOW_MS = 60_000;
const PREFIX = 'lindenw';
// Die volle Minute sind 62 echte Suchen gegen die Datenbank, eine nach der anderen. Allein dauert das rund eine
// Sekunde; unter voller Last aller DB-Tests neben anderen Läufen wird es ein Vielfaches davon. Diese Grenze lässt
// dafür Raum und meldet einen Hänger weiterhin.
const FULL_MINUTE_TIMEOUT_MS = 60_000;

describe('POST /api/streets/search throttle', () => {
  let migrator: DbClient;
  let f: DeliveryFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    await seedDeliveryStreets(migrator);
    f = await seedDeliveryFixture(migrator, 'Strassen Drossel');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function signedIn(tenant = f.session.tenant): Promise<SessionFixture> {
    return seedSignedInSession(migrator, { role: 'annahme', tenant, now: START });
  }

  function search(app: ReturnType<typeof buildApp>, s: SessionFixture) {
    return app.inject({
      method: 'POST',
      url: '/api/streets/search',
      headers: { cookie: s.cookie },
      payload: { prefix: PREFIX },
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
        expect(await burst(app, s, DEFAULT_LIMIT)).toEqual(
          Array.from({ length: DEFAULT_LIMIT }, () => 200),
        );
        const limited = await search(app, s);
        expect(limited.statusCode).toBe(429);
        expect(limited.json()).toEqual({ error: 'too_many_requests' });
        expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
        expect(limited.body).not.toContain(PREFIX);
        clock.advance(WINDOW_MS);
        expect((await search(app, s)).statusCode).toBe(200);
      } finally {
        await app.close();
      }
    },
    FULL_MINUTE_TIMEOUT_MS,
  );

  it('has its own budget, separate from the item search and the places', async () => {
    const s = await signedIn();
    const clock = movableClock(START);
    const app = buildApp({
      deps: clock.deps,
      streetSearchThrottle: { limit: 2, windowMs: WINDOW_MS, maxKeys: 100, globalLimit: 1_000 },
    });
    try {
      expect(await burst(app, s, 3)).toEqual([200, 200, 429]);
      const menu = await app.inject({
        method: 'POST',
        url: '/api/menu/search',
        headers: { cookie: s.cookie },
        payload: { query: 'pizza' },
      });
      expect(menu.statusCode).toBe(200);
      const places = await app.inject({
        method: 'GET',
        url: '/api/delivery-places',
        headers: { cookie: s.cookie },
      });
      expect(places.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('caps a tenant across its devices without slowing down another tenant', async () => {
    const first = await signedIn();
    const second = await signedIn();
    const other = await seedDeliveryFixture(migrator, 'Strassen Drossel Fremd');
    const otherSession = await signedIn(other.session.tenant);
    const clock = movableClock(START);
    const app = buildApp({
      deps: clock.deps,
      streetSearchThrottle: {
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
