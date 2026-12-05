import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import { SLOW_MACHINE_TIMEOUT_MS } from './helpers/throttle.js';

// Die Wahl aus dem Pflicht-Hinweis ist je Gerät gedrosselt wie der geänderte Bon: 60 je Minute, darüber 429 mit `Retry-After` und festem
// Body ohne Echo. Gezählt wird vor der Body-Prüfung, deshalb tragen die Anfragen bis zur Grenze einen leeren Body und
// enden mit 400, ohne dass die Route eine Transaktion öffnet. Die Uhr wird von Hand vorgestellt.

const DEFAULT_LIMIT = 60;
const WINDOW_MS = 60_000;
const START = new Date('2026-10-06T10:00:00.000Z');

describe('POST /api/orders/:id/reprint-decision throttle', () => {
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
    route: 'reprint-decision' | 'changed-bon',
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
      const key = `throttle-${randomUUID()}`;
      const clock = movableClock(START);
      const app = buildApp({ deps: clock.deps });
      try {
        const codes: number[] = [];
        for (let i = 0; i < DEFAULT_LIMIT; i += 1) {
          codes.push((await send(app, session, orderId, 'reprint-decision', {})).statusCode);
        }
        expect(codes.filter((code) => code === 429)).toEqual([]);

        const limited = await send(app, session, orderId, 'reprint-decision', {
          decision: 'printed',
          reason: 'amount',
          idempotency_key: key,
        });
        expect(limited.statusCode).toBe(429);
        expect(limited.json()).toEqual({ error: 'too_many_requests' });
        expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
        expect(limited.body).not.toContain(orderId);
        expect(limited.body).not.toContain(key);

        // Je Gerät: ein anderes Gerät desselben Restaurants hat sein eigenes Budget.
        expect((await send(app, otherDevice, orderId, 'reprint-decision', {})).statusCode).not.toBe(
          429,
        );
        // Eigenes Budget je Route: Der geänderte Bon ist nicht mitgebremst.
        expect((await send(app, session, orderId, 'changed-bon', {})).statusCode).not.toBe(429);

        clock.advance(WINDOW_MS);
        expect((await send(app, session, orderId, 'reprint-decision', {})).statusCode).not.toBe(
          429,
        );
      } finally {
        await app.close();
      }
    },
    SLOW_MACHINE_TIMEOUT_MS,
  );
});
