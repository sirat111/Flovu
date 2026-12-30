import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  DEFAULT_WEBSITE_ORDER_LIMITS,
  InvalidInputResponseSchema,
  SetWebsiteOrderLimitsResponseSchema,
  WebsiteOrderLimitsSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { clockAt } from './helpers/preview-fixture.js';

// Grenzen fuer unbezahlte Website-Bestellungen ueber die Route des Inhabers (ADR 0081 Punkt 6): lesen und aendern, nur
// fuer den Inhaber, und zwar vor jeder Pruefung des Bodys. Tenant, Akteur und Rolle kommen nur aus der Sitzung.
// Erfundene Testdaten.

const NOW = new Date('2026-12-29T10:00:00.000Z');
const URL = '/api/owner/website-limits';
const DEFAULTS = DEFAULT_WEBSITE_ORDER_LIMITS;

type App = ReturnType<typeof buildApp>;

describe('owner website limits routes', () => {
  let migrator: DbClient;
  let app: App;
  let ownerA: SessionFixture;
  let annahmeA: SessionFixture;
  let ownerB: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    ownerA = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    annahmeA = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: ownerA.tenant,
      now: NOW,
    });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    app = buildApp({ deps: clockAt(NOW) });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  const headers = (cookie: string | undefined) =>
    cookie === undefined ? {} : { headers: { cookie } };

  function get(cookie: string | undefined) {
    return app.inject({ method: 'GET', url: URL, ...headers(cookie) });
  }

  function put(cookie: string | undefined, payload: Record<string, unknown>) {
    return app.inject({ method: 'PUT', url: URL, ...headers(cookie), payload });
  }

  async function limits(cookie: string) {
    const res = await get(cookie);
    expect(res.statusCode).toBe(200);
    return WebsiteOrderLimitsSchema.parse(res.json());
  }

  async function changesOf(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ actor: string; payload: unknown }>(
        `select actor, payload from order_events
          where type = 'tenant.website_limits_changed' order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  it('reads the start values of the own restaurant', async () => {
    expect(await limits(ownerB.cookie)).toEqual(DEFAULTS);
  });

  it('answers 403 for the annahme role before looking at the body, and 401 without a session', async () => {
    expect((await get(annahmeA.cookie)).statusCode).toBe(403);
    expect((await put(annahmeA.cookie, { kaputt: true })).statusCode).toBe(403);
    expect((await get(undefined)).statusCode).toBe(401);
    expect((await put(undefined, { ...DEFAULTS })).statusCode).toBe(401);
  });

  it('saves all values for the owner, records the actor, and reads them back', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const change = { max_total_cents: 5_000, max_open_per_phone: 2, max_waiting: 4 };
    const saved = await put(owner.cookie, change);
    expect(saved.statusCode).toBe(200);
    expect(SetWebsiteOrderLimitsResponseSchema.parse(saved.json())).toEqual({
      ok: true,
      changed: true,
    });
    expect(await limits(owner.cookie)).toEqual(change);
    expect(await changesOf(owner.tenantId)).toEqual([
      {
        actor: owner.actor,
        payload: {
          max_total_cents: { from: 10_000, to: 5_000 },
          max_open_per_phone: { from: 3, to: 2 },
          max_waiting: { from: 10, to: 4 },
        },
      },
    ]);
    expect((await put(owner.cookie, change)).json()).toEqual({ ok: true, changed: false });
  });

  it.each([
    ['no amount', { max_total_cents: 0 }, 'max_total_cents'],
    ['more than 10000 euros', { max_total_cents: 1_000_001 }, 'max_total_cents'],
    ['101 orders per phone', { max_open_per_phone: 101 }, 'max_open_per_phone'],
    ['a number as text', { max_waiting: '10' }, 'max_waiting'],
  ])('answers 400 for %s, names the field and saves nothing', async (_label, bad, path) => {
    const res = await put(ownerB.cookie, { ...DEFAULTS, ...bad });
    expect(res.statusCode).toBe(400);
    const body = InvalidInputResponseSchema.parse(res.json());
    expect(body.issues?.map((issue) => issue.path)).toContain(path);
    expect(await limits(ownerB.cookie)).toEqual(DEFAULTS);
    expect(await changesOf(ownerB.tenantId)).toEqual([]);
  });

  it.each([
    ['role', 'owner'],
    ['actor', 'user:0a11ce00-0000-4000-8000-000000000721'],
    ['tenant_id', '11111111-1111-4111-8111-111111111111'],
  ])('answers 400 for %s in the body', async (key, value) => {
    expect((await put(ownerA.cookie, { ...DEFAULTS, [key]: value })).statusCode).toBe(400);
  });

  it('lets owner A change only the own restaurant, never the one of B', async () => {
    const change = { max_total_cents: 3_000, max_open_per_phone: 1, max_waiting: 2 };
    expect((await put(ownerA.cookie, change)).statusCode).toBe(200);
    expect(await limits(ownerA.cookie)).toEqual(change);
    expect(await limits(ownerB.cookie)).toEqual(DEFAULTS);
    expect(await changesOf(ownerB.tenantId)).toEqual([]);
  });
});
