import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  InvalidInputResponseSchema,
  RetentionSettingsSchema,
  SetRetentionSettingsResponseSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { clockAt } from './helpers/preview-fixture.js';

// Loeschfristen ueber die Route des Inhabers (ADR 0066, Entscheidung vom 2026-11-19 und „Loeschfrist im Inhaber-Bereich"): Lesen
// und Aendern der beiden Monatszahlen nur fuer den Inhaber, und zwar vor jeder Pruefung des Bodys. Tenant, Akteur und
// Rolle kommen nur aus der Sitzung; der strikte Body kennt nur die zwei Monatszahlen. Den Ausloeser der Frist gibt es
// hier nicht, er bleibt eine Einstellung im Code. Ausserhalb von 1 bis 24 antwortet die Route 400 `invalid_input` mit
// Feldpfad. Erfundene Testdaten.

const NOW = new Date('2026-11-20T10:00:00.000Z');
const URL = '/api/owner/retention';

type App = ReturnType<typeof buildApp>;

describe('owner retention routes', () => {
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

  function get(cookie: string | undefined) {
    return app.inject({
      method: 'GET',
      url: URL,
      ...(cookie === undefined ? {} : { headers: { cookie } }),
    });
  }

  function put(cookie: string | undefined, payload: Record<string, unknown>) {
    return app.inject({
      method: 'PUT',
      url: URL,
      ...(cookie === undefined ? {} : { headers: { cookie } }),
      payload,
    });
  }

  async function settings(cookie: string) {
    const res = await get(cookie);
    expect(res.statusCode).toBe(200);
    return RetentionSettingsSchema.parse(res.json());
  }

  async function retentionEvents(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ actor: string; payload: unknown }>(
        `select actor, payload from order_events
          where type = 'tenant.retention_changed' order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  describe(`GET ${URL}`, () => {
    it('reads both settings of the own restaurant, 24 months by default', async () => {
      expect(await settings(ownerA.cookie)).toEqual({
        customer_entry_months: 24,
        order_customer_data_months: 24,
      });
    });

    it('answers 403 for the annahme role and 401 without a session', async () => {
      expect((await get(annahmeA.cookie)).statusCode).toBe(403);
      expect((await get(undefined)).statusCode).toBe(401);
    });
  });

  describe(`PUT ${URL}`, () => {
    it('saves both settings for the owner, records the actor, and reads them back', async () => {
      const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
      const saved = await put(owner.cookie, {
        customer_entry_months: 12,
        order_customer_data_months: 18,
      });
      expect(saved.statusCode).toBe(200);
      expect(SetRetentionSettingsResponseSchema.parse(saved.json())).toEqual({
        ok: true,
        changed: true,
      });
      expect(await settings(owner.cookie)).toEqual({
        customer_entry_months: 12,
        order_customer_data_months: 18,
      });
      expect(await retentionEvents(owner.tenantId)).toEqual([
        {
          actor: owner.actor,
          payload: {
            customer_entry_months: { from: 24, to: 12 },
            order_customer_data_months: { from: 24, to: 18 },
          },
        },
      ]);

      const again = await put(owner.cookie, {
        customer_entry_months: 12,
        order_customer_data_months: 18,
      });
      expect(again.json()).toEqual({ ok: true, changed: false });
    });

    it('answers 403 for the annahme role before looking at the body and saves nothing', async () => {
      expect((await put(annahmeA.cookie, { kaputt: true })).statusCode).toBe(403);
      expect(
        (await put(annahmeA.cookie, { customer_entry_months: 1, order_customer_data_months: 1 }))
          .statusCode,
      ).toBe(403);
      expect(await settings(ownerA.cookie)).toEqual({
        customer_entry_months: 24,
        order_customer_data_months: 24,
      });
    });

    it('answers 401 without a session', async () => {
      expect(
        (await put(undefined, { customer_entry_months: 1, order_customer_data_months: 1 }))
          .statusCode,
      ).toBe(401);
    });

    it.each([
      ['zero months', { customer_entry_months: 0 }, 'customer_entry_months'],
      ['25 months', { order_customer_data_months: 25 }, 'order_customer_data_months'],
      ['a fraction', { customer_entry_months: 2.5 }, 'customer_entry_months'],
      ['a number as text', { order_customer_data_months: '12' }, 'order_customer_data_months'],
    ])('answers 400 invalid_input for %s and names the field', async (_label, bad, path) => {
      const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
      const res = await put(owner.cookie, {
        customer_entry_months: 12,
        order_customer_data_months: 12,
        ...bad,
      });
      expect(res.statusCode).toBe(400);
      const body = InvalidInputResponseSchema.parse(res.json());
      expect(body.error).toBe('invalid_input');
      expect(body.issues?.map((issue) => issue.path)).toContain(path);
      expect(await settings(owner.cookie)).toEqual({
        customer_entry_months: 24,
        order_customer_data_months: 24,
      });
      expect(await retentionEvents(owner.tenantId)).toEqual([]);
    });

    it.each([
      ['role', 'owner'],
      ['actor', 'user:0a11ce00-0000-4000-8000-000000000124'],
      ['tenant_id', '11111111-1111-4111-8111-111111111111'],
      ['trigger', 'created_at'],
    ])('answers 400 for %s in the body', async (key, value) => {
      const res = await put(ownerA.cookie, {
        customer_entry_months: 12,
        order_customer_data_months: 12,
        [key]: value,
      });
      expect(res.statusCode).toBe(400);
    });

    it('answers 400 for a body without both settings', async () => {
      expect((await put(ownerA.cookie, { customer_entry_months: 12 })).statusCode).toBe(400);
    });
  });

  describe('two tenants', () => {
    it('lets owner A change only the own restaurant, never the one of B', async () => {
      await put(ownerA.cookie, { customer_entry_months: 3, order_customer_data_months: 4 });
      expect(await settings(ownerB.cookie)).toEqual({
        customer_entry_months: 24,
        order_customer_data_months: 24,
      });
      expect(await retentionEvents(ownerB.tenantId)).toEqual([]);
      expect(await settings(ownerA.cookie)).toEqual({
        customer_entry_months: 3,
        order_customer_data_months: 4,
      });
    });
  });
});
