import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  freshToken,
  seedInvitation,
  sha256Hex,
} from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// Ein neu gesetzter PIN beendet die laufenden Sitzungen der betroffenen Person (ADR 0025, ADR 0026): das
// alte Sitzungs-Cookie wird danach mit 401 abgelehnt. Die Sitzungszeile bleibt und traegt `ended_at` und
// den Grund `pin_reset`. Sitzungen anderer Personen und anderer Restaurants laufen weiter.

const NEW_PIN = '2468';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

type SessionEnd = { ended_at: Date | null; end_reason: string | null };

describe('a new PIN ends the running sessions of the person', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function sessionEndOf(tenantId: string, userId: string): Promise<SessionEnd | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<SessionEnd>(
        `select ended_at, end_reason from auth_sessions where user_id = $1`,
        [userId],
      );
      return res.rows[0];
    });
  }

  it('POST /users/:id/pin: the old session cookie of that person gets 401, others keep working', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const staff = await seedSignedInSession(migrator, { role: 'annahme', tenant: owner.tenant });
    const colleague = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: owner.tenant,
    });
    const otherRestaurant = await seedSignedInSession(migrator, { role: 'annahme' });
    const app = buildApp();
    try {
      const session = (cookie: string): Promise<{ statusCode: number }> =>
        app.inject({ method: 'GET', url: '/api/session', headers: { cookie } });

      // Positivkontrolle: vor dem Neusetzen ist die Sitzung gueltig.
      expect((await session(staff.cookie)).statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: `/api/users/${staff.userId}/pin`,
        headers: { cookie: owner.cookie },
        payload: { pin: NEW_PIN },
      });
      expect(res.statusCode).toBe(200);

      expect((await session(staff.cookie)).statusCode).toBe(401);
      expect((await session(owner.cookie)).statusCode).toBe(200);
      expect((await session(colleague.cookie)).statusCode).toBe(200);
      expect((await session(otherRestaurant.cookie)).statusCode).toBe(200);

      const ended = await sessionEndOf(staff.tenantId, staff.userId);
      expect(ended?.ended_at).toBeInstanceOf(Date);
      expect(ended?.end_reason).toBe('pin_reset');
      expect(await sessionEndOf(colleague.tenantId, colleague.userId)).toEqual({
        ended_at: null,
        end_reason: null,
      });
      expect(await sessionEndOf(otherRestaurant.tenantId, otherRestaurant.userId)).toEqual({
        ended_at: null,
        end_reason: null,
      });
    } finally {
      await app.close();
    }
  });

  it('POST /invitations/redeem (owner_reset): the old owner session cookie gets 401, staff keeps working', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const staff = await seedSignedInSession(migrator, { role: 'annahme', tenant: owner.tenant });
    const otherOwner = await seedSignedInSession(migrator, { role: 'owner' });
    const token = freshToken();
    await seedInvitation(migrator, owner.tenantId, {
      purpose: 'owner_reset',
      userId: owner.userId,
      tokenHash: sha256Hex(token),
      expiresAt: new Date(Date.now() + WEEK_MS),
    });
    const app = buildApp();
    try {
      const session = (cookie: string): Promise<{ statusCode: number }> =>
        app.inject({ method: 'GET', url: '/api/session', headers: { cookie } });

      expect((await session(owner.cookie)).statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: '/api/invitations/redeem',
        payload: { token, pin: NEW_PIN },
      });
      expect(res.statusCode).toBe(200);

      expect((await session(owner.cookie)).statusCode).toBe(401);
      expect((await session(staff.cookie)).statusCode).toBe(200);
      expect((await session(otherOwner.cookie)).statusCode).toBe(200);

      const ended = await sessionEndOf(owner.tenantId, owner.userId);
      expect(ended?.ended_at).toBeInstanceOf(Date);
      expect(ended?.end_reason).toBe('pin_reset');
    } finally {
      await app.close();
    }
  });
});
