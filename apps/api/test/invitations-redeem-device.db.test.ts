import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { hashPin } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  freshToken,
  seedInvitation,
  seedTenant,
  seedUser,
  sha256Hex,
  type DbClient,
  type SeededTenant,
} from '@fluvo/db/testing';
import {
  AuthPeopleResponseSchema,
  RedeemInvitationResponseSchema,
  SignInResponseSchema,
  type MailProvider,
} from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { SESSION_COOKIE } from './helpers/auth-fixture.js';

// ADR 0050: Das Einloesen richtet ein Geraet fuer genau ein Restaurant ein; welcher Bereich offensteht,
// entscheidet die Rolle der angemeldeten Person, nicht die Geraeteart. Die oeffentliche Route liegt unter
// dem globalen Deckel der Anmelde-Drossel (ADR 0036). Alle Beteiligten sind erfunden.

const FIXED_NOW = new Date('2026-10-13T10:00:00.000Z');
const FUTURE = new Date(FIXED_NOW.getTime() + 7 * 24 * 3600 * 1000);
const PIN = '4242';
const THROTTLE_WINDOW = { windowMs: 60_000, maxKeys: 1_000 };
// Erfundener Betreiber-Schluessel, >= 32 Zeichen (fail-closed-Mindestlaenge).
const OPERATOR_KEY = 'operator-key-erfunden-einladung-mindestens-32-zeichen';

function fixedDeps(): ApiDeps {
  return {
    now: () => FIXED_NOW,
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
  };
}

function sessionCookieOf(setCookie: string | string[] | undefined): string {
  const all = Array.isArray(setCookie) ? setCookie : setCookie === undefined ? [] : [setCookie];
  for (const cookie of all) {
    const pair = cookie.split(';')[0];
    if (pair?.startsWith(`${SESSION_COOKIE}=`)) return pair;
  }
  throw new Error('Anmeldung lieferte keine Sitzung');
}

interface OwnerInvitation {
  readonly tenant: SeededTenant;
  readonly userId: string;
  readonly token: string;
}

describe('POST /invitations/redeem — device of one restaurant', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function ownerWithInvitation(): Promise<OwnerInvitation> {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const token = freshToken();
    await seedInvitation(migrator, tenant.id, {
      purpose: 'owner_setup',
      userId,
      tokenHash: sha256Hex(token),
      expiresAt: FUTURE,
    });
    return { tenant, userId, token };
  }

  async function devicesOf(tenantId: string): Promise<readonly string[]> {
    return withTenant(tenantId, async (tx) => {
      const res = await tx.execute<{ id: string }>(sql`select id from devices`);
      return res.rows.map((row) => row.id);
    });
  }

  async function redeem(app: ReturnType<typeof buildApp>, token: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/invitations/redeem',
      payload: { token, pin: PIN },
    });
    expect(res.statusCode).toBe(200);
    return RedeemInvitationResponseSchema.parse(res.json());
  }

  it('two tenants: the token of A registers a device in A only, the device lists only people of A', async () => {
    const a = await ownerWithInvitation();
    const b = await ownerWithInvitation();
    const app = buildApp({ deps: fixedDeps() });
    try {
      const device = await redeem(app, a.token);

      expect(await devicesOf(a.tenant.id)).toContain(device.device_id);
      expect(await devicesOf(b.tenant.id)).not.toContain(device.device_id);

      const people = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { device_token: device.device_token },
      });
      const listed = AuthPeopleResponseSchema.parse(people.json()).people.map((p) => p.user_id);
      expect(listed).toContain(a.userId);
      expect(listed).not.toContain(b.userId);

      // Die Einladung von B bleibt unberuehrt und einloesbar.
      const other = await redeem(app, b.token);
      expect(await devicesOf(b.tenant.id)).toContain(other.device_id);
    } finally {
      await app.close();
    }
  });

  it('two tenants: a person of B cannot sign in on the device redeemed for A', async () => {
    const a = await ownerWithInvitation();
    const b = await ownerWithInvitation();
    const app = buildApp({ deps: fixedDeps() });
    try {
      const device = await redeem(app, a.token);
      await redeem(app, b.token);
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { device_token: device.device_token, user_id: b.userId, pin: PIN },
      });
      expect(login.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('the owner signs in on the redeemed device: the response names the role, owner routes open', async () => {
    const a = await ownerWithInvitation();
    const app = buildApp({ deps: fixedDeps() });
    try {
      const device = await redeem(app, a.token);
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { device_token: device.device_token, user_id: a.userId, pin: PIN },
      });
      expect(login.statusCode).toBe(200);
      expect(SignInResponseSchema.parse(login.json()).role).toBe('owner');

      const created = await app.inject({
        method: 'POST',
        url: '/api/devices',
        headers: { cookie: sessionCookieOf(login.headers['set-cookie']) },
        payload: { idempotency_key: randomUUID(), kind: 'annahme_tablet' },
      });
      expect(created.statusCode).toBe(201);
    } finally {
      await app.close();
    }
  });

  it('a counter person gets an annahme session on the same device and 403 on owner routes', async () => {
    const a = await ownerWithInvitation();
    const app = buildApp({ deps: fixedDeps() });
    try {
      const device = await redeem(app, a.token);
      const counterId = await seedUser(migrator, a.tenant.id, {
        role: 'annahme',
        pinHash: await hashPin(PIN, fixedDeps()),
      });
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { device_token: device.device_token, user_id: counterId, pin: PIN },
      });
      expect(login.statusCode).toBe(200);
      expect(SignInResponseSchema.parse(login.json()).role).toBe('annahme');

      const cookie = sessionCookieOf(login.headers['set-cookie']);
      const device2 = await app.inject({
        method: 'POST',
        url: '/api/devices',
        headers: { cookie },
        payload: { idempotency_key: randomUUID(), kind: 'annahme_tablet' },
      });
      expect(device2.statusCode).toBe(403);
      const pin = await app.inject({
        method: 'POST',
        url: `/api/users/${a.userId}/pin`,
        headers: { cookie },
        payload: { pin: '2580' },
      });
      expect(pin.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('never consumes the invitation when the request is throttled', async () => {
    const a = await ownerWithInvitation();
    const throttled = buildApp({
      deps: fixedDeps(),
      throttle: { ...THROTTLE_WINDOW, limit: 0, globalLimit: 10 },
    });
    const open = buildApp({ deps: fixedDeps() });
    try {
      const blocked = await throttled.inject({
        method: 'POST',
        url: '/api/invitations/redeem',
        payload: { token: a.token, pin: PIN },
      });
      expect(blocked.statusCode).toBe(429);
      await redeem(open, a.token);
    } finally {
      await throttled.close();
      await open.close();
    }
  });
});

