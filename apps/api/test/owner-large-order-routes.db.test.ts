import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  InvalidInputResponseSchema,
  LargeOrderSettingsSchema,
  SetLargeOrderSettingsResponseSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { clockAt } from './helpers/preview-fixture.js';

// Grossbestellung am Telefon ueber die Route des Inhabers (FA-01 9b): Grenze in Artikeln und Vorlauf in Stunden lesen
// und aendern, nur fuer den Inhaber, und zwar vor jeder Pruefung des Bodys. Tenant, Akteur und Rolle kommen nur aus der
// Sitzung. Erfundene Testdaten.

const NOW = new Date('2026-11-20T10:00:00.000Z');
const URL = '/api/owner/large-order';
const DEFAULTS = { threshold_items: 30, lead_hours: 24 };

type App = ReturnType<typeof buildApp>;

describe('owner large order routes', () => {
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

  async function settings(cookie: string) {
    const res = await get(cookie);
    expect(res.statusCode).toBe(200);
    return LargeOrderSettingsSchema.parse(res.json());
  }

  async function changesOf(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ actor: string; payload: unknown }>(
        `select actor, payload from order_events
          where type = 'tenant.large_order_changed' order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  it('reads the start values of the own restaurant', async () => {
    expect(await settings(ownerB.cookie)).toEqual(DEFAULTS);
  });

  it('answers 403 for the annahme role before looking at the body, and 401 without a session', async () => {
    expect((await get(annahmeA.cookie)).statusCode).toBe(403);
    expect((await put(annahmeA.cookie, { kaputt: true })).statusCode).toBe(403);
    expect((await get(undefined)).statusCode).toBe(401);
    expect((await put(undefined, DEFAULTS)).statusCode).toBe(401);
  });

  it('saves both values for the owner, records the actor, and reads them back', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const change = { threshold_items: 40, lead_hours: 48 };
    const saved = await put(owner.cookie, change);
    expect(saved.statusCode).toBe(200);
    expect(SetLargeOrderSettingsResponseSchema.parse(saved.json())).toEqual({
      ok: true,
      changed: true,
    });
    expect(await settings(owner.cookie)).toEqual(change);
    expect(await changesOf(owner.tenantId)).toEqual([
      {
        actor: owner.actor,
        payload: { threshold_items: { from: 30, to: 40 }, lead_hours: { from: 24, to: 48 } },
      },
    ]);
    expect((await put(owner.cookie, change)).json()).toEqual({ ok: true, changed: false });
  });

  it.each([
    ['no item', { threshold_items: 0 }, 'threshold_items'],
    ['201 items', { threshold_items: 201 }, 'threshold_items'],
    ['more than a week', { lead_hours: 169 }, 'lead_hours'],
    ['a number as text', { lead_hours: '24' }, 'lead_hours'],
  ])('answers 400 for %s, names the field and saves nothing', async (_label, bad, path) => {
    const res = await put(ownerB.cookie, { ...DEFAULTS, ...bad });
    expect(res.statusCode).toBe(400);
    const body = InvalidInputResponseSchema.parse(res.json());
    expect(body.issues?.map((issue) => issue.path)).toContain(path);
    expect(await settings(ownerB.cookie)).toEqual(DEFAULTS);
    expect(await changesOf(ownerB.tenantId)).toEqual([]);
  });

  it.each([
    ['role', 'owner'],
    ['actor', 'user:0a11ce00-0000-4000-8000-000000000521'],
    ['tenant_id', '11111111-1111-4111-8111-111111111111'],
  ])('answers 400 for %s in the body', async (key, value) => {
    expect((await put(ownerA.cookie, { ...DEFAULTS, [key]: value })).statusCode).toBe(400);
  });

  it('lets owner A change only the own restaurant, never the one of B', async () => {
    await put(ownerA.cookie, { threshold_items: 3, lead_hours: 4 });
    expect(await settings(ownerA.cookie)).toEqual({ threshold_items: 3, lead_hours: 4 });
    expect(await settings(ownerB.cookie)).toEqual(DEFAULTS);
    expect(await changesOf(ownerB.tenantId)).toEqual([]);
  });
});
