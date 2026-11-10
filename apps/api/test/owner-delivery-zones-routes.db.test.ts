import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDeliveryZone,
  type DbClient,
} from '@fluvo/db/testing';
import {
  CreateDeliveryZoneResponseSchema,
  DeliveryPlacesResponseSchema,
  DeliveryZonesResponseSchema,
  OrderPreviewResponseSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { seedDeliveryFixture, type DeliveryFixture } from './helpers/delivery-fixture.js';
import {
  clockAt,
  PREVIEW_POSTAL,
  seedPreviewFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  TUESDAY_NOON_BERLIN,
} from './helpers/preview-fixture.js';

// Lieferzonen pflegen ueber die Routen (FA-17, Q47, ADR 0053): Eine Zone ist ein benannter Ortsteil mit genau einer
// PLZ, ihr Name ist im Restaurant eindeutig. Nur der Inhaber kommt durch, und zwar vor jeder Pruefung des Bodys.
// Tenant, Akteur und Rolle stammen nur aus der Sitzung; ein Fremdfeld ist 400. Eine fremde oder unbekannte ID sieht aus
// wie „gibt es nicht“ und aendert nichts. Die Annahme rechnet danach sofort mit den neuen Werten. Erfundene Testdaten.

type App = ReturnType<typeof buildApp>;

function post(app: App, url: string, cookie: string | undefined, payload: unknown) {
  return app.inject({
    method: 'POST',
    url,
    ...(cookie === undefined ? {} : { headers: { cookie } }),
    payload: payload as Record<string, unknown>,
  });
}

const NEW_ZONE = {
  name: 'Zone Route (erfunden)',
  postal_code: '98793',
  delivery_time_minutes: 45,
  delivery_fee_cents: 350,
  min_order_cents: 2000,
};
// Name der Zone, die `seedDeliveryFixture` fuer die PLZ 98791 anlegt.
const FIXTURE_ZONE_NAME = 'Zone 98791 (erfunden)';

describe('owner delivery zone routes', () => {
  let migrator: DbClient;
  let app: App;
  let a: DeliveryFixture;
  let b: DeliveryFixture;
  let ownerA: SessionFixture;
  let ownerB: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedDeliveryFixture(migrator, 'Zonen A', [{ postalCode: '98791' }]);
    b = await seedDeliveryFixture(migrator, 'Zonen B', [{ postalCode: '98791' }]);
    ownerA = await seedSignedInSession(migrator, { role: 'owner', tenant: a.session.tenant });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', tenant: b.session.tenant });
    app = buildApp();
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function zones(cookie: string) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/delivery-zones',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    return DeliveryZonesResponseSchema.parse(res.json());
  }

  async function zoneFee(tenantId: string, zoneId: string) {
    return (await zoneValues(tenantId, zoneId))?.delivery_fee_cents;
  }

  async function zoneValues(tenantId: string, zoneId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{
        name: string;
        postal_code: string | null;
        delivery_fee_cents: number | null;
      }>(`select name, postal_code, delivery_fee_cents from delivery_zones where id = $1`, [
        zoneId,
      ]);
      return res.rows[0];
    });
  }

  async function eventActors(tenantId: string, zoneId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ type: string; actor: string }>(
        `select type, actor from order_events where payload->>'zone_id' = $1 order by occurred_at, id`,
        [zoneId],
      );
      return res.rows;
    });
  }

  describe('GET /delivery-zones', () => {
    it('lists only the own zones with their postal code', async () => {
      const read = await zones(ownerA.cookie);
      expect(read.zones.map((z) => z.id)).toContain(a.zoneId);
      expect(read.zones.map((z) => z.id)).not.toContain(b.zoneId);
      expect(read.zones.find((z) => z.id === a.zoneId)).toMatchObject({
        name: FIXTURE_ZONE_NAME,
        postal_code: '98791',
      });
    });

    it('answers 403 for the annahme role', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/delivery-zones',
        headers: { cookie: a.session.cookie },
      });
      expect(res.statusCode).toBe(403);
    });

    it('answers 401 without a session', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/delivery-zones' });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('POST /delivery-zones', () => {
    it('creates a zone: 201, the event carries the actor of the session', async () => {
      const res = await post(app, '/api/delivery-zones', ownerA.cookie, NEW_ZONE);
      expect(res.statusCode).toBe(201);
      const { zoneId } = CreateDeliveryZoneResponseSchema.parse(res.json());
      expect((await zones(ownerA.cookie)).zones.map((z) => z.id)).toContain(zoneId);
      expect(await eventActors(a.tenantId, zoneId)).toEqual([
        { type: 'delivery_zone.created', actor: ownerA.actor },
      ]);
    });

    it('answers 400 without fee and writes nothing (Q47)', async () => {
      const before = (await zones(ownerA.cookie)).zones.length;
      const res = await post(app, '/api/delivery-zones', ownerA.cookie, {
        ...NEW_ZONE,
        delivery_fee_cents: null,
      });
      expect(res.statusCode).toBe(400);
      expect((await zones(ownerA.cookie)).zones).toHaveLength(before);
    });

    it('answers 400 for role or actor in the body', async () => {
      for (const extra of [{ role: 'owner' }, { actor: ownerA.actor }, { tenant_id: b.tenantId }]) {
        const res = await post(app, '/api/delivery-zones', ownerA.cookie, {
          ...NEW_ZONE,
          ...extra,
        });
        expect(res.statusCode).toBe(400);
      }
    });

    it('answers 400 without a postal code or with a list of places', async () => {
      const { postal_code: _postal, ...withoutPostal } = NEW_ZONE;
      for (const body of [withoutPostal, { ...NEW_ZONE, areas: [{ postal_code: '98793' }] }]) {
        const res = await post(app, '/api/delivery-zones', ownerA.cookie, body);
        expect(res.statusCode).toBe(400);
      }
    });

    it('answers 409 name_taken with the zone that has the name, not the name itself', async () => {
      const res = await post(app, '/api/delivery-zones', ownerA.cookie, {
        ...NEW_ZONE,
        name: ' zone 98791 (ERFUNDEN)',
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'name_taken', zone_id: a.zoneId });
    });

    it('creates a second zone on the same postal code under another name', async () => {
      const res = await post(app, '/api/delivery-zones', ownerA.cookie, {
        ...NEW_ZONE,
        name: 'Zone Route Zwei (erfunden)',
        postal_code: '98791',
      });
      expect(res.statusCode).toBe(201);
    });

    it('lets another restaurant use the same name and postal code', async () => {
      const zone = { ...NEW_ZONE, name: 'Gemeinsamer Name (erfunden)', postal_code: '98796' };
      expect((await post(app, '/api/delivery-zones', ownerB.cookie, zone)).statusCode).toBe(201);
      expect((await post(app, '/api/delivery-zones', ownerA.cookie, zone)).statusCode).toBe(201);
    });

    it('answers 403 for the annahme role before looking at the body', async () => {
      const res = await post(app, '/api/delivery-zones', a.session.cookie, { kaputt: true });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('changing a zone', () => {
    it('changes the fee of the own zone', async () => {
      const zoneId = await seedDeliveryZone(migrator, a.tenantId, {
        name: 'Zone Aendern (erfunden)',
      });
      const res = await post(app, `/api/delivery-zones/${zoneId}`, ownerA.cookie, {
        delivery_fee_cents: 400,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true, changed: true });
      expect(await zoneFee(a.tenantId, zoneId)).toBe(400);
    });

    it('moves the own zone to another postal code', async () => {
      const zoneId = await seedDeliveryZone(migrator, a.tenantId, {
        name: 'Zone Umzug (erfunden)',
        postalCode: '98794',
      });
      const res = await post(app, `/api/delivery-zones/${zoneId}`, ownerA.cookie, {
        postal_code: '98795',
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true, changed: true });
      expect((await zoneValues(a.tenantId, zoneId))?.postal_code).toBe('98795');
    });

    it('answers 409 name_taken when renaming to the name of another zone', async () => {
      const zoneId = await seedDeliveryZone(migrator, a.tenantId, {
        name: 'Zone Umbenennen (erfunden)',
      });
      const res = await post(app, `/api/delivery-zones/${zoneId}`, ownerA.cookie, {
        name: FIXTURE_ZONE_NAME,
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'name_taken', zone_id: a.zoneId });
      expect((await zoneValues(a.tenantId, zoneId))?.name).toBe('Zone Umbenennen (erfunden)');
    });

    it('answers 409 off_raster for a delivery time beside the raster', async () => {
      const zoneId = await seedDeliveryZone(migrator, a.tenantId, {
        name: 'Zone Raster (erfunden)',
      });
      const res = await post(app, `/api/delivery-zones/${zoneId}`, ownerA.cookie, {
        delivery_time_minutes: 37,
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'off_raster' });
    });

    it.each([
      ['change', '', { delivery_fee_cents: 0 }],
      ['move', '', { postal_code: '98799' }],
      ['rename', '', { name: 'Uebernommen (erfunden)' }],
      ['archive', '/archive', {}],
    ])('%s: a zone of another tenant is 404 and stays as it is', async (_label, suffix, body) => {
      const res = await post(app, `/api/delivery-zones/${b.zoneId}${suffix}`, ownerA.cookie, body);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
      expect(await zoneValues(b.tenantId, b.zoneId)).toEqual({
        name: FIXTURE_ZONE_NAME,
        postal_code: '98791',
        delivery_fee_cents: 250,
      });
      expect((await zones(ownerB.cookie)).zones.map((z) => z.id)).toContain(b.zoneId);
      expect(await eventActors(b.tenantId, b.zoneId)).toEqual([]);
    });

    it('answers 404 for an id that is not a uuid, like an unknown one', async () => {
      const res = await post(app, '/api/delivery-zones/kein-uuid', ownerA.cookie, {
        delivery_fee_cents: 0,
      });
      expect(res.statusCode).toBe(404);
    });

    it('no longer knows the routes for places of a zone', async () => {
      const add = await post(app, `/api/delivery-zones/${a.zoneId}/areas`, ownerA.cookie, {
        postal_code: '98792',
      });
      expect(add.statusCode).toBe(404);
      const remove = await post(
        app,
        `/api/delivery-zone-areas/${a.zoneId}/remove`,
        ownerA.cookie,
        {},
      );
      expect(remove.statusCode).toBe(404);
      expect(await eventActors(a.tenantId, a.zoneId)).toEqual([]);
    });

    it('offers a new zone to the annahme at once, under its name and with its postal code', async () => {
      const created = await post(app, '/api/delivery-zones', ownerA.cookie, {
        ...NEW_ZONE,
        name: 'Neuort (erfunden)',
        postal_code: '98792',
      });
      expect(created.statusCode).toBe(201);
      const { zoneId } = CreateDeliveryZoneResponseSchema.parse(created.json());
      const places = await app.inject({
        method: 'GET',
        url: '/api/delivery-places',
        headers: { cookie: a.session.cookie },
      });
      expect(DeliveryPlacesResponseSchema.parse(places.json()).places).toContainEqual({
        place_id: zoneId,
        zone_id: zoneId,
        postal_code: '98792',
        district: 'Neuort (erfunden)',
        display_name: 'Neuort (erfunden)',
      });
    });
  });

  describe('POST /pickup-time', () => {
    it('sets the pickup time of the own restaurant only', async () => {
      const res = await post(app, '/api/pickup-time', ownerA.cookie, { pickup_time_minutes: 30 });
      expect(res.statusCode).toBe(200);
      expect((await zones(ownerA.cookie)).pickup_time_minutes).toBe(30);
      expect((await zones(ownerB.cookie)).pickup_time_minutes).toBe(20);
    });

    it('answers 403 for the annahme role', async () => {
      const res = await post(app, '/api/pickup-time', a.session.cookie, {
        pickup_time_minutes: 30,
      });
      expect(res.statusCode).toBe(403);
    });
  });
});

describe('the annahme quotes with the new values at once', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('a changed fee and a moved zone show up in the next order preview', async () => {
    const f = await seedPreviewFixture(migrator, 'Zonen Vorschau');
    const owner = await seedSignedInSession(migrator, {
      role: 'owner',
      tenant: f.session.tenant,
      now: TUESDAY_BEFORE_OPEN_BERLIN,
    });
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const changed = await post(app, `/api/delivery-zones/${f.zoneCentre}`, owner.cookie, {
        delivery_fee_cents: 390,
      });
      expect(changed.statusCode).toBe(200);
      const quote = async (postal: string) => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/orders/preview',
          headers: { cookie: f.session.cookie },
          payload: {
            order_type: 'delivery',
            items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }],
            delivery_address: { postal_code: postal },
          },
        });
        return OrderPreviewResponseSchema.parse(res.json()).quote;
      };
      expect(await quote(PREVIEW_POSTAL.centre)).toMatchObject({
        delivery: { ok: true, terms: { zone_id: f.zoneCentre, delivery_fee_cents: 390 } },
      });
      const moved = await post(app, `/api/delivery-zones/${f.zoneCentre}`, owner.cookie, {
        postal_code: '99908',
      });
      expect(moved.statusCode).toBe(200);
      expect(await quote('99908')).toMatchObject({
        delivery: { ok: true, terms: { zone_id: f.zoneCentre, delivery_fee_cents: 390 } },
      });
      expect(await quote(PREVIEW_POSTAL.centre)).toMatchObject({
        delivery: { ok: false, error: 'outside_delivery_area' },
      });
    } finally {
      await app.close();
    }
  });

  it('a zone without minimum stays a maintenance note on the owner page', async () => {
    const f = await seedPreviewFixture(migrator, 'Zonen Hinweis');
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: f.session.tenant });
    const zoneId = await seedDeliveryZone(migrator, f.tenantId, {
      name: 'Ohne Mindestwert (erfunden)',
      postalCode: '99909',
      minOrderCents: null,
    });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/delivery-zones',
        headers: { cookie: owner.cookie },
      });
      const read = DeliveryZonesResponseSchema.parse(res.json());
      expect(read.incomplete).toContainEqual(
        expect.objectContaining({ zone_id: zoneId, problem: 'zone_incomplete' }),
      );
    } finally {
      await app.close();
    }
  });
});
