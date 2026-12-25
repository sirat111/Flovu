import { randomBytes } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { staffAccessNameOf, STAFF_ACCESS_NAME_HEADER } from '@fluvo/schemas';
import { buildApp } from '../../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import type { StaffAccessAuditEntry } from '../../src/staff-access/access-audit.js';
import {
  createStaffAccessStore,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// Zwei Fenster, ein Browser (ADR 0075, Nachtrag 2026-12-25): Fenster 1 zeigt Restaurant A, in Fenster 2 geht der
// Betreiber in B. Beide Fenster tragen danach das Cookie von B. Die App nennt mit jeder Anfrage den Zugriff, den sie
// anzeigt; der Server lehnt ab, was für einen anderen gedacht war, bevor irgendetwas geschieht. Die Angabe wählt nie ein
// Restaurant aus, sie ist nur Gegenprobe.
//
// Ohne Datenbank: Abgewiesene Anfragen enden im Sitzungs-Hook; eine durchgelassene erkennt man daran, dass sie erst an
// der Prüfung ihres Inhalts scheitert (400). Dass nichts geschrieben wird und beide Restaurants getrennt bleiben, zeigt
// `access-name.db.test.ts`. Erfundene Kennungen, Namen unter `.test`.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const RESTAURANT_ORIGIN = `https://${RESTAURANT_HOST}`;
const START = new Date('2026-12-14T09:00:00.000Z');
const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
const RESTAURANT_B = '7e57e57e-0000-4000-8000-0000000000b2';
const END = '/api/staff-access/end';
// Freigeschaltet für den Betreiber; ein Body mit unbekanntem Feld endet dort bei 400.
const OPENED = '/api/menu/categories';
const UNREADABLE = { unbekanntes_feld: true };

interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly store: StaffAccessStore;
  readonly written: StaffAccessAuditEntry[];
}

let open: FastifyInstance[] = [];

afterEach(async () => {
  for (const app of open) await app.close();
  open = [];
});

function harness(): Harness {
  const clock = movableClock(START);
  const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const written: StaffAccessAuditEntry[] = [];
  const app = buildApp({
    deps: clock.deps,
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: Buffer.alloc(32, 0x5a),
      checkSession: async () => true,
      customerAccess: {
        restaurantOrigin: RESTAURANT_ORIGIN,
        store,
        audit: async (entry) => void written.push(entry),
      },
    },
  });
  open.push(app);
  return { app, clock, store, written };
}

interface Window {
  // Das Cookie, das der Browser nach diesem Betreten in jedem Fenster trägt.
  readonly cookie: string;
  // Was ein Fenster nennt, das diesen Zugriff anzeigt.
  readonly name: string;
  readonly session: string;
}

function enter(h: Harness, tenantId: string): Window {
  const now = h.clock.deps.now();
  const ticket = h.store.issueTicket(
    { accountId: ACCOUNT, tenantId, credentialsMark: '2026-12-14 08:00:00.123456+00' },
    now,
  );
  const redeemed = redeemTicket(h.store, ticket, now);
  if (redeemed === null) throw new Error('test setup: ticket could not be redeemed');
  return {
    cookie: `${STAFF_ACCESS_COOKIE_NAME}=${redeemed.session}`,
    name: staffAccessNameOf({
      tenant_id: tenantId,
      access_started_at: redeemed.access.startedAt.toISOString(),
    }),
    session: redeemed.session,
  };
}

function send(
  h: Harness,
  request: {
    readonly method?: 'GET' | 'POST';
    readonly url: string;
    readonly cookie: string;
    readonly name?: string;
    readonly payload?: Record<string, unknown>;
  },
): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: request.method ?? 'POST',
    url: request.url,
    headers: {
      host: RESTAURANT_HOST,
      origin: RESTAURANT_ORIGIN,
      'sec-fetch-site': 'same-origin',
      cookie: request.cookie,
      ...(request.name === undefined ? {} : { [STAFF_ACCESS_NAME_HEADER]: request.name }),
    },
    ...(request.method === 'GET' ? {} : { payload: request.payload ?? UNREADABLE }),
  });
}

function setCookies(res: LightMyRequestResponse): string[] {
  const header = res.headers['set-cookie'];
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [String(header)];
}

