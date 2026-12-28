import { randomBytes } from 'node:crypto';
import { isIntakeDeviceReachable } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../src/plugins/auth.js';
import { createStaffAccessStore } from '../src/staff-access/session-store.js';
import {
  seedSignedInSession,
  unknownSessionCookie,
  type SessionFixture,
} from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import { accessNameHeader } from './helpers/staff-access-name.js';
import { redeemTicket } from './helpers/staff-access-redeem.js';

// `POST /api/devices/sign-of-life`: Das Annahme-Tablet meldet, dass eine angemeldete Person die Bestellungen sehen kann.
// Restaurant und Geraet kommen nur aus der Sitzung. Ohne dieses Zeichen nimmt die Telefon-KI nichts an.

const URL = '/api/devices/sign-of-life';
const NOW = new Date('2026-12-29T17:00:00.000Z');

describe('POST /api/devices/sign-of-life', () => {
  let migrator: DbClient;
  let app: FastifyInstance;
  let clock: ReturnType<typeof movableClock>;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  beforeEach(() => {
    clock = movableClock(NOW);
    app = buildApp({ deps: clock.deps });
  });

  afterEach(async () => {
    await app.close();
  });

  const send = (cookie: string | undefined, payload?: object, from: FastifyInstance = app) =>
    from.inject({
      method: 'POST',
      url: URL,
      ...(cookie === undefined ? {} : { headers: { cookie } }),
      ...(payload === undefined ? {} : { payload }),
    });

  const session = (options: Partial<Parameters<typeof seedSignedInSession>[1]> = {}) =>
    seedSignedInSession(migrator, { role: 'annahme', now: NOW, ...options });

  const seenAt = (of: SessionFixture): Promise<Date | null> =>
    runAsTenant(migrator, of.tenantId, async () => {
      const res = await migrator.query<{ last_seen_at: Date | null }>(
        `select last_seen_at from devices where id = $1`,
        [of.deviceId],
      );
      return res.rows[0]?.last_seen_at ?? null;
    });

  const reachable = (of: SessionFixture): Promise<boolean> =>
    withTenant(of.tenantId, (tx) => isIntakeDeviceReachable(tx, clock.deps.now()));

  it.each(['annahme', 'owner'] as const)(
    'the tablet with %s signed in counts, with the time of the server',
    async (role) => {
      const tablet = await session({ role });
      const answer = await send(tablet.cookie);
      expect([answer.statusCode, answer.json()]).toEqual([200, { counts: true }]);
      expect(await seenAt(tablet)).toEqual(NOW);
    },
  );

  it('is silent after two minutes and counts again with the next sign', async () => {
    const tablet = await session();
    expect(await reachable(tablet)).toBe(false);
    await send(tablet.cookie);
    expect(await reachable(tablet)).toBe(true);
    clock.advance(120_000);
    expect(await reachable(tablet)).toBe(false);
    await send(tablet.cookie);
    expect(await reachable(tablet)).toBe(true);
  });

  it('the phone of the owner hears that it does not count and changes nothing', async () => {
    const phone = await session({ role: 'owner', deviceKind: 'owner_phone' });
    const answer = await send(phone.cookie);
    expect([answer.statusCode, answer.json()]).toEqual([200, { counts: false }]);
    expect(await seenAt(phone)).toBeNull();
    expect(await reachable(phone)).toBe(false);
  });

  it('takes restaurant and device from the session only, never from the body', async () => {
    const a = await session();
    const b = await session();
    const answer = await send(a.cookie, {
      tenant_id: b.tenantId,
      device_id: b.deviceId,
      last_seen_at: '2030-01-01T00:00:00.000Z',
    });
    expect(answer.statusCode).toBe(200);
    expect(await seenAt(a)).toEqual(NOW);
    expect(await seenAt(b)).toBeNull();
    expect([await reachable(a), await reachable(b)]).toEqual([true, false]);
  });

  it.each([
    ['nobody signed in', async () => undefined],
    ['an unknown session', async () => unknownSessionCookie()],
  ])('answers 401 with %s', async (_label, cookieOf) => {
    const answer = await send(await cookieOf());
    expect([answer.statusCode, answer.json()]).toEqual([401, { error: 'unauthorized' }]);
  });

  it.each([
    ['signed out', { ended: true }],
    ['with an expired session', { expired: true }],
    ['revoked', { deviceRevoked: true }],
  ])('a tablet %s shows no sign', async (_label, state) => {
    const tablet = await session(state);
    expect((await send(tablet.cookie)).statusCode).toBe(401);
    expect(await seenAt(tablet)).toBeNull();
  });

  it('refuses the access session of the operator, which may read the lists', async () => {
    const tablet = await session();
    const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
    const operator: NonNullable<BuildAppOptions['operator']> = {
      host: 'betrieb.flovu.test',
      port: 443,
      totpKey: Buffer.alloc(32, 0x5a),
      checkSession: async () => true,
      customerAccess: {
        store,
        audit: async () => undefined,
        restaurantOrigin: 'https://app.flovu.test',
      },
    };
    const issued = store.issueTicket(
      {
        accountId: '7e57e57e-0000-4000-8000-0000000000a1',
        tenantId: tablet.tenantId,
        credentialsMark: '2026-12-14 08:00:00.123456+00',
      },
      NOW,
    );
    const access = redeemTicket(store, issued, NOW)?.session ?? '';
    const headers = {
      cookie: `${STAFF_ACCESS_COOKIE_NAME}=${access}`,
      ...accessNameHeader(tablet.tenantId, NOW),
    };
    const withOperatorArea = buildApp({ deps: clock.deps, operator });
    try {
      const list = await withOperatorArea.inject({
        method: 'GET',
        url: '/api/callback-tickets',
        headers,
      });
      expect(list.statusCode).toBe(200);
      const answer = await withOperatorArea.inject({ method: 'POST', url: URL, headers });
      expect(answer.statusCode).toBe(403);
      expect(await seenAt(tablet)).toBeNull();
    } finally {
      await withOperatorArea.close();
    }
  });

  it('has a budget of its own: an exhausted one of the lists does not silence the tablet', async () => {
    const tablet = await session();
    const pot = { windowMs: 60_000, maxKeys: 10, globalLimit: 100 };
    const throttled = buildApp({
      deps: clock.deps,
      orderReadThrottle: { ...pot, limit: 1 },
      signOfLifeThrottle: { ...pot, limit: 2 },
    });
    const readList = () =>
      throttled.inject({
        method: 'GET',
        url: '/api/callback-tickets',
        headers: { cookie: tablet.cookie },
      });
    try {
      expect((await readList()).statusCode).toBe(200);
      expect((await readList()).statusCode).toBe(429);
      expect((await send(tablet.cookie, undefined, throttled)).statusCode).toBe(200);
      expect((await send(tablet.cookie, undefined, throttled)).statusCode).toBe(200);
      expect((await send(tablet.cookie, undefined, throttled)).statusCode).toBe(429);
      clock.advance(60_000);
      expect((await send(tablet.cookie, undefined, throttled)).statusCode).toBe(200);
    } finally {
      await throttled.close();
    }
  });
});
