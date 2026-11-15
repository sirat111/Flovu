import { randomBytes, randomUUID } from 'node:crypto';
import {
  closeQuietly,
  connectMigrator,
  freshToken,
  runAsTenant,
  seedDevice,
  seedSession,
  sha256Hex,
  type DbClient,
} from '@fluvo/db/testing';
import {
  BusinessDayClosingResponseSchema,
  DaySummaryResponseSchema,
  IncompleteOrderListItemSchema,
  OwnerLogResponseSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import {
  SESSION_COOKIE,
  seedSignedInSession,
  unknownSessionCookie,
  type SessionFixture,
} from './helpers/auth-fixture.js';
import {
  BROKEN_NAME,
  BROKEN_STREET,
  checkedOrders,
  insertBrokenDelivery,
} from './helpers/incomplete-order-fixture.js';

// `POST /api/incomplete-orders/review`: Der Inhaber markiert die Bestellungen eines Hinweises auf unvollständig
// gespeicherte, schon beendete Bestellungen als gesehen (ADR 0041, ADR 0052). Danach nennen sie weder Übersicht und
// Tagesabschluss noch die Lesewege der Annahme, auf jedem Gerät. Je Bestellung genau ein Ereignis, nur mit IDs; die
// Person steht im Protokoll mit Namen, das nur der Inhaber liest. Nur der Inhaber; Tenant, Rolle und Akteur aus der
// Sitzung, der Body kennt nur die IDs. Fremd und unbekannt sind dasselbe 404. Erfundene Testdaten.

const NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Berlin, Geschäftstag 2026-10-06
const TODAY = '2026-10-06';
const URL = '/api/incomplete-orders/review';
const OWNER_NAME = 'Sven Gesehen (erfunden)';
const deps: ApiDeps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};
const IncompleteListSchema = z.object({ incomplete: z.array(IncompleteOrderListItemSchema) });

type App = ReturnType<typeof buildApp>;

