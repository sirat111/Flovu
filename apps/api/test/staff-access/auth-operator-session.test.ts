import { randomBytes } from 'node:crypto';
import { fastify, type FastifyInstance, type preHandlerAsyncHookHandler } from 'fastify';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  actorOf,
  authOf,
  authPlugin,
  COOKIE_NAME,
  deviceThrottleKey,
  requireOwner,
  STAFF_ACCESS_COOKIE_NAME,
  throttleKeyOf,
  type RequestAuth,
} from '../../src/plugins/auth.js';
import {
  createStaffAccessStore,
  STAFF_ACCESS_IDLE_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { accessNameHeader } from '../helpers/staff-access-name.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// Sitzungsart „Betreiber im Betrieb" im Restaurant-Sitzungs-Hook (ADR 0075 Punkt 2, Nachtrag 2026-12-14 Punkt 2, 4
// und 5). Ohne Datenbank: Die Zugriffs-Sitzung lebt nur im Arbeitsspeicher und wird über eine als Option
// hereingereichte Auflöse-Funktion geprüft; der Hook importiert keinen Betreiber-Code. Eine Anfrage, die nur das
// Zugriffs-Cookie trägt, fragt die Datenbank nie.
//
// Nur lesen als Standard (Nachtrag Punkt 2): Für die Betreiber-Sitzung weist `requireSession` jede Methode außer
// GET und HEAD mit 403 ab, bevor weitere Vorläufe, Body-Prüfung oder Handler laufen — für jede Route, auch künftige.
// Ausnahme nur, wo eine Route sich per Routen-Konfiguration freischaltet; welche das sind, legt
// `operator-write-routes.test.ts` fest (ADR 0075 Punkt 3). Grund für den Standard: Eine neue Route, die niemand
// eingeordnet hat, darf der Betreiber nicht benutzen.

const START = new Date('2026-12-14T09:00:00.000Z');

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const OTHER_ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a2';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
const RESTAURANT_B = '7e57e57e-0000-4000-8000-0000000000b2';

const FORBIDDEN = { error: 'forbidden' };
const UNAUTHORIZED = { error: 'unauthorized' };

interface Clock {
  current: Date;
}

interface TestApp {
  readonly app: FastifyInstance;
  // Welche Handler und nachgelagerten Vorläufe erreicht wurden.
  readonly reached: string[];
}

function newStore(): StaffAccessStore {
  return createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
}

// Ticket anlegen und sofort einlösen, wie es der Einlöse-Weg tut; liefert den Sitzungswert.
function openAccess(
  store: StaffAccessStore,
  target: { accountId: string; tenantId: string },
  now: Date,
): string {
  const ticket = store.issueTicket(
    { ...target, credentialsMark: '2026-12-14 08:00:00.123456+00' },
    now,
  );
  const redeemed = redeemTicket(store, ticket, now);
  if (redeemed === null) throw new Error('test setup: ticket could not be redeemed');
  return redeemed.session;
}

const accessCookie = (session: string): string => `${STAFF_ACCESS_COOKIE_NAME}=${session}`;

// Was die Test-Routen über `request.auth` zurückgeben; das Datum als ISO-Text, weil es durch JSON geht.
function view(auth: RequestAuth): Record<string, string> {
  if (auth.kind === 'operator') {
    return {
      kind: auth.kind,
      tenantId: auth.tenantId,
      accountId: auth.accountId,
      role: auth.role,
      signedInAt: auth.signedInAt.toISOString(),
    };
  }
  return {
    kind: auth.kind,
    tenantId: auth.tenantId,
    userId: auth.userId,
    role: auth.role,
    deviceId: auth.deviceId,
    signedInAt: auth.signedInAt.toISOString(),
  };
}

const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'] as const;

// Kleine App mit dem echten Plugin und Routen in beiden Formen, die die Restaurant-Routen benutzen: Vorlauf je Route
// und `addHook` in einem gekapselten Plugin. `store` fehlt → der Schalter ist aus, die Option wird nicht gesetzt.
async function buildTestApp(clock: Clock, store?: StaffAccessStore): Promise<TestApp> {
  const reached: string[] = [];
  const app = fastify();
  const now = (): Date => clock.current;
  await app.register(
    authPlugin,
    store === undefined
      ? { now }
      : { now, resolveStaffAccess: (session: string, at: Date) => store.resolve(session, at) },
  );

  // Ein nachgelagerter Vorlauf wie eine Drossel: Er darf für eine abgewiesene Anfrage nie laufen.
  const after: preHandlerAsyncHookHandler = async (request) => {
    reached.push(`after ${request.method} ${request.url}`);
  };
  const BodySchema = z.object({ note: z.string() });

  app.get('/probe', { preHandler: [app.requireSession, after] }, async (request) => {
    reached.push('GET /probe');
    return view(authOf(request));
  });
  for (const method of WRITE_METHODS) {
    app.route({
      method,
      url: '/probe',
      preHandler: [app.requireSession, after],
      handler: async (request, reply) => {
        reached.push(`${method} /probe`);
        // Body-Prüfung im Handler wie bei den Restaurant-Routen: ein leerer Body ergäbe hier 400.
        const parsed = BodySchema.safeParse(request.body);
        if (!parsed.success) return reply.code(400).send({ error: 'invalid_body' });
        return view(authOf(request));
      },
    });
  }
  // Eine für die Zugriffs-Sitzung freigeschaltete ändernde Route.
  app.post(
    '/leave',
    { preHandler: [app.requireSession], config: { operatorAccess: 'orders' } },
    async (request) => {
      reached.push('POST /leave');
      return view(authOf(request));
    },
  );
  app.get('/owner-only', { preHandler: [app.requireSession, requireOwner] }, async (request) => {
    reached.push('GET /owner-only');
    return view(authOf(request));
  });
  app.get('/throttle-key', { preHandler: [app.requireSession] }, async (request) =>
    deviceThrottleKey(request),
  );
  // Wie die Restaurant-Routen: Hook für das ganze gekapselte Plugin, keine eigene Konfiguration je Route.
  await app.register(async (scoped) => {
    scoped.addHook('preHandler', scoped.requireSession);
    scoped.get('/scoped', async (request) => view(authOf(request)));
    scoped.post('/scoped', async (request) => {
      reached.push('POST /scoped');
      return view(authOf(request));
    });
  });
  await app.ready();
  return { app, reached };
}

describe('operator access cookie', () => {
  it('is a __Host- cookie of its own, separate from the restaurant session cookie', () => {
    expect(STAFF_ACCESS_COOKIE_NAME.startsWith('__Host-')).toBe(true);
    expect(STAFF_ACCESS_COOKIE_NAME).not.toBe(COOKIE_NAME);
  });
});

describe('requireSession with an operator access session', () => {
  it('reads with the tenant and start of the access session as owner, without person or device', async () => {
    const clock = { current: START };
    const store = newStore();
    const session = openAccess(store, { accountId: ACCOUNT, tenantId: RESTAURANT_A }, START);
    const { app } = await buildTestApp(clock, store);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: { cookie: accessCookie(session), ...accessNameHeader(RESTAURANT_A, START) },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        kind: 'operator',
        tenantId: RESTAURANT_A,
        accountId: ACCOUNT,
        role: 'owner',
        signedInAt: START.toISOString(),
      });
    } finally {
      await app.close();
    }
  });

  it('lets HEAD through like GET', async () => {
    const clock = { current: START };
    const store = newStore();
    const session = openAccess(store, { accountId: ACCOUNT, tenantId: RESTAURANT_A }, START);
    const { app } = await buildTestApp(clock, store);
    try {
      const res = await app.inject({
        method: 'HEAD',
        url: '/probe',
        headers: { cookie: accessCookie(session), ...accessNameHeader(RESTAURANT_A, START) },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('lets the access session through requireOwner', async () => {
    const clock = { current: START };
    const store = newStore();
    const session = openAccess(store, { accountId: ACCOUNT, tenantId: RESTAURANT_A }, START);
    const { app, reached } = await buildTestApp(clock, store);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/owner-only',
        headers: { cookie: accessCookie(session), ...accessNameHeader(RESTAURANT_A, START) },
      });
      expect(res.statusCode).toBe(200);
      expect(reached).toContain('GET /owner-only');
    } finally {
      await app.close();
    }
  });

  it.each(WRITE_METHODS)(
    'rejects %s with 403 before later pre-handlers, body check and handler run',
    async (method) => {
      const clock = { current: START };
      const store = newStore();
      const session = openAccess(store, { accountId: ACCOUNT, tenantId: RESTAURANT_A }, START);
      const { app, reached } = await buildTestApp(clock, store);
      try {
        // Leerer Body: Liefe die Body-Prüfung, käme 400; die Abweisung muss vorher greifen.
        const res = await app.inject({
          method,
          url: '/probe',
          headers: { cookie: accessCookie(session) },
          payload: {},
        });
        expect(res.statusCode).toBe(403);
        // Keine Details, die Routen-Interna verraten.
        expect(res.json()).toEqual(FORBIDDEN);
        expect(reached).toEqual([]);
      } finally {
        await app.close();
      }
    },
  );

  it('rejects a write to a route that only uses the plugin-wide hook, without any route config', async () => {
    const clock = { current: START };
    const store = newStore();
    const session = openAccess(store, { accountId: ACCOUNT, tenantId: RESTAURANT_A }, START);
    const { app, reached } = await buildTestApp(clock, store);
    try {
      const write = await app.inject({
        method: 'POST',
        url: '/scoped',
        headers: { cookie: accessCookie(session) },
        payload: { note: 'erfunden' },
      });
      expect(write.statusCode).toBe(403);
      expect(write.json()).toEqual(FORBIDDEN);
      expect(reached).toEqual([]);

      const read = await app.inject({
        method: 'GET',
        url: '/scoped',
        headers: { cookie: accessCookie(session), ...accessNameHeader(RESTAURANT_A, START) },
      });
      expect(read.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('lets a write through only on a route that opts in through its route config', async () => {
    const clock = { current: START };
    const store = newStore();
    const session = openAccess(store, { accountId: ACCOUNT, tenantId: RESTAURANT_A }, START);
    const { app, reached } = await buildTestApp(clock, store);
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/leave',
        headers: { cookie: accessCookie(session), ...accessNameHeader(RESTAURANT_A, START) },
        payload: {},
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ kind: 'operator', tenantId: RESTAURANT_A });
      expect(reached).toEqual(['POST /leave']);
    } finally {
      await app.close();
    }
  });

  it('answers an expired access session exactly like a request without a cookie', async () => {
    const clock = { current: START };
    const store = newStore();
    const session = openAccess(store, { accountId: ACCOUNT, tenantId: RESTAURANT_A }, START);
    const { app, reached } = await buildTestApp(clock, store);
    try {
      // Gegenprobe: Bis eben galt die Sitzung.
      const fresh = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: { cookie: accessCookie(session), ...accessNameHeader(RESTAURANT_A, START) },
      });
      expect(fresh.statusCode).toBe(200);
      reached.length = 0;

      clock.current = new Date(START.getTime() + STAFF_ACCESS_IDLE_MS);
      const expired = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: { cookie: accessCookie(session), ...accessNameHeader(RESTAURANT_A, START) },
      });
      const none = await app.inject({ method: 'GET', url: '/probe' });
      expect(expired.statusCode).toBe(401);
      expect(expired.json()).toEqual(UNAUTHORIZED);
      expect(expired.statusCode).toBe(none.statusCode);
      expect(expired.body).toBe(none.body);
      expect(reached).toEqual([]);
    } finally {
      await app.close();
    }
  });

  // Gegenprobe zu den beiden folgenden Fällen: Dieselbe App lässt eine gültige Sitzung durch, die 401 dort kommt
  // also vom Wert, nicht von einer App, die das Cookie gar nicht liest.
  it('rejects an ended access session and an unredeemed ticket in the cookie as 401', async () => {
    const clock = { current: START };
    const store = newStore();
    const live = openAccess(store, { accountId: OTHER_ACCOUNT, tenantId: RESTAURANT_B }, START);
    const ended = openAccess(store, { accountId: ACCOUNT, tenantId: RESTAURANT_A }, START);
    store.endSession(ended, START);
    const ticket = store.issueTicket(
      {
        accountId: ACCOUNT,
        tenantId: RESTAURANT_A,
        credentialsMark: '2026-12-14 08:00:00.123456+00',
      },
      START,
    );
    const { app } = await buildTestApp(clock, store);
    try {
      const ok = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: { cookie: accessCookie(live), ...accessNameHeader(RESTAURANT_B, START) },
      });
      expect(ok.statusCode).toBe(200);
      for (const value of [ended, ticket]) {
        const res = await app.inject({
          method: 'GET',
          url: '/probe',
          headers: { cookie: accessCookie(value) },
        });
        expect(res.statusCode).toBe(401);
        expect(res.json()).toEqual(UNAUTHORIZED);
      }
    } finally {
      await app.close();
    }
  });

  it('ignores the access cookie while the switch is off (no resolve option)', async () => {
    const clock = { current: START };
    const store = newStore();
    const session = openAccess(store, { accountId: ACCOUNT, tenantId: RESTAURANT_A }, START);
    const switchedOn = await buildTestApp(clock, store);
    const { app, reached } = await buildTestApp(clock);
    try {
      // Gegenprobe: Mit Schalter öffnet derselbe Wert die Route.
      const on = await switchedOn.app.inject({
        method: 'GET',
        url: '/probe',
        headers: { cookie: accessCookie(session), ...accessNameHeader(RESTAURANT_A, START) },
      });
      expect(on.statusCode).toBe(200);

      const res = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: { cookie: accessCookie(session), ...accessNameHeader(RESTAURANT_A, START) },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(UNAUTHORIZED);
      expect(reached).toEqual([]);
    } finally {
      await switchedOn.app.close();
      await app.close();
    }
  });

  // Beide Cookies zugleich: 401, ohne einen der beiden nachzuschlagen. Keine Art gewinnt still gegen die andere —
  // sonst entschiede die Reihenfolge im Code, ob ein Tablet als Person des Restaurants oder als Betreiber handelt,
  // und ein untergeschobenes Cookie der anderen Art könnte die Zuschreibung im Event-Log kippen. Gegenprobe mit
  // gültiger Personen-Sitzung im Datenbank-Test daneben.
  it('rejects a request that carries both cookies as 401, even with a valid access session', async () => {
    const clock = { current: START };
    const store = newStore();
    const session = openAccess(store, { accountId: ACCOUNT, tenantId: RESTAURANT_A }, START);
    const { app, reached } = await buildTestApp(clock, store);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: {
          cookie: `${COOKIE_NAME}=erfundene-personen-sitzung; ${accessCookie(session)}`,
        },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(UNAUTHORIZED);
      expect(reached).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('serves the access session throttle key through deviceThrottleKey', async () => {
    const clock = { current: START };
    const store = newStore();
    const session = openAccess(store, { accountId: ACCOUNT, tenantId: RESTAURANT_A }, START);
    const { app } = await buildTestApp(clock, store);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/throttle-key',
        headers: { cookie: accessCookie(session), ...accessNameHeader(RESTAURANT_A, START) },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(throttleKeyOf(operatorAuth(ACCOUNT, RESTAURANT_A, START)));
    } finally {
      await app.close();
    }
  });
});