describe('POST /invitations/redeem — throttle', () => {
  it('answers 429 past the global cap, with a fixed body that echoes nothing', async () => {
    const app = buildApp({
      deps: fixedDeps(),
      throttle: { ...THROTTLE_WINDOW, limit: 1_000, globalLimit: 2 },
    });
    try {
      const statuses: number[] = [];
      let last = '';
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/invitations/redeem',
          payload: { token: freshToken(), pin: PIN },
        });
        statuses.push(res.statusCode);
        last = res.body;
      }
      expect(statuses).toEqual([409, 409, 429]);
      expect(last).toBe(JSON.stringify({ error: 'too_many_requests' }));
    } finally {
      await app.close();
    }
  });

  it('counts against the same global cap as the sign-in routes', async () => {
    const app = buildApp({
      deps: fixedDeps(),
      throttle: { ...THROTTLE_WINDOW, limit: 1_000, globalLimit: 1 },
    });
    try {
      const redeemed = await app.inject({
        method: 'POST',
        url: '/api/invitations/redeem',
        payload: { token: freshToken(), pin: PIN },
      });
      expect(redeemed.statusCode).toBe(409);
      const people = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { device_token: freshToken() },
      });
      expect(people.statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });
});

// Das Fragment ist das Format, das die Aktivierungsseite liest; `#token=` gehoert dem Geraete-Code.
describe('POST /invitations — link for the activation page', () => {
  let migrator: DbClient;
  let savedOperatorKey: string | undefined;

  beforeAll(async () => {
    savedOperatorKey = process.env.FLOVU_OPERATOR_KEY;
    process.env.FLOVU_OPERATOR_KEY = OPERATOR_KEY;
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    if (savedOperatorKey === undefined) delete process.env.FLOVU_OPERATOR_KEY;
    else process.env.FLOVU_OPERATOR_KEY = savedOperatorKey;
    await closeQuietly(migrator);
  });

  it('carries the token only in the fragment, in the format of the activation page', async () => {
    const tenant = await seedTenant(migrator);
    const links: string[] = [];
    const mail: MailProvider = {
      async sendInvitation(input) {
        links.push(input.link);
        return 'sent';
      },
    };
    const app = buildApp({ deps: { ...fixedDeps(), mail } });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { tenant_id: tenant.id, purpose: 'owner_setup' },
      });
      expect(res.statusCode).toBe(201);
      const { token } = res.json<{ token: string }>();
      expect(links).toEqual([`/einladung#t=${token}`]);
    } finally {
      await app.close();
    }
  });
});
