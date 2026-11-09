import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import {
  seedPreviewFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  TUESDAY_NOON_BERLIN,
  type PreviewFixture,
} from './helpers/preview-fixture.js';

// Die Vorschau wird beim Tippen oft aufgerufen und ist deshalb gedrosselt — mit einer eigenen Instanz,
// getrennt von der Rufnummernsuche (ADR 0036 D2): Standard 60 je Minute und Geraet, darueber 429 mit
// `Retry-After` und festem Body ohne Echo. Die Uhr wird von Hand vorgestellt, keine Wartezeiten.
//
// Gezaehlt wird vor der Body-Pruefung. Deshalb ist bis zur Grenze nur die erste Anfrage echt; die uebrigen
// tragen einen leeren Body und enden mit 400, ohne Transaktion und Rechnung. Je Anfrage bleibt nur die
// Sitzungspruefung als Datenbankzugriff. Das eigene Zeitlimit deckt einen langsamen Rechner ab, ohne die
// Aussage zu schwaechen: 60 Anfragen gehen durch, die 61. bekommt 429.

const DEFAULT_LIMIT = 60;
const WINDOW_MS = 60_000;
const SLOW_MACHINE_TIMEOUT_MS = 60_000;

function movableClock(start: Date): { readonly deps: ApiDeps; advance(ms: number): void } {
  let now = start;
  return {
    deps: { now: () => now, newId: () => randomUUID(), randomBytes: (n) => randomBytes(n) },
    advance(ms: number): void {
      now = new Date(now.getTime() + ms);
    },
  };
}

describe('POST /api/orders/preview throttle', () => {
  let migrator: DbClient;
  let f: PreviewFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    f = await seedPreviewFixture(migrator, 'Vorschau Drossel');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function preview(app: ReturnType<typeof buildApp>, session: SessionFixture) {
    return app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { cookie: session.cookie },
      payload: {
        order_type: 'delivery',
        items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }],
        delivery_address: { postal_code: '99901' },
      },
    });
  }

  function emptyPreview(app: ReturnType<typeof buildApp>, session: SessionFixture) {
    return app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { cookie: session.cookie },
      payload: {},
    });
  }

  async function burst(app: ReturnType<typeof buildApp>, s: SessionFixture, n: number) {
    const codes: number[] = [];
    for (let i = 0; i < n; i += 1) codes.push((await preview(app, s)).statusCode);
    return codes;
  }

  it(
    'allows 60 previews per minute and device; then 429 with Retry-After and no echo',
    async () => {
      const s = await seedSignedInSession(migrator, {
        role: 'annahme',
        tenant: f.session.tenant,
        now: TUESDAY_BEFORE_OPEN_BERLIN,
      });
      const clock = movableClock(TUESDAY_NOON_BERLIN);
      const app = buildApp({ deps: clock.deps });
      try {
        expect((await preview(app, s)).statusCode).toBe(200);
        const codes: number[] = [];
        for (let i = 1; i < DEFAULT_LIMIT; i += 1)
          codes.push((await emptyPreview(app, s)).statusCode);
        expect(codes).toEqual(Array.from({ length: DEFAULT_LIMIT - 1 }, () => 400));

        const limited = await preview(app, s);
        expect(limited.statusCode).toBe(429);
        expect(limited.json()).toEqual({ error: 'too_many_requests' });
        expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
        expect(limited.body).not.toContain('99901');

        clock.advance(WINDOW_MS);
        expect((await preview(app, s)).statusCode).toBe(200);
      } finally {
        await app.close();
      }
    },
    SLOW_MACHINE_TIMEOUT_MS,
  );

  it('has its own budget, separate from the phone number search', async () => {
    const s = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: f.session.tenant,
      now: TUESDAY_BEFORE_OPEN_BERLIN,
    });
    const clock = movableClock(TUESDAY_NOON_BERLIN);
    const app = buildApp({
      deps: clock.deps,
      previewThrottle: { limit: 2, windowMs: WINDOW_MS, maxKeys: 100, globalLimit: 1_000 },
    });
    try {
      expect(await burst(app, s, 3)).toEqual([200, 200, 429]);
      const search = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: s.cookie },
        payload: { phone_suffix: '50748' },
      });
      expect(search.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('caps a tenant across its devices without slowing down another tenant', async () => {
    const first = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: f.session.tenant,
      now: TUESDAY_BEFORE_OPEN_BERLIN,
    });
    const second = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: f.session.tenant,
      now: TUESDAY_BEFORE_OPEN_BERLIN,
    });
    const other = await seedPreviewFixture(migrator, 'Vorschau Drossel Fremd');
    const clock = movableClock(TUESDAY_NOON_BERLIN);
    const app = buildApp({
      deps: clock.deps,
      previewThrottle: {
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
      expect((await preview(app, other.session)).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
