import { randomUUID } from 'node:crypto';
import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
  type DbClient,
} from '@fluvo/db/testing';
import {
  AddClosureResponseSchema,
  OpeningHoursResponseSchema,
  PreordersAffectedResponseSchema,
  type CreateOrderInput,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { clockAt } from './helpers/preview-fixture.js';

// Oeffnungszeiten pflegen ueber die Routen (FA-18, Q47): Nur der Inhaber kommt durch, und zwar vor jeder Pruefung
// des Bodys. Tenant, Akteur und Rolle stammen nur aus der Sitzung; ein Fremdfeld ist 400. Eine fremde oder
// unbekannte ID sieht aus wie „gibt es nicht“ und aendert nichts. Trifft eine Aenderung Vorbestellungen, antwortet
// die Route 409 mit der Liste; erst die Bestaetigung speichert, storniert wird nichts. Erfundene Testdaten.

// Montag 2026-10-19, 12:00 Europe/Berlin.
const NOW = new Date('2026-10-19T10:00:00.000Z');

type App = ReturnType<typeof buildApp>;

function post(app: App, url: string, cookie: string | undefined, payload: unknown) {
  return app.inject({
    method: 'POST',
    url,
    ...(cookie === undefined ? {} : { headers: { cookie } }),
    payload: payload as Record<string, unknown>,
  });
}

const HOLIDAY = { kind: 'feiertag', date_from: '2026-12-24', date_to: '2026-12-24' };

describe('owner opening hour routes', () => {
  let migrator: DbClient;
  let app: App;
  let ownerA: SessionFixture;
  let annahmeA: SessionFixture;
  let ownerB: SessionFixture;
  let preorderA: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    // Jede Sitzung ohne Tenant legt ein rund um die Uhr geoeffnetes Restaurant an.
    ownerA = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    annahmeA = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: ownerA.tenant,
      now: NOW,
    });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const tree = await seedMenuTree(migrator, ownerA.tenantId);
    const item = await seedOrderableItem(migrator, ownerA.tenantId, tree.categoryId, {
      priceCents: 990,
    });
    const raw: unknown = {
      order_type: 'pickup',
      channel: 'manual',
      actor: annahmeA.actor,
      idempotency_key: `pre-${randomUUID()}`,
      items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
      requested_time: { date: '2026-10-20', time: '18:30' },
    };
    // Die Eingabe prueft der Befehl selbst; der Test reicht sie roh durch.
    const input = raw as CreateOrderInput;
    const created = await withTenant(ownerA.tenantId, (tx) => createOrder(tx, input, clockAt(NOW)));
    if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);
    preorderA = created.order_id;
    app = buildApp({ deps: clockAt(NOW) });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function hours(cookie: string) {
    const res = await app.inject({ method: 'GET', url: '/api/opening-hours', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    return OpeningHoursResponseSchema.parse(res.json());
  }

  async function eventActors(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ type: string; actor: string }>(
        `select type, actor from order_events
          where type in ('opening_hours.changed', 'closure.added', 'closure.removed')
          order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  async function statusOf(orderId: string) {
    return runAsTenant(migrator, ownerA.tenantId, async () => {
      const res = await migrator.query<{ status: string }>(
        `select status from orders where id = $1`,
        [orderId],
      );
      return res.rows[0]?.status;
    });
  }

  describe('GET /opening-hours', () => {
    it('reads the week with seven days and the day boundary', async () => {
      const read = await hours(ownerA.cookie);
      expect(read.week.map((d) => d.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6]);
      expect(read.business_day_cutoff).toBe('04:00');
    });

    it('answers 403 for the annahme role and 401 without a session', async () => {
      const annahme = await app.inject({
        method: 'GET',
        url: '/api/opening-hours',
        headers: { cookie: annahmeA.cookie },
      });
      expect(annahme.statusCode).toBe(403);
      const none = await app.inject({ method: 'GET', url: '/api/opening-hours' });
      expect(none.statusCode).toBe(401);
    });
  });

  describe('POST /opening-hours/:weekday', () => {
    it('warns with the preorder, then saves after confirmation and cancels nothing', async () => {
      const warned = await post(app, '/api/opening-hours/2', ownerA.cookie, { windows: [] });
      expect(warned.statusCode).toBe(409);
      const body = PreordersAffectedResponseSchema.parse(warned.json());
      expect(body.orders.map((o) => o.id)).toEqual([preorderA]);
      expect(JSON.stringify(warned.json())).not.toContain('+49');

      const saved = await post(app, '/api/opening-hours/2', ownerA.cookie, {
        windows: [],
        confirmed_order_ids: [preorderA],
      });
      expect(saved.statusCode).toBe(200);
      expect(saved.json()).toEqual({ ok: true, changed: true });
      expect((await hours(ownerA.cookie)).week[2]?.windows).toEqual([]);
      expect(await statusOf(preorderA)).toBe('received');
      expect(await eventActors(ownerA.tenantId)).toContainEqual({
        type: 'opening_hours.changed',
        actor: ownerA.actor,
      });
      // Restaurant B bleibt unberuehrt.
      expect((await hours(ownerB.cookie)).week[2]?.windows).toHaveLength(2);
    });

    it('answers 409 invalid_windows for a window around the day boundary', async () => {
      const res = await post(app, '/api/opening-hours/5', ownerA.cookie, {
        windows: [{ open: '18:00', close: '05:00' }],
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({
        ok: false,
        error: 'invalid_windows',
        windows: [{ index: 0, problem: 'cutoff_inside' }],
      });
    });

    it('answers 404 for an unknown weekday and 400 for role or actor in the body', async () => {
      for (const day of ['7', 'mo', '-1']) {
        const res = await post(app, `/api/opening-hours/${day}`, ownerA.cookie, { windows: [] });
        expect(res.statusCode).toBe(404);
      }
      for (const extra of [
        { role: 'owner' },
        { actor: ownerA.actor },
        { tenant_id: ownerB.tenantId },
      ]) {
        const res = await post(app, '/api/opening-hours/1', ownerA.cookie, {
          windows: [],
          ...extra,
        });
        expect(res.statusCode).toBe(400);
      }
    });

    it('answers 403 for the annahme role before looking at the body', async () => {
      const res = await post(app, '/api/opening-hours/1', annahmeA.cookie, { kaputt: true });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('closures', () => {
    it('enters a holiday (201) and removes it again, both logged with the actor', async () => {
      const added = await post(app, '/api/closures', ownerA.cookie, HOLIDAY);
      expect(added.statusCode).toBe(201);
      const { closureId } = AddClosureResponseSchema.parse(added.json());
      expect((await hours(ownerA.cookie)).closures.map((c) => c.id)).toContain(closureId);

      const overlap = await post(app, '/api/closures', ownerA.cookie, HOLIDAY);
      expect(overlap.statusCode).toBe(409);
      expect(overlap.json()).toEqual({
        ok: false,
        error: 'closure_overlap',
        closure_id: closureId,
      });

      const removed = await post(app, `/api/closures/${closureId}/remove`, ownerA.cookie, {});
      expect(removed.statusCode).toBe(200);
      expect((await hours(ownerA.cookie)).closures.map((c) => c.id)).not.toContain(closureId);
      const logged = await eventActors(ownerA.tenantId);
      expect(logged).toContainEqual({ type: 'closure.added', actor: ownerA.actor });
      expect(logged).toContainEqual({ type: 'closure.removed', actor: ownerA.actor });
    });

    it('answers 404 for a closure of another restaurant and changes nothing there', async () => {
      const added = await post(app, '/api/closures', ownerB.cookie, {
        kind: 'urlaub',
        date_from: '2027-01-11',
        date_to: '2027-01-24',
      });
      expect(added.statusCode).toBe(201);
      const { closureId } = AddClosureResponseSchema.parse(added.json());
      const foreign = await post(app, `/api/closures/${closureId}/remove`, ownerA.cookie, {});
      expect(foreign.statusCode).toBe(404);
      expect(foreign.json()).toEqual({ error: 'not_found' });
      expect((await hours(ownerB.cookie)).closures.map((c) => c.id)).toContain(closureId);
      const invalid = await post(app, '/api/closures/kein-id/remove', ownerA.cookie, {});
      expect(invalid.statusCode).toBe(404);
    });

    it('answers 400 for times on a holiday and 409 in_past for a day gone by', async () => {
      const withTimes = await post(app, '/api/closures', ownerA.cookie, {
        ...HOLIDAY,
        special_open: '17:00',
        special_close: '20:00',
      });
      expect(withTimes.statusCode).toBe(400);
      const past = await post(app, '/api/closures', ownerA.cookie, {
        kind: 'ruhetag',
        date_from: '2026-10-12',
        date_to: '2026-10-12',
      });
      expect(past.statusCode).toBe(409);
      expect(past.json()).toEqual({ ok: false, error: 'in_past' });
    });

    it('answers 403 for the annahme role on the owner route', async () => {
      const res = await post(app, '/api/closures', annahmeA.cookie, HOLIDAY);
      expect(res.statusCode).toBe(403);
    });
  });
});