// Regel 6: Der Restaurant-Bezug stammt allein aus der Zugriffs-Sitzung, nie aus Query, Header oder Body.
describe('requireSession with access sessions for two restaurants', () => {
  it('fills the tenant of the access session only, whatever the request names', async () => {
    const clock = { current: START };
    const store = newStore();
    const forA = openAccess(store, { accountId: ACCOUNT, tenantId: RESTAURANT_A }, START);
    const forB = openAccess(store, { accountId: OTHER_ACCOUNT, tenantId: RESTAURANT_B }, START);
    const { app } = await buildTestApp(clock, store);
    try {
      const read = await app.inject({
        method: 'GET',
        url: `/probe?tenantId=${RESTAURANT_B}&tenant_id=${RESTAURANT_B}`,
        headers: {
          cookie: accessCookie(forA),
          'x-tenant-id': RESTAURANT_B,
          ...accessNameHeader(RESTAURANT_A, START),
        },
      });
      expect(read.statusCode).toBe(200);
      expect(read.json()).toMatchObject({ tenantId: RESTAURANT_A, accountId: ACCOUNT });

      const write = await app.inject({
        method: 'POST',
        url: '/leave',
        headers: {
          cookie: accessCookie(forA),
          'x-tenant-id': RESTAURANT_B,
          ...accessNameHeader(RESTAURANT_A, START),
        },
        payload: { tenantId: RESTAURANT_B, tenant_id: RESTAURANT_B, accountId: OTHER_ACCOUNT },
      });
      expect(write.statusCode).toBe(200);
      expect(write.json()).toMatchObject({ tenantId: RESTAURANT_A, accountId: ACCOUNT });

      const other = await app.inject({
        method: 'GET',
        url: `/probe?tenantId=${RESTAURANT_A}`,
        headers: { cookie: accessCookie(forB), ...accessNameHeader(RESTAURANT_B, START) },
      });
      expect(other.statusCode).toBe(200);
      expect(other.json()).toMatchObject({ tenantId: RESTAURANT_B, accountId: OTHER_ACCOUNT });
    } finally {
      await app.close();
    }
  });
});

