import { randomBytes } from 'node:crypto';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedOpeningHours,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { AiIntakeReadResponseSchema, InvalidInputResponseSchema } from '@fluvo/schemas';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../src/plugins/auth.js';
import { createStaffAccessStore } from '../src/staff-access/session-store.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import { manualTicker } from './helpers/manual-ticker.js';
import { clockAt } from './helpers/preview-fixture.js';
import { accessNameHeader } from './helpers/staff-access-name.js';

// KI-Annahme ueber die Personal-Anmeldung (FA-13, Q15): `GET /api/ai-intake` liefert den Zustand zur Uhr des Servers,
// mit der Uhrzeit des Servers, `PUT /api/ai-intake` mit `{ enabled }` schaltet. Inhaber und Annahme duerfen beides;
// ohne Sitzung 401, eine Betreiber-Sitzung im Betrieb darf nicht schalten. Tenant, Akteur und Rolle kommen nur aus der
// Sitzung, der strikte Body kennt nur den Schalter. Lesen und Einschalten haben ein eigenes Budget je Geraet, das
// Ausschalten ein eigenes, grosszuegiges, das nur es selbst verbraucht. Erfundene Testdaten.

const URL = '/api/ai-intake';
const TUESDAY = 2;
// Dienstag 2026-12-15, 12:00 und 15:00 in Berlin.
const NOON = new Date('2026-12-15T11:00:00.000Z');
const BREAK = new Date('2026-12-15T14:00:00.000Z');

type App = ReturnType<typeof buildApp>;

let migrator: DbClient;
let app: App;
let ownerA: SessionFixture;
let annahmeA: SessionFixture;
let ownerB: SessionFixture;

// Ein Restaurant mit Mittagspause (11:30–14:00, 17:00–22:00 dienstags) und Sitzungen fuer Inhaber und Annahme.
async function restaurantWithLunchBreak(
  label: string,
): Promise<{ owner: SessionFixture; annahme: SessionFixture }> {
  const tenant = await seedTenant(migrator, {
    name: `Test-Pizzeria ${label} (erfunden)`,
    timezone: 'Europe/Berlin',
  });
  await seedOpeningHours(migrator, tenant.id, {
    weekday: TUESDAY,
    openTime: '11:30',
    closeTime: '14:00',
  });
  await seedOpeningHours(migrator, tenant.id, {
    weekday: TUESDAY,
    openTime: '17:00',
    closeTime: '22:00',
  });
  const owner = await seedSignedInSession(migrator, { role: 'owner', tenant, now: NOON });
  const annahme = await seedSignedInSession(migrator, { role: 'annahme', tenant, now: NOON });
  return { owner, annahme };
}

function get(target: App, cookie: string | undefined) {
  return target.inject({
    method: 'GET',
    url: URL,
    ...(cookie === undefined ? {} : { headers: { cookie } }),
  });
}

function put(target: App, cookie: string | undefined, payload: unknown) {
  return target.inject({
    method: 'PUT',
    url: URL,
    payload: JSON.stringify(payload),
    headers: {
      'content-type': 'application/json',
      ...(cookie === undefined ? {} : { cookie }),
    },
  });
}

async function readOf(target: App, cookie: string) {
  const res = await get(target, cookie);
  expect(res.statusCode).toBe(200);
  return AiIntakeReadResponseSchema.parse(res.json());
}

async function stateOf(target: App, cookie: string) {
  return (await readOf(target, cookie)).state;
}

async function intakeEvents(tenantId: string) {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ actor: string; payload: unknown }>(
      `select actor, payload from order_events
        where type = 'voice_intake.switched' order by occurred_at, id`,
    );
    return res.rows;
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  const a = await restaurantWithLunchBreak('KI-Route A');
  const b = await restaurantWithLunchBreak('KI-Route B');
  ownerA = a.owner;
  annahmeA = a.annahme;
  ownerB = b.owner;
  app = buildApp({ deps: clockAt(NOON) });
});

afterAll(async () => {
  await app.close();
  await closeQuietly(migrator);
});

