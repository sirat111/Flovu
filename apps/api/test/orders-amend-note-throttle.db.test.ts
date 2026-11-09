import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// Aendern und Notiz sind gedrosselt wie Suche und Vorschau: 60 je Minute und Geraet, darueber 429 mit
// `Retry-After` und festem Body ohne Echo der Eingabe. Die Uhr wird von Hand vorgestellt, keine Wartezeiten.
//
// Gezaehlt wird vor der Body-Pruefung. Deshalb tragen die Anfragen bis zur Grenze einen leeren Body: Sie
// enden mit 400, ohne dass der Befehl eine Transaktion oeffnet. Je Anfrage bleibt nur die Sitzungspruefung
// als Datenbankzugriff, und der Test kostet kaum mehr als 61 Leseabfragen. Das eigene Zeitlimit deckt einen
// langsamen Rechner ab, ohne die Aussage zu schwaechen.

const DEFAULT_LIMIT = 60;
const WINDOW_MS = 60_000;
const SLOW_MACHINE_TIMEOUT_MS = 60_000;
// Dienstag, 12:00 Berlin.
const START = new Date('2026-10-06T10:00:00.000Z');
// Erfunden; darf in der 429-Antwort nicht auftauchen.
const SECRET_TEXT = 'Klingel Drosselweg Seitentor (erfunden)';

function movableClock(start: Date): { readonly deps: ApiDeps; advance(ms: number): void } {
  let now = start;
  return {
    deps: { now: () => now, newId: () => randomUUID(), randomBytes: (n) => randomBytes(n) },
    advance(ms: number): void {
      now = new Date(now.getTime() + ms);
    },
  };
}

type Route = 'amend' | 'note';

function secretPayload(route: Route): Record<string, unknown> {
  return route === 'note'
    ? { idempotency_key: `throttle-${randomUUID()}`, note: SECRET_TEXT }
    : {
        idempotency_key: `throttle-${randomUUID()}`,
        items: [
          { item_id: randomUUID(), variant_id: randomUUID(), quantity: 1, note: SECRET_TEXT },
        ],
      };
}

describe.each<Route>(['amend', 'note'])('POST /api/orders/:id/%s throttle', (route) => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function send(
    app: ReturnType<typeof buildApp>,
    session: SessionFixture,
    orderId: string,
    payload: Record<string, unknown>,
  ) {
    return app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/${route}`,
      headers: { cookie: session.cookie },
      payload,
    });
  }

  it(
    'allows 60 calls per minute and device; then 429 with Retry-After and no echo',
    async () => {
      const session = await seedSignedInSession(migrator, { role: 'annahme', now: START });
      const otherDevice = await seedSignedInSession(migrator, {
        role: 'annahme',
        tenant: session.tenant,
        now: START,
      });
      const orderId = randomUUID();
      const clock = movableClock(START);
      const app = buildApp({ deps: clock.deps });
      try {
        const codes: number[] = [];
        for (let i = 0; i < DEFAULT_LIMIT; i += 1) {
          codes.push((await send(app, session, orderId, {})).statusCode);
        }
        expect(codes.filter((code) => code === 429)).toEqual([]);

        const limited = await send(app, session, orderId, secretPayload(route));
        expect(limited.statusCode).toBe(429);
        expect(limited.json()).toEqual({ error: 'too_many_requests' });
        expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
        expect(limited.body).not.toContain(SECRET_TEXT);
        expect(limited.body).not.toContain(orderId);

        // Je Geraet: ein anderes Geraet desselben Restaurants hat sein eigenes Budget.
        expect((await send(app, otherDevice, orderId, {})).statusCode).not.toBe(429);

        clock.advance(WINDOW_MS);
        expect((await send(app, session, orderId, {})).statusCode).not.toBe(429);
      } finally {
        await app.close();
      }
    },
    SLOW_MACHINE_TIMEOUT_MS,
  );
});

describe('POST /api/orders/:id/amend and /note throttle', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it(
    'have separate budgets: an exhausted amend budget does not slow down the note',
    async () => {
      const session = await seedSignedInSession(migrator, { role: 'annahme', now: START });
      const orderId = randomUUID();
      const app = buildApp({ deps: movableClock(START).deps });
      const send = (route: Route) =>
        app.inject({
          method: 'POST',
          url: `/api/orders/${orderId}/${route}`,
          headers: { cookie: session.cookie },
          payload: {},
        });
      try {
        for (let i = 0; i < DEFAULT_LIMIT; i += 1) await send('amend');
        expect((await send('amend')).statusCode).toBe(429);

        expect((await send('note')).statusCode).not.toBe(429);
      } finally {
        await app.close();
      }
    },
    SLOW_MACHINE_TIMEOUT_MS,
  );
});