describe('a window names the access it shows', () => {
  it('lets a write through that names the running access', async () => {
    const h = harness();
    const a = enter(h, RESTAURANT_A);
    const res = await send(h, { url: OPENED, cookie: a.cookie, name: a.name });
    expect(res.statusCode).toBe(400);
  });

  it('refuses a write of the window of A once the browser is in B', async () => {
    const h = harness();
    const a = enter(h, RESTAURANT_A);
    h.clock.advance(1000);
    const b = enter(h, RESTAURANT_B);
    const res = await send(h, { url: OPENED, cookie: b.cookie, name: a.name });
    expect(res.statusCode).toBe(412);
    expect(res.json()).toEqual({ error: 'other_staff_access' });
  });

  it('refuses a read of the window of A as well, so B never shows up in it', async () => {
    const h = harness();
    const a = enter(h, RESTAURANT_A);
    h.clock.advance(1000);
    const b = enter(h, RESTAURANT_B);
    for (const url of ['/api/session', '/api/orders']) {
      const res = await send(h, { method: 'GET', url, cookie: b.cookie, name: a.name });
      expect(res.statusCode, url).toBe(412);
    }
  });

  it('refuses the window of an earlier access to the same restaurant', async () => {
    const h = harness();
    const first = enter(h, RESTAURANT_A);
    h.clock.advance(1000);
    const second = enter(h, RESTAURANT_A);
    expect(second.name).not.toBe(first.name);
    const res = await send(h, { url: OPENED, cookie: second.cookie, name: first.name });
    expect(res.statusCode).toBe(412);
  });

  it('refuses a write that names no access, as an older app or the window of a person sends it', async () => {
    const h = harness();
    const a = enter(h, RESTAURANT_A);
    const res = await send(h, { url: OPENED, cookie: a.cookie });
    expect(res.statusCode).toBe(428);
    expect(res.json()).toEqual({ error: 'staff_access_not_named' });
  });

  // Das Fenster einer Person, in deren Browser der Betreiber inzwischen hineinging, zeigte sonst fremde Bestellungen.
  it.each(['/api/orders', '/api/owner-log', '/api/tenant-profile', '/api/live/state'])(
    'refuses the read %s that names no access',
    async (url) => {
      const h = harness();
      const a = enter(h, RESTAURANT_A);
      const res = await send(h, { method: 'GET', url, cookie: a.cookie });
      expect(res.statusCode).toBe(428);
      expect(res.json()).toEqual({ error: 'staff_access_not_named' });
    },
  );

  it.each(['', 'x', RESTAURANT_A, `${RESTAURANT_A}/`, `${RESTAURANT_A}/2026-12-14T09:00:00Z`])(
    'refuses the unusable name "%s"',
    async (name) => {
      const h = harness();
      const a = enter(h, RESTAURANT_A);
      const res = await send(h, { url: OPENED, cookie: a.cookie, name });
      expect(res.statusCode).toBe(412);
    },
  );

  it('opens nothing by itself: without a session a name answers 401', async () => {
    const h = harness();
    const a = enter(h, RESTAURANT_A);
    h.store.endSession(a.session, h.clock.deps.now());
    const res = await send(h, { url: OPENED, cookie: a.cookie, name: a.name });
    expect(res.statusCode).toBe(401);
  });

  it('keeps a blocked action blocked, named or not', async () => {
    const h = harness();
    const a = enter(h, RESTAURANT_A);
    for (const name of [{ name: a.name }, {}]) {
      const res = await send(h, { url: '/api/users', cookie: a.cookie, ...name });
      expect(res.statusCode).toBe(403);
    }
  });
});

describe('ending an access from an older window', () => {
  it('leaves the running access alone: nothing ends, no cookie changes, nothing is recorded', async () => {
    const h = harness();
    const a = enter(h, RESTAURANT_A);
    h.clock.advance(1000);
    const b = enter(h, RESTAURANT_B);
    const res = await send(h, { url: END, cookie: b.cookie, name: a.name, payload: {} });
    expect(res.statusCode).toBe(412);
    expect(res.json()).toEqual({ error: 'other_staff_access' });
    expect(setCookies(res)).toEqual([]);
    expect(h.store.resolve(b.session, h.clock.deps.now())?.tenantId).toBe(RESTAURANT_B);
    expect(h.written).toEqual([]);
  });

  it('ends the access the window shows, with or without a name', async () => {
    for (const named of [true, false]) {
      const h = harness();
      const a = enter(h, RESTAURANT_A);
      const res = await send(h, {
        url: END,
        cookie: a.cookie,
        ...(named ? { name: a.name } : {}),
        payload: {},
      });
      expect(res.statusCode).toBe(204);
      expect(h.written).toEqual([
        { event: 'ended', accountId: ACCOUNT, tenantId: RESTAURANT_A, reason: 'left' },
      ]);
    }
  });

  it('still clears the cookies when the server knows no access any more', async () => {
    const h = harness();
    const a = enter(h, RESTAURANT_A);
    h.store.endSession(a.session, h.clock.deps.now());
    const res = await send(h, { url: END, cookie: a.cookie, name: a.name, payload: {} });
    expect(res.statusCode).toBe(401);
    expect(setCookies(res)).toHaveLength(2);
  });
});