describe(`GET ${URL}`, () => {
  it('reads switched off for a restaurant without a setting, with the opening at the server clock', async () => {
    const fresh = await restaurantWithLunchBreak('KI-Route frisch');
    expect(await stateOf(app, fresh.owner.cookie)).toEqual({
      decision: 'switched_off',
      switched_on: false,
      opening: { outcome: 'open', next_step: 'proceed', open_until: '14:00' },
    });
  });

  it('names the server time of the request, not the time the session was signed in', async () => {
    const r = await restaurantWithLunchBreak('KI-Route Serverzeit');
    const clock = movableClock(NOON);
    const target = buildApp({ deps: clock.deps });
    try {
      expect((await readOf(target, r.owner.cookie)).server_time).toBe(NOON.toISOString());
      clock.advance(3 * 60_000);
      expect((await readOf(target, r.annahme.cookie)).server_time).toBe('2026-12-15T11:03:00.000Z');
    } finally {
      await target.close();
    }
  });

  it('is readable for the annahme as well as for the owner', async () => {
    expect((await get(app, annahmeA.cookie)).statusCode).toBe(200);
    expect((await get(app, ownerA.cookie)).statusCode).toBe(200);
  });

  it('answers 401 without a session', async () => {
    expect((await get(app, undefined)).statusCode).toBe(401);
  });

  it('decides with the clock of the server: closed in the lunch break', async () => {
    const r = await restaurantWithLunchBreak('KI-Route Pause');
    expect((await put(app, r.owner.cookie, { enabled: true })).statusCode).toBe(200);
    const atBreak = buildApp({ deps: clockAt(BREAK) });
    try {
      expect(await stateOf(atBreak, r.annahme.cookie)).toEqual({
        decision: 'closed',
        switched_on: true,
        opening: {
          outcome: 'closed',
          next_step: 'inform_closed',
          reopens_at: '2026-12-15T16:00:00.000Z',
          timezone: 'Europe/Berlin',
        },
      });
    } finally {
      await atBreak.close();
    }
  });
});

describe(`PUT ${URL}`, () => {
  it('lets the owner switch on, records the actor once, and reads active back', async () => {
    const r = await restaurantWithLunchBreak('KI-Route Inhaber');
    const saved = await put(app, r.owner.cookie, { enabled: true });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ ok: true, changed: true });
    expect(await stateOf(app, r.owner.cookie)).toMatchObject({
      decision: 'active',
      switched_on: true,
    });

    const again = await put(app, r.owner.cookie, { enabled: true });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ ok: true, changed: false });
    expect(await intakeEvents(r.owner.tenantId)).toEqual([
      { actor: r.owner.actor, payload: { from: false, to: true } },
    ]);
  });

  it('lets the annahme switch off and records the annahme as actor', async () => {
    const r = await restaurantWithLunchBreak('KI-Route Annahme');
    await put(app, r.owner.cookie, { enabled: true });
    const res = await put(app, r.annahme.cookie, { enabled: false });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, changed: true });
    expect(await stateOf(app, r.annahme.cookie)).toMatchObject({ decision: 'switched_off' });
    expect(await intakeEvents(r.owner.tenantId)).toEqual([
      { actor: r.owner.actor, payload: { from: false, to: true } },
      { actor: r.annahme.actor, payload: { from: true, to: false } },
    ]);
  });

  it('answers 401 without a session and changes nothing', async () => {
    expect((await put(app, undefined, { enabled: true })).statusCode).toBe(401);
  });

  it.each([
    ['the switch as text', { enabled: 'true' }, 'enabled'],
    ['the switch as a number', { enabled: 1 }, 'enabled'],
    ['a missing switch', {}, 'enabled'],
  ])('answers 400 invalid_input for %s and names the field', async (_label, body, path) => {
    const r = await restaurantWithLunchBreak('KI-Route ungueltig');
    const res = await put(app, r.owner.cookie, body);
    expect(res.statusCode).toBe(400);
    const parsed = InvalidInputResponseSchema.parse(res.json());
    expect(parsed.error).toBe('invalid_input');
    expect(parsed.issues?.map((issue) => issue.path)).toContain(path);
    expect(await stateOf(app, r.owner.cookie)).toMatchObject({ switched_on: false });
    expect(await intakeEvents(r.owner.tenantId)).toEqual([]);
  });

  it.each([
    ['role', 'owner'],
    ['actor', 'user:0a11ce00-0000-4000-8000-000000000124'],
    ['tenant_id', '11111111-1111-4111-8111-111111111111'],
  ])('answers 400 for %s in the body', async (key, value) => {
    const res = await put(app, annahmeA.cookie, { enabled: true, [key]: value });
    expect(res.statusCode).toBe(400);
  });
});

