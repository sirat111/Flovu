import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
  type DbClient,
} from '@fluvo/db/testing';
import { BusinessDayClosingResponseSchema } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import {
  seedSignedInSession,
  unknownSessionCookie,
  type SessionFixture,
} from './helpers/auth-fixture.js';

// `POST /api/business-days/reopen` → reopenBusinessDay (ADR 0082). Der Body nennt nur den Abschluss und den Grund;
// Rolle, Akteur, Person und Restaurant kommen allein aus der Sitzung. Nur der Inhaber; ein Abschluss eines anderen
// Restaurants sieht aus wie keiner (404); ein Abschluss eines vergangenen Tages ist 409 `not_current_day`. Danach nimmt
// die Route der Bestellungen wieder an, und die Seite Tagesabschluss zeigt den Tag offen.
//
// Gegen echtes PostgreSQL; nachgelesen mit `fluvo_app` unter dem Tenant. Erfundene Restaurants und Personen.

const NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Berlin, Geschaeftstag 2026-10-06
const TODAY = '2026-10-06';
const YESTERDAY = '2026-10-05';
const deps: ApiDeps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};
const URL_REOPEN = '/api/business-days/reopen';

describe('POST /api/business-days/reopen', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let app: FastifyInstance;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    app = buildApp({ deps });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const post = (url: string, cookie: string, payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url, headers: { cookie }, payload });

  async function closeDay(owner: SessionFixture, businessDate: string): Promise<string> {
    const res = await post('/api/business-days/close', owner.cookie, {
      business_date: businessDate,
    });
    if (res.statusCode !== 200) throw new Error(`test setup: close (${res.statusCode})`);
    const closingId: unknown = Reflect.get(res.json(), 'closing_id');
    if (typeof closingId !== 'string') throw new Error('test setup: no closing id');
    return closingId;
  }

  async function reopeningsOf(tenantId: string): Promise<number> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ n: string }>(
        `select count(*)::text as n from business_day_reopenings`,
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function dayEventsOf(tenantId: string): Promise<string[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ type: string }>(
        `select type from order_events
          where type in ('business_day.closed', 'business_day.reopened')
          order by occurred_at, id`,
      );
      return res.rows.map((r) => r.type);
    });
  }

  async function orderBody(owner: SessionFixture): Promise<Record<string, unknown>> {
    const tree = await seedMenuTree(migrator, owner.tenantId);
    const item = await seedOrderableItem(migrator, owner.tenantId, tree.categoryId, {
      priceCents: 1100,
    });
    return {
      order_type: 'takeaway',
      items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
      contact_name: 'Gast Route (erfunden)',
      contact_phone: '+49 30 23125 372',
    };
  }

  it('the owner reopens the closing of today: 200, and orders are taken again', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const order = await orderBody(owner);
    const closingId = await closeDay(owner, TODAY);
    const refused = await post('/api/orders', owner.cookie, {
      ...order,
      idempotency_key: `reopen-route-${randomUUID()}`,
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: 'day_closed' });

    const res = await post(URL_REOPEN, owner.cookie, {
      closing_id: closingId,
      reason: 'closed_by_mistake',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ok: true,
      business_date: TODAY,
      closing_id: closingId,
      reopening_id: expect.any(String),
      changed: true,
      day_open: true,
    });
    const accepted = await post('/api/orders', owner.cookie, {
      ...order,
      idempotency_key: `reopen-route-${randomUUID()}`,
    });
    expect(accepted.statusCode).toBe(201);
    expect(await dayEventsOf(owner.tenantId)).toEqual([
      'business_day.closed',
      'business_day.reopened',
    ]);
  });

  it('a repeat answers 200 with the same reopening and writes nothing more', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const closingId = await closeDay(owner, TODAY);
    const body = { closing_id: closingId, reason: 'more_orders' };

    const first = await post(URL_REOPEN, owner.cookie, body);
    const second = await post(URL_REOPEN, owner.cookie, body);

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({
      changed: false,
      day_open: true,
      reopening_id: Reflect.get(first.json(), 'reopening_id'),
    });
    expect(await reopeningsOf(owner.tenantId)).toBe(1);
  });

  it('the closing page names the closing in effect and shows the day open after reopening', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const closingId = await closeDay(owner, TODAY);
    const page = async () =>
      BusinessDayClosingResponseSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: '/api/business-days/closing',
            headers: { cookie: owner.cookie },
          })
        ).json(),
      );

    expect((await page()).closed).toMatchObject({ closing_id: closingId });
    await post(URL_REOPEN, owner.cookie, { closing_id: closingId, reason: 'correction' });
    expect((await page()).closed).toBeNull();
  });

  it('is 403 for a person of the annahme, and nothing is written', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const annahme = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: owner.tenant,
      now: NOW,
    });
    const closingId = await closeDay(owner, TODAY);

    const res = await post(URL_REOPEN, annahme.cookie, {
      closing_id: closingId,
      reason: 'closed_by_mistake',
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden' });
    expect(await reopeningsOf(owner.tenantId)).toBe(0);
  });

  it('is 401 without a session', async () => {
    const res = await post(URL_REOPEN, unknownSessionCookie(), {
      closing_id: randomUUID(),
      reason: 'closed_by_mistake',
    });
    expect(res.statusCode).toBe(401);
  });

  it('is 409 not_current_day for the closing of a past day, and nothing is written', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const closingId = await closeDay(owner, YESTERDAY);

    const res = await post(URL_REOPEN, owner.cookie, {
      closing_id: closingId,
      reason: 'closed_by_mistake',
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'not_current_day' });
    expect(await reopeningsOf(owner.tenantId)).toBe(0);
  });

  it.each([
    ['the role', { role: 'owner' }],
    ['the actor', { actor: 'user:0a11ce00-0000-4000-8000-000000000f01' }],
    ['the person', { reopened_by: '0a11ce00-0000-4000-8000-000000000f01' }],
    ['the business date', { business_date: TODAY }],
    ['a note', { note: 'aus Versehen (erfunden)' }],
  ])('is 400 for a body carrying %s, and nothing is written', async (_what, extra) => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const closingId = await closeDay(owner, TODAY);

    const res = await post(URL_REOPEN, owner.cookie, {
      closing_id: closingId,
      reason: 'closed_by_mistake',
      ...extra,
    });

    expect(res.statusCode).toBe(400);
    expect(await reopeningsOf(owner.tenantId)).toBe(0);
  });

  it.each([
    ['a reason outside the list', { reason: 'Freitext (erfunden)' }],
    ['no closing', { closing_id: undefined }],
    ['a closing that is no uuid', { closing_id: TODAY }],
  ])('is 400 for %s', async (_what, change) => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const closingId = await closeDay(owner, TODAY);

    const res = await post(URL_REOPEN, owner.cookie, {
      closing_id: closingId,
      reason: 'closed_by_mistake',
      ...change,
    });

    expect(res.statusCode).toBe(400);
    expect(await reopeningsOf(owner.tenantId)).toBe(0);
  });

  it('two-tenant: the closing of B is 404 for A, like an unknown one, and B stays closed', async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const ownerB = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const ofB = await closeDay(ownerB, TODAY);
    const pastOfB = await closeDay(ownerB, YESTERDAY);
    const eventsOfB = await dayEventsOf(ownerB.tenantId);

    for (const closingId of [ofB, pastOfB, randomUUID()]) {
      const res = await post(URL_REOPEN, ownerA.cookie, {
        closing_id: closingId,
        reason: 'closed_by_mistake',
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    }

    expect(await reopeningsOf(ownerA.tenantId)).toBe(0);
    expect(await reopeningsOf(ownerB.tenantId)).toBe(0);
    expect(await dayEventsOf(ownerA.tenantId)).toEqual([]);
    expect(await dayEventsOf(ownerB.tenantId)).toEqual(eventsOfB);
  });
});