function operatorAuth(accountId: string, tenantId: string, signedInAt: Date): RequestAuth {
  return { kind: 'operator', tenantId, accountId, role: 'owner', signedInAt };
}

const STAFF_USER = '7e57e57e-0000-4000-8000-0000000000c1';
const STAFF_DEVICE = '7e57e57e-0000-4000-8000-0000000000d1';

function staffAuth(deviceId: string): RequestAuth {
  return {
    kind: 'staff',
    tenantId: RESTAURANT_A,
    userId: STAFF_USER,
    role: 'annahme',
    deviceId,
    signedInAt: START,
  };
}

describe('actorOf', () => {
  it('keeps user:<id> for a staff session', () => {
    expect(actorOf(staffAuth(STAFF_DEVICE))).toBe(`user:${STAFF_USER}`);
  });

  // Der Betreiber handelt als er selbst (ADR 0075 Punkt 3): erkennbar, ohne Namen und nie als Person des Restaurants.
  it('gives operator:<account id> for an operator access session', () => {
    expect(actorOf(operatorAuth(ACCOUNT, RESTAURANT_A, START))).toBe(`operator:${ACCOUNT}`);
  });

  it('never gives a person of the restaurant for an operator, even when ids are the same value', () => {
    const operator = actorOf(operatorAuth(STAFF_USER, RESTAURANT_A, START));
    expect(operator).toBe(`operator:${STAFF_USER}`);
    expect(operator).not.toBe(actorOf(staffAuth(STAFF_DEVICE)));
  });
});