// Eine App mit eingeschaltetem Betreiber-Bereich; `accessTo` loest eine Zugriffs-Sitzung auf genau ein Restaurant ein
// und gibt ihr Cookie zurueck.
async function withOperatorAccess(
  run: (target: App, accessTo: (tenantId: string) => Promise<string>) => Promise<void>,
): Promise<void> {
  const operatorHost = 'betrieb.flovu.test';
  const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const clock = movableClock(NOON);
  const withAccess = buildApp({
    deps: clock.deps,
    log: { level: 'warn', stream: { write: () => undefined } },
    operator: {
      host: operatorHost,
      port: 443,
      totpKey: Buffer.alloc(32, 0x5a),
      checkSession: async () => true,
      customerAccess: {
        store,
        audit: async () => undefined,
        sweep: { ticker: manualTicker().ticker },
        restaurantOrigin: 'https://app.flovu.test',
      },
    },
  });
  const accessTo = async (tenantId: string): Promise<string> => {
    const ticket = store.issueTicket(
      {
        accountId: '7e57e57e-0000-4000-8000-0000000000a1',
        tenantId,
        credentialsMark: '2026-12-14 08:00:00.123456+00',
      },
      clock.deps.now(),
    );
    const redeemed: LightMyRequestResponse = await withAccess.inject({
      method: 'POST',
      url: '/api/staff-access/redeem',
      remoteAddress: '198.51.100.51',
      headers: {
        host: 'app.flovu.test',
        origin: `https://${operatorHost}`,
        'sec-fetch-site': 'same-site',
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: `ticket=${encodeURIComponent(ticket)}`,
    });
    expect(redeemed.statusCode).toBe(303);
    const setCookie = [redeemed.headers['set-cookie'] ?? []].flat().map(String);
    const access = setCookie
      .find((cookie) => cookie.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`))
      ?.split(';', 1)[0];
    if (access === undefined) throw new Error('test setup: no access cookie set');
    return access;
  };
  try {
    await run(withAccess, accessTo);
  } finally {
    await withAccess.close();
  }
}

describe(`${URL} with an operator access session`, () => {
  it('reads the state of exactly the restaurant of the access session', async () => {
    const on = await restaurantWithLunchBreak('KI-Route Betreiber an');
    const off = await restaurantWithLunchBreak('KI-Route Betreiber aus');
    expect((await put(app, on.owner.cookie, { enabled: true })).statusCode).toBe(200);

    await withOperatorAccess(async (target, accessTo) => {
      const read = async (tenantId: string) => {
        const res = await target.inject({
          method: 'GET',
          url: URL,
          remoteAddress: '198.51.100.51',
          headers: {
            host: 'app.flovu.test',
            cookie: await accessTo(tenantId),
            ...accessNameHeader(tenantId, NOON),
          },
        });
        expect(res.statusCode).toBe(200);
        return AiIntakeReadResponseSchema.parse(res.json()).state;
      };
      expect(await read(on.owner.tenantId)).toMatchObject({
        decision: 'active',
        switched_on: true,
      });
      expect(await read(off.owner.tenantId)).toMatchObject({
        decision: 'switched_off',
        switched_on: false,
      });
    });
  });

  it('answers 403 to a switch and leaves the switch and the log untouched', async () => {
    const r = await restaurantWithLunchBreak('KI-Route Betreiber');
    await withOperatorAccess(async (target, accessTo) => {
      const res = await target.inject({
        method: 'PUT',
        url: URL,
        remoteAddress: '198.51.100.51',
        headers: {
          host: 'app.flovu.test',
          'content-type': 'application/json',
          cookie: await accessTo(r.owner.tenantId),
        },
        payload: JSON.stringify({ enabled: true }),
      });
      expect(res.statusCode).toBe(403);
    });
    expect(await stateOf(app, r.owner.cookie)).toMatchObject({ switched_on: false });
    expect(await intakeEvents(r.owner.tenantId)).toEqual([]);
  });
});

describe(`${URL} throttle`, () => {
  const tight = { limit: 2, windowMs: 60_000, maxKeys: 100, globalLimit: 1_000 };
  const roomy = { limit: 100, windowMs: 60_000, maxKeys: 100, globalLimit: 1_000 };

  it('answers 429 to reads and to switching on once the budget of the device is used up', async () => {
    const r = await restaurantWithLunchBreak('KI-Route Drossel');
    const throttled = buildApp({ deps: movableClock(NOON).deps, aiIntakeThrottle: tight });
    try {
      expect((await put(throttled, r.owner.cookie, { enabled: true })).statusCode).toBe(200);
      expect((await get(throttled, r.owner.cookie)).statusCode).toBe(200);
      const limitedRead = await get(throttled, r.owner.cookie);
      expect(limitedRead.statusCode).toBe(429);
      expect(limitedRead.json()).toEqual({ error: 'too_many_requests' });
      const limitedOn = await put(throttled, r.owner.cookie, { enabled: true });
      expect(limitedOn.statusCode).toBe(429);
      expect(limitedOn.json()).toEqual({ error: 'too_many_requests' });
    } finally {
      await throttled.close();
    }
    expect(await intakeEvents(r.owner.tenantId)).toHaveLength(1);
  });

  it('still switches off when reads and switching on used up their budget, so the AI can be stopped', async () => {
    const r = await restaurantWithLunchBreak('KI-Route Notaus');
    const throttled = buildApp({
      deps: movableClock(NOON).deps,
      aiIntakeThrottle: tight,
      aiIntakeOffThrottle: roomy,
    });
    try {
      expect((await put(throttled, r.owner.cookie, { enabled: true })).statusCode).toBe(200);
      expect((await get(throttled, r.owner.cookie)).statusCode).toBe(200);
      expect((await get(throttled, r.owner.cookie)).statusCode).toBe(429);

      const off = await put(throttled, r.owner.cookie, { enabled: false });
      expect(off.statusCode).toBe(200);
      expect(off.json()).toEqual({ ok: true, changed: true });
      for (let n = 0; n < 5; n += 1) {
        expect((await put(throttled, r.owner.cookie, { enabled: false })).statusCode).toBe(200);
      }
    } finally {
      await throttled.close();
    }
    expect(await stateOf(app, r.owner.cookie)).toMatchObject({ switched_on: false });
    expect((await intakeEvents(r.owner.tenantId)).map((event) => event.payload)).toEqual([
      { from: false, to: true },
      { from: true, to: false },
    ]);
  });

  it('answers 429 to switching off once its own budget is used up, and only switching off spends it', async () => {
    const r = await restaurantWithLunchBreak('KI-Route Aus-Topf');
    const throttled = buildApp({
      deps: movableClock(NOON).deps,
      aiIntakeThrottle: roomy,
      aiIntakeOffThrottle: tight,
    });
    try {
      expect((await put(throttled, r.owner.cookie, { enabled: true })).statusCode).toBe(200);
      for (let n = 0; n < 2; n += 1) {
        expect((await put(throttled, r.owner.cookie, { enabled: false })).statusCode).toBe(200);
      }
      const limitedOff = await put(throttled, r.owner.cookie, { enabled: false });
      expect(limitedOff.statusCode).toBe(429);
      expect(limitedOff.json()).toEqual({ error: 'too_many_requests' });
      expect(limitedOff.headers['retry-after']).toBeDefined();

      expect((await get(throttled, r.owner.cookie)).statusCode).toBe(200);
      expect((await put(throttled, r.owner.cookie, { enabled: true })).statusCode).toBe(200);
    } finally {
      await throttled.close();
    }
    expect((await intakeEvents(r.owner.tenantId)).map((event) => event.payload)).toEqual([
      { from: false, to: true },
      { from: true, to: false },
      { from: false, to: true },
    ]);
  });

  it('counts an invalid body that only looks like switching off against reads and switching on', async () => {
    const r = await restaurantWithLunchBreak('KI-Route Aus ungueltig');
    const throttled = buildApp({
      deps: movableClock(NOON).deps,
      aiIntakeThrottle: tight,
      aiIntakeOffThrottle: roomy,
    });
    try {
      expect((await get(throttled, r.owner.cookie)).statusCode).toBe(200);
      expect((await get(throttled, r.owner.cookie)).statusCode).toBe(200);
      const limited = await put(throttled, r.owner.cookie, { enabled: false, extra: 1 });
      expect(limited.statusCode).toBe(429);
      expect(limited.json()).toEqual({ error: 'too_many_requests' });
    } finally {
      await throttled.close();
    }
  });

  it('does not slow down the switch when the other owner maintenance used up its budget', async () => {
    const r = await restaurantWithLunchBreak('KI-Route eigener Topf');
    const throttled = buildApp({
      deps: movableClock(NOON).deps,
      ownerMenuThrottle: { limit: 1, windowMs: 60_000, maxKeys: 100, globalLimit: 1_000 },
    });
    try {
      expect(
        (
          await throttled.inject({
            method: 'GET',
            url: '/api/opening-hours',
            headers: { cookie: r.owner.cookie },
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await throttled.inject({
            method: 'GET',
            url: '/api/opening-hours',
            headers: { cookie: r.owner.cookie },
          })
        ).statusCode,
      ).toBe(429);
      for (let n = 0; n < 3; n += 1) {
        expect((await get(throttled, r.owner.cookie)).statusCode).toBe(200);
      }
      expect((await put(throttled, r.owner.cookie, { enabled: true })).statusCode).toBe(200);
      expect((await put(throttled, r.owner.cookie, { enabled: false })).statusCode).toBe(200);
    } finally {
      await throttled.close();
    }
  });

  it('does not slow down the other owner maintenance when the switch used up its budgets', async () => {
    const r = await restaurantWithLunchBreak('KI-Route Pflege frei');
    const throttled = buildApp({
      deps: movableClock(NOON).deps,
      aiIntakeThrottle: { limit: 1, windowMs: 60_000, maxKeys: 100, globalLimit: 1_000 },
      aiIntakeOffThrottle: { limit: 1, windowMs: 60_000, maxKeys: 100, globalLimit: 1_000 },
    });
    try {
      expect((await get(throttled, r.owner.cookie)).statusCode).toBe(200);
      expect((await get(throttled, r.owner.cookie)).statusCode).toBe(429);
      expect((await put(throttled, r.owner.cookie, { enabled: false })).statusCode).toBe(200);
      expect((await put(throttled, r.owner.cookie, { enabled: false })).statusCode).toBe(429);
      for (let n = 0; n < 3; n += 1) {
        expect(
          (
            await throttled.inject({
              method: 'GET',
              url: '/api/opening-hours',
              headers: { cookie: r.owner.cookie },
            })
          ).statusCode,
        ).toBe(200);
      }
    } finally {
      await throttled.close();
    }
  });
});

describe('two restaurants', () => {
  it('lets A switch only its own restaurant, never the one of B', async () => {
    expect((await put(app, ownerA.cookie, { enabled: true })).statusCode).toBe(200);
    expect(await stateOf(app, ownerA.cookie)).toMatchObject({ decision: 'active' });
    expect(await stateOf(app, ownerB.cookie)).toMatchObject({
      decision: 'switched_off',
      switched_on: false,
    });
    expect(await intakeEvents(ownerB.tenantId)).toEqual([]);

    expect((await put(app, ownerB.cookie, { enabled: true })).statusCode).toBe(200);
    expect((await put(app, annahmeA.cookie, { enabled: false })).statusCode).toBe(200);
    expect(await stateOf(app, ownerB.cookie)).toMatchObject({ decision: 'active' });
    expect(await stateOf(app, ownerA.cookie)).toMatchObject({ decision: 'switched_off' });
  });
});
