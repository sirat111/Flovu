import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMigrator, closeQuietly, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';

// `POST /business-days/close` und ein Tag, der noch nicht begonnen hat (FA-16, Q50): 409 mit `future_day`,
// nichts wird geschrieben. Der laufende und ein vergangener Geschaeftstag schliessen weiter mit 200.

// Sonntag 2026-11-08, 20:00 Europe/Berlin.
const NOW = new Date('2026-11-08T19:00:00.000Z');

describe('POST /business-days/close — a day that has not begun', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function closingsOf(tenantId: string): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query(`select 1 from business_day_closings`);
      return res.rows.length;
    });
  }

  it('answers 409 future_day for tomorrow and writes nothing; today and yesterday close with 200', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const app = buildApp({ deps: movableClock(NOW).deps });
    const close = (businessDate: string) =>
      app.inject({
        method: 'POST',
        url: '/api/business-days/close',
        headers: { cookie: owner.cookie },
        payload: { business_date: businessDate },
      });
    try {
      const tomorrow = await close('2026-11-09');
      expect(tomorrow.statusCode).toBe(409);
      expect(tomorrow.json()).toEqual({ ok: false, error: 'future_day' });
      expect(await closingsOf(owner.tenantId)).toBe(0);

      expect((await close('2026-11-08')).statusCode).toBe(200);
      expect((await close('2026-11-07')).statusCode).toBe(200);
      expect(await closingsOf(owner.tenantId)).toBe(2);
    } finally {
      await app.close();
    }
  });

  it('the annahme gets 403 for a future day too', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme', now: NOW });
    const app = buildApp({ deps: movableClock(NOW).deps });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/business-days/close',
        headers: { cookie: annahme.cookie },
        payload: { business_date: '2026-11-09' },
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });
});