describe('throttleKeyOf', () => {
  it('keys a staff session by tenant and device, as before', () => {
    expect(throttleKeyOf(staffAuth(STAFF_DEVICE))).toEqual({
      tenantId: RESTAURANT_A,
      deviceId: STAFF_DEVICE,
    });
  });

  it('keys an operator access session by account, stable across its sessions', () => {
    const first = throttleKeyOf(operatorAuth(ACCOUNT, RESTAURANT_A, START));
    const later = throttleKeyOf(
      operatorAuth(ACCOUNT, RESTAURANT_A, new Date(START.getTime() + 2 * STAFF_ACCESS_IDLE_MS)),
    );
    expect(first).toEqual(later);
    expect(first.tenantId).toBe(RESTAURANT_A);
    expect(throttleKeyOf(operatorAuth(OTHER_ACCOUNT, RESTAURANT_A, START))).not.toEqual(first);
  });

  // Konto- und Geräte-IDs sind beide UUIDs; derselbe Wert darf nie dasselbe Budget teilen.
  it('never collides with a device key, even when account and device id are the same value', () => {
    const operator = throttleKeyOf(operatorAuth(ACCOUNT, RESTAURANT_A, START));
    const device = throttleKeyOf(staffAuth(ACCOUNT));
    expect(operator).not.toEqual(device);
  });
});

describe('RequestAuth', () => {
  it('carries person and device only on the staff variant', () => {
    expectTypeOf<Extract<RequestAuth, { kind: 'staff' }>>().toHaveProperty('deviceId');
    expectTypeOf<Extract<RequestAuth, { kind: 'staff' }>>().toHaveProperty('userId');
    expectTypeOf<Extract<RequestAuth, { kind: 'operator' }>>().not.toHaveProperty('deviceId');
    expectTypeOf<Extract<RequestAuth, { kind: 'operator' }>>().not.toHaveProperty('userId');
    expectTypeOf<Extract<RequestAuth, { kind: 'operator' }>['role']>().toEqualTypeOf<'owner'>();
  });
});