function collectingLog(lines: string[]) {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

describe('POST /api/incomplete-orders/review', () => {
  let migrator: DbClient;
  let app: App;
  const logLines: string[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = buildApp({ deps, log: collectingLog(logLines) });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function owner(): Promise<SessionFixture> {
    const session = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    await runAsTenant(migrator, session.tenantId, async () => {
      await migrator.query(`update users set display_name = $1 where id = $2`, [
        OWNER_NAME,
        session.userId,
      ]);
    });
    return session;
  }

  // Derselbe Inhaber, auf einem weiteren Gerät angemeldet: Je Tenant gibt es nur einen Inhaber.
  async function secondDeviceOf(session: SessionFixture): Promise<SessionFixture> {
    const deviceId = await seedDevice(migrator, session.tenantId, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    const sessionToken = freshToken();
    await seedSession(migrator, session.tenantId, {
      userId: session.userId,
      deviceId,
      tokenHash: sha256Hex(sessionToken),
      createdAt: NOW,
      expiresAt: new Date(NOW.getTime() + 24 * 60 * 60 * 1000),
    });
    return { ...session, deviceId, sessionToken, cookie: `${SESSION_COOKIE}=${sessionToken}` };
  }

  function annahmeOf(session: SessionFixture): Promise<SessionFixture> {
    return seedSignedInSession(migrator, { role: 'annahme', tenant: session.tenant, now: NOW });
  }

  function endedBroken(session: SessionFixture): Promise<string> {
    return insertBrokenDelivery(migrator, session.tenantId, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
  }

  function post(cookie: string | undefined, payload: unknown, on: App = app) {
    return on.inject({
      method: 'POST',
      url: URL,
      headers: {
        'content-type': 'application/json',
        ...(cookie === undefined ? {} : { cookie }),
      },
      payload: JSON.stringify(payload),
    });
  }

  // Eine heile, übergebene Abholung mit Endereignis.
  async function intactHandedOver(session: SessionFixture): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, session.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'handed_over', $4::date, 'manual', 795, 795)`,
        [id, session.tenantId, id, TODAY],
      );
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
         values ($1, 1, $2, 'order.handed_over', '{"to":"handed_over"}'::jsonb, 'system',
                 '2026-10-06T09:00:00.000Z'::timestamptz)`,
        [session.tenantId, id],
      );
    });
    return id;
  }

  function get(url: string, cookie: string) {
    return app.inject({ method: 'GET', url, headers: { cookie } });
  }

  async function summaryIds(session: SessionFixture): Promise<string[]> {
    const res = await get('/api/business-days/today', session.cookie);
    expect(res.statusCode).toBe(200);
    return checkedOrders(DaySummaryResponseSchema.parse(res.json()).incomplete).map((o) => o.id);
  }

  async function closingIds(session: SessionFixture): Promise<string[]> {
    const res = await get('/api/business-days/closing', session.cookie);
    expect(res.statusCode).toBe(200);
    return checkedOrders(BusinessDayClosingResponseSchema.parse(res.json()).incomplete).map(
      (o) => o.id,
    );
  }

  // Was die Annahme als „kann nicht angezeigt werden“ führt, über alle ihre Listen.
  async function annahmeIncompleteIds(annahme: SessionFixture): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const url of ['/api/orders?view=open', '/api/orders?view=done', '/api/orders?view=day']) {
      const res = await get(url, annahme.cookie);
      expect(res.statusCode, url).toBe(200);
      for (const item of IncompleteListSchema.parse(res.json()).incomplete) ids.add(item.id);
    }
    return ids;
  }

  async function reviewEventsOf(
    tenantId: string,
  ): Promise<readonly { order_id: string; actor: string; payload: unknown }[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ order_id: string; actor: string; payload: unknown }>(
        `select order_id, actor, payload from order_events
          where tenant_id = $1 and type = 'order.incomplete_reviewed'
          order by occurred_at, seq`,
        [tenantId],
      );
      return res.rows;
    });
  }

  it('the owner marks a note as seen; overview, closing and the annahme no longer name it', async () => {
    const session = await owner();
    const annahme = await annahmeOf(session);
    const first = await endedBroken(session);
    const second = await insertBrokenDelivery(migrator, session.tenantId, {
      state: 'cancelled_without_event',
      businessDate: TODAY,
    });
    expect(await annahmeIncompleteIds(annahme)).toEqual(new Set([first, second]));

    const res = await post(session.cookie, { order_ids: [first, second] });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, changed: true });
    expect(await summaryIds(session)).toEqual([]);
    expect(await closingIds(session)).toEqual([]);
    expect(await annahmeIncompleteIds(annahme)).toEqual(new Set());
  });

  it('writes one event per order with an empty payload and the session as actor', async () => {
    const session = await owner();
    const first = await endedBroken(session);
    const second = await endedBroken(session);

    await post(session.cookie, { order_ids: [first, second] });

    const events = await reviewEventsOf(session.tenantId);
    expect(new Set(events.map((e) => e.order_id))).toEqual(new Set([first, second]));
    expect(events.map((e) => [e.actor, e.payload])).toEqual([
      [session.actor, {}],
      [session.actor, {}],
    ]);
    const stored = JSON.stringify(events);
    expect(stored).not.toContain(BROKEN_NAME);
    expect(stored).not.toContain(BROKEN_STREET);
    expect(stored).not.toContain(OWNER_NAME);
  });

  it('a second tap and a second device answer changed:false; there is still one event', async () => {
    const session = await owner();
    const secondDevice = await secondDeviceOf(session);
    const ended = await endedBroken(session);

    expect((await post(session.cookie, { order_ids: [ended] })).json()).toEqual({
      ok: true,
      changed: true,
    });
    const again = await post(session.cookie, { order_ids: [ended] });
    const other = await post(secondDevice.cookie, { order_ids: [ended] });

    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ ok: true, changed: false });
    expect(other.statusCode).toBe(200);
    expect(other.json()).toEqual({ ok: true, changed: false });
    expect((await reviewEventsOf(session.tenantId)).map((e) => e.actor)).toEqual([session.actor]);
    // Auf dem zweiten Gerät ist der Hinweis ebenso weg.
    expect(await summaryIds(secondDevice)).toEqual([]);
  });

  it('a new incompletely saved order brings a note again, for the owner and the annahme', async () => {
    const session = await owner();
    const annahme = await annahmeOf(session);
    const reviewed = await endedBroken(session);
    await post(session.cookie, { order_ids: [reviewed] });

    const fresh = await endedBroken(session);

    expect(await summaryIds(session)).toEqual([fresh]);
    expect(await annahmeIncompleteIds(annahme)).toEqual(new Set([fresh]));
  });

  it('is 403 for the annahme and 401 without a session; nothing is written', async () => {
    const session = await owner();
    const annahme = await annahmeOf(session);
    const ended = await endedBroken(session);

    const asAnnahme = await post(annahme.cookie, { order_ids: [ended] });
    const anonymous = await post(unknownSessionCookie(), { order_ids: [ended] });
    const noCookie = await post(undefined, { order_ids: [ended] });

    expect(asAnnahme.statusCode).toBe(403);
    expect(asAnnahme.json()).toEqual({ error: 'forbidden' });
    expect(anonymous.statusCode).toBe(401);
    expect(noCookie.statusCode).toBe(401);
    expect(await reviewEventsOf(session.tenantId)).toEqual([]);
    expect(await summaryIds(session)).toEqual([ended]);
  });

  it('is 400 for a body with role or actor, an empty list or the same order twice', async () => {
    const session = await owner();
    const ended = await endedBroken(session);

    for (const payload of [
      { order_ids: [ended], role: 'owner' },
      { order_ids: [ended], actor: 'system' },
      { order_ids: [] },
      { order_ids: [ended, ended] },
      { order_ids: ['0412'] },
      {},
    ]) {
      const res = await post(session.cookie, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect(await reviewEventsOf(session.tenantId)).toEqual([]);
  });

  it('is 409 for an order still open or not incomplete; nothing of the note is written', async () => {
    const session = await owner();
    const ended = await endedBroken(session);
    const open = await insertBrokenDelivery(migrator, session.tenantId, { businessDate: TODAY });

    const stillOpen = await post(session.cookie, { order_ids: [ended, open] });

    expect(stillOpen.statusCode).toBe(409);
    expect(stillOpen.json()).toEqual({ ok: false, error: 'still_open' });

    const intact = await intactHandedOver(session);
    const notIncomplete = await post(session.cookie, { order_ids: [ended, intact] });

    expect(notIncomplete.statusCode).toBe(409);
    expect(notIncomplete.json()).toEqual({ ok: false, error: 'not_incomplete' });
    expect(await reviewEventsOf(session.tenantId)).toEqual([]);
    expect(new Set(await summaryIds(session))).toEqual(new Set([ended, open]));
  });

  it('two tenants: an order of B or an unknown one is the same 404; nothing changes at A or B', async () => {
    const ownerA = await owner();
    const ownerB = await owner();
    const ofA = await endedBroken(ownerA);
    const ofB = await endedBroken(ownerB);

    for (const ids of [[ofB], [randomUUID()], [ofA, ofB]]) {
      const res = await post(ownerA.cookie, { order_ids: ids });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    }

    expect(await reviewEventsOf(ownerA.tenantId)).toEqual([]);
    expect(await reviewEventsOf(ownerB.tenantId)).toEqual([]);
    expect(await summaryIds(ownerA)).toEqual([ofA]);
    expect(await summaryIds(ownerB)).toEqual([ofB]);

    // Gegenprobe: B markiert die eigene; bei A bleibt alles, wie es war.
    expect((await post(ownerB.cookie, { order_ids: [ofB] })).statusCode).toBe(200);
    expect(await summaryIds(ownerB)).toEqual([]);
    expect(await summaryIds(ownerA)).toEqual([ofA]);
  });

  it('the owner log names the owner who did it; the annahme cannot read it', async () => {
    const session = await owner();
    const annahme = await annahmeOf(session);
    // Beendet ohne eigenes Ereignis: So ist „gesehen“ das einzige, was das Protokoll zu dieser Bestellung führt.
    const ended = await insertBrokenDelivery(migrator, session.tenantId, {
      state: 'cancelled_without_event',
      businessDate: TODAY,
    });
    expect((await post(session.cookie, { order_ids: [ended] })).statusCode).toBe(200);

    const res = await get('/api/owner-log?area=orders', session.cookie);
    expect(res.statusCode).toBe(200);
    const page = OwnerLogResponseSchema.parse(res.json());
    expect(page.entries.map((e) => [e.change.type, e.actor])).toEqual([
      ['order.incomplete_reviewed', { kind: 'staff', name: OWNER_NAME, role: 'owner' }],
    ]);
    expect(page.entries[0]?.change).toEqual({
      type: 'order.incomplete_reviewed',
      order: { id: ended, number: ended },
    });

    const asAnnahme = await get('/api/owner-log?area=orders', annahme.cookie);
    expect(asAnnahme.statusCode).toBe(403);
    expect(asAnnahme.body).not.toContain(OWNER_NAME);
  });

  it('logs neither customer data nor the name of the owner', async () => {
    const session = await owner();
    const ended = await endedBroken(session);
    logLines.length = 0;

    expect((await post(session.cookie, { order_ids: [ended] })).statusCode).toBe(200);
    await get('/api/owner-log', session.cookie);

    const scanned = logLines.join('\n');
    for (const forbidden of [BROKEN_NAME, BROKEN_STREET, OWNER_NAME]) {
      expect(scanned).not.toContain(forbidden);
    }
  });

  it('is braked per device like the other owner writes; another restaurant is not', async () => {
    const ownerA = await owner();
    const ownerB = await owner();
    const ofA = await endedBroken(ownerA);
    const ofB = await endedBroken(ownerB);
    const braked = buildApp({
      deps,
      ownerMenuThrottle: {
        limit: 2,
        tenantLimit: 100,
        windowMs: 60_000,
        maxKeys: 100,
        globalLimit: 100,
      },
    });
    try {
      expect((await post(ownerA.cookie, { order_ids: [ofA] }, braked)).statusCode).toBe(200);
      expect((await post(ownerA.cookie, { order_ids: [ofA] }, braked)).statusCode).toBe(200);
      const limited = await post(ownerA.cookie, { order_ids: [ofA] }, braked);
      expect(limited.statusCode).toBe(429);
      expect(limited.headers['retry-after']).toBeDefined();
      expect((await post(ownerB.cookie, { order_ids: [ofB] }, braked)).statusCode).toBe(200);
    } finally {
      await braked.close();
    }
  });
});
