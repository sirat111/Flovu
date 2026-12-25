import { randomBytes } from 'node:crypto';
import { fastify, type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly, type DbClient } from '@fluvo/db/testing';
import {
  authOf,
  authPlugin,
  COOKIE_NAME,
  STAFF_ACCESS_COOKIE_NAME,
} from '../../src/plugins/auth.js';
import {
  createStaffAccessStore,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { seedSignedInSession, type SessionFixture } from '../helpers/auth-fixture.js';
import { accessNameHeader } from '../helpers/staff-access-name.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// Zwei Sitzungsarten im Restaurant-Sitzungs-Hook (ADR 0025, ADR 0075 Nachtrag 2026-12-14 Punkt 2 und 5), mit
// echter Personen-Sitzung aus der Datenbank und Zugriffs-Sitzung aus dem Arbeitsspeicher nebeneinander.
//
// Regel für beide Cookies zugleich: 401, gleich welches gültig ist. Keine Art gewinnt still gegen die andere; sonst
// entschiede die Reihenfolge im Code, ob eine Handlung einer Person des Restaurants oder dem Betreiber zugeschrieben
// wird (Regel 7), und ein untergeschobenes Cookie der anderen Art könnte eine gültige Sitzung umdeuten.
//
// Ein Sitzungswert der einen Art im Cookie der anderen Art öffnet nichts: Die Ablagen sind getrennt.

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';

interface TestApp {
  readonly app: FastifyInstance;
  readonly reached: string[];
}

async function buildTestApp(store: StaffAccessStore): Promise<TestApp> {
  const reached: string[] = [];
  const app = fastify();
  await app.register(authPlugin, {
    now: () => new Date(),
    resolveStaffAccess: (session: string, at: Date) => store.resolve(session, at),
  });
  app.get('/probe', { preHandler: [app.requireSession] }, async (request) => {
    reached.push('GET /probe');
    const auth = authOf(request);
    return auth.kind === 'staff'
      ? {
          kind: auth.kind,
          tenantId: auth.tenantId,
          userId: auth.userId,
          role: auth.role,
          deviceId: auth.deviceId,
        }
      : { kind: auth.kind, tenantId: auth.tenantId, accountId: auth.accountId, role: auth.role };
  });
  app.post('/probe', { preHandler: [app.requireSession] }, async () => {
    reached.push('POST /probe');
    return { ok: true };
  });
  await app.ready();
  return { app, reached };
}

function openAccess(store: StaffAccessStore, tenantId: string, now = new Date()): string {
  const ticket = store.issueTicket(
    { accountId: ACCOUNT, tenantId, credentialsMark: '2026-12-14 08:00:00.123456+00' },
    now,
  );
  const redeemed = redeemTicket(store, ticket, now);
  if (redeemed === null) throw new Error('test setup: ticket could not be redeemed');
  return redeemed.session;
}

describe('requireSession with a staff session and an operator access session side by side', () => {
  let migrator: DbClient;
  let staff: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    staff = await seedSignedInSession(migrator, { role: 'annahme' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('marks a staff session as kind staff and leaves its writes open', async () => {
    const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
    const { app, reached } = await buildTestApp(store);
    try {
      const read = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: { cookie: staff.cookie },
      });
      expect(read.statusCode).toBe(200);
      expect(read.json()).toEqual({
        kind: 'staff',
        tenantId: staff.tenantId,
        userId: staff.userId,
        role: 'annahme',
        deviceId: staff.deviceId,
      });

      const write = await app.inject({
        method: 'POST',
        url: '/probe',
        headers: { cookie: staff.cookie },
        payload: {},
      });
      expect(write.statusCode).toBe(200);
      expect(reached).toEqual(['GET /probe', 'POST /probe']);
    } finally {
      await app.close();
    }
  });

  it('rejects a request carrying a valid staff session and a valid access session as 401', async () => {
    const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
    const access = openAccess(store, staff.tenantId);
    const { app, reached } = await buildTestApp(store);
    try {
      const cookie = `${staff.cookie}; ${STAFF_ACCESS_COOKIE_NAME}=${access}`;
      const read = await app.inject({ method: 'GET', url: '/probe', headers: { cookie } });
      const write = await app.inject({
        method: 'POST',
        url: '/probe',
        headers: { cookie },
        payload: {},
      });
      for (const res of [read, write]) {
        expect(res.statusCode).toBe(401);
        expect(res.json()).toEqual({ error: 'unauthorized' });
      }
      expect(reached).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('opens nothing with a session value of one kind in the cookie of the other kind', async () => {
    const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
    const start = new Date();
    const access = openAccess(store, staff.tenantId, start);
    const { app, reached } = await buildTestApp(store);
    try {
      // Gegenprobe: Im richtigen Cookie öffnet der Zugriffs-Wert die Route.
      const right = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: {
          cookie: `${STAFF_ACCESS_COOKIE_NAME}=${access}`,
          ...accessNameHeader(staff.tenantId, start),
        },
      });
      expect(right.statusCode).toBe(200);
      reached.length = 0;

      const accessAsStaff = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: { cookie: `${COOKIE_NAME}=${access}` },
      });
      expect(accessAsStaff.statusCode).toBe(401);

      const staffAsAccess = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: { cookie: `${STAFF_ACCESS_COOKIE_NAME}=${staff.sessionToken}` },
      });
      expect(staffAsAccess.statusCode).toBe(401);
      expect(reached).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
