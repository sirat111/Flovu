import { randomUUID } from 'node:crypto';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  CreateCategorySizeResponseSchema,
  MenuConflictResponseSchema,
  MenuMaintenanceSchema,
  MenuSizeCommandResponseSchema,
  OrderingMenuSchema,
  SetMenuItemSizePriceBodySchema,
  SetMenuItemSizePriceResponseSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { seedMenuFixture, type MenuFixture } from './helpers/menu-fixture.js';

// Groessen der Kategorie und Preise je Groesse ueber die Routen (ADR 0054): Nur der Inhaber kommt durch, vor jeder
// Pruefung des Bodys. Tenant, Akteur und Rolle stammen nur aus der Sitzung, ein Fremdfeld ist 400. Eine fremde oder
// unbekannte ID sieht aus wie „gibt es nicht“ und bleibt unberuehrt. Die Annahme sieht jede Aenderung sofort.
// Erfundene Testdaten.

type App = ReturnType<typeof buildApp>;

function post(app: App, url: string, cookie: string | undefined, payload: Record<string, unknown>) {
  return app.inject({
    method: 'POST',
    url,
    ...(cookie === undefined ? {} : { headers: { cookie } }),
    payload,
  });
}

const unique = (label: string) => `${label} ${randomUUID().slice(0, 6)}`;

describe('owner size routes', () => {
  let migrator: DbClient;
  let app: App;
  let a: MenuFixture;
  let b: MenuFixture;
  let ownerA: SessionFixture;
  let ownerB: SessionFixture;
  let annahmeA: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedMenuFixture(migrator, 'Größen A');
    b = await seedMenuFixture(migrator, 'Größen B');
    ownerA = await seedSignedInSession(migrator, { role: 'owner', tenant: a.session.tenant });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', tenant: b.session.tenant });
    annahmeA = a.session;
    app = buildApp();
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function created(fixture: MenuFixture, cookie: string, name: string): Promise<string> {
    const res = await post(app, `/api/menu/categories/${fixture.categoryId}/sizes`, cookie, {
      name,
      idempotency_key: `size-${randomUUID()}`,
    });
    expect(res.statusCode).toBe(201);
    return CreateCategorySizeResponseSchema.parse(res.json()).sizeId;
  }

  async function sizesOf(cookie: string, categoryId: string) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/menu/maintenance',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const read = MenuMaintenanceSchema.parse(res.json());
    return read.categories.find((c) => c.id === categoryId)?.sizes ?? [];
  }

  async function margheritaOf(cookie: string, fixture: MenuFixture) {
    const res = await app.inject({ method: 'GET', url: '/api/menu', headers: { cookie } });
    const menu = OrderingMenuSchema.parse(res.json());
    return menu.categories.flatMap((c) => c.items).find((i) => i.id === fixture.margherita);
  }

  async function events(tenantId: string, field: string, id: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ type: string; actor: string }>(
        `select type, actor from order_events where payload->>$1 = $2 order by occurred_at, id`,
        [field, id],
      );
      return res.rows;
    });
  }

  describe('sizes of a category', () => {
    it('lets the owner create, rename, move and remove a size', async () => {
      const id = await created(a, ownerA.cookie, unique('Party'));
      const name = unique('Familie');
      expect(
        (await post(app, `/api/menu/sizes/${id}/name`, ownerA.cookie, { name })).json(),
      ).toEqual({ ok: true, changed: true });
      expect(
        (await post(app, `/api/menu/sizes/${id}/position`, ownerA.cookie, { position: 0 })).json(),
      ).toEqual({ ok: true, changed: true });
      expect((await sizesOf(ownerA.cookie, a.categoryId))[0]).toMatchObject({ id, name });
      expect((await post(app, `/api/menu/sizes/${id}/archive`, ownerA.cookie, {})).json()).toEqual({
        ok: true,
        changed: true,
      });
      expect((await sizesOf(ownerA.cookie, a.categoryId)).map((s) => s.id)).not.toContain(id);
      expect(await events(a.tenantId, 'size_id', id)).toEqual(
        [
          'menu_category_size.created',
          'menu_category_size.renamed',
          'menu_category_size.moved',
          'menu_category_size.archived',
        ].map((type) => ({ type, actor: ownerA.actor })),
      );
    });

    it('answers 409 name_taken and 409 would_leave_item_without_price with the dish', async () => {
      const taken = await post(app, `/api/menu/categories/${a.categoryId}/sizes`, ownerA.cookie, {
        name: ' KLEIN ',
        idempotency_key: `size-${randomUUID()}`,
      });
      expect(taken.statusCode).toBe(409);
      expect(taken.json()).toEqual({ ok: false, error: 'name_taken' });
      const blocked = await post(app, `/api/menu/sizes/${a.sizeSmall}/archive`, ownerA.cookie, {});
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json()).toEqual({
        ok: false,
        error: 'would_leave_item_without_price',
        item_ids: [a.margherita],
      });
    });

    it('answers 401, 403 before the body, 404 for another tenant and 400 for a foreign field', async () => {
      const foreign = await created(b, ownerB.cookie, unique('Fremd'));
      const createUrl = `/api/menu/categories/${b.categoryId}/sizes`;
      const body = { name: unique('X'), idempotency_key: `size-${randomUUID()}` };
      expect((await post(app, createUrl, undefined, body)).statusCode).toBe(401);
      expect((await post(app, createUrl, annahmeA.cookie, { kaputt: true })).statusCode).toBe(403);
      expect((await post(app, createUrl, ownerA.cookie, body)).statusCode).toBe(404);
      expect(
        (
          await post(app, `/api/menu/categories/${a.categoryId}/sizes`, ownerA.cookie, {
            ...body,
            role: 'owner',
          })
        ).statusCode,
      ).toBe(400);
      for (const [way, payload] of [
        ['name', { name: unique('Übernahme') }],
        ['position', { position: 0 }],
        ['archive', {}],
      ] as const) {
        const url = `/api/menu/sizes/${foreign}/${way}`;
        expect((await post(app, url, undefined, payload)).statusCode).toBe(401);
        expect((await post(app, url, annahmeA.cookie, payload)).statusCode).toBe(403);
        expect((await post(app, url, ownerA.cookie, payload)).statusCode).toBe(404);
        expect(
          (await post(app, `/api/menu/sizes/keine-id/${way}`, ownerA.cookie, payload)).statusCode,
        ).toBe(404);
      }
      expect((await sizesOf(ownerB.cookie, b.categoryId)).map((s) => s.id)).toContain(foreign);
      expect(await events(b.tenantId, 'size_id', foreign)).toEqual([
        { type: 'menu_category_size.created', actor: ownerB.actor },
      ]);
    });
  });

  describe('price of a dish in a size', () => {
    it('sets a price in a new size with the surcharge of the extra; the annahme offers it at once', async () => {
      const body = SetMenuItemSizePriceBodySchema.parse({
        size_id: a.sizeLarge,
        price_cents: 1150,
        surcharges: [{ option_id: a.cheese, surcharge_cents: 150 }],
      });
      const missing = await post(app, `/api/menu/items/${a.margherita}/size-price`, ownerA.cookie, {
        size_id: a.sizeLarge,
        price_cents: 1150,
      });
      expect(missing.statusCode).toBe(409);
      expect(missing.json()).toEqual({ ok: false, error: 'price_missing' });
      const res = await post(
        app,
        `/api/menu/items/${a.margherita}/size-price`,
        ownerA.cookie,
        body,
      );
      expect(res.statusCode).toBe(200);
      const seen = await margheritaOf(annahmeA.cookie, a);
      expect(seen?.variants.map((v) => [v.name, v.price_cents])).toEqual([
        ['klein', 750],
        ['groß', 1150],
      ]);

      const removed = await post(
        app,
        `/api/menu/items/${a.margherita}/size-price/remove`,
        ownerA.cookie,
        { size_id: a.sizeLarge },
      );
      expect(removed.json()).toEqual({ ok: true, changed: true });
      expect((await margheritaOf(annahmeA.cookie, a))?.variants.map((v) => v.name)).toEqual([
        'klein',
      ]);
      const last = await post(
        app,
        `/api/menu/items/${a.margherita}/size-price/remove`,
        ownerA.cookie,
        { size_id: a.sizeSmall },
      );
      expect(last.statusCode).toBe(409);
      expect(last.json()).toEqual({ ok: false, error: 'last_price' });
    });

    it('answers 401, 403, 404 for another tenant and 400 for a foreign field, and changes nothing', async () => {
      const setUrl = `/api/menu/items/${b.margherita}/size-price`;
      const body = { size_id: b.sizeSmall, price_cents: 1 };
      expect((await post(app, setUrl, undefined, body)).statusCode).toBe(401);
      expect((await post(app, setUrl, annahmeA.cookie, body)).statusCode).toBe(403);
      expect((await post(app, setUrl, ownerA.cookie, body)).statusCode).toBe(404);
      expect(
        (
          await post(app, `/api/menu/items/${a.margherita}/size-price`, ownerA.cookie, {
            size_id: a.sizeSmall,
            price_cents: 1,
            item_id: b.margherita,
          })
        ).statusCode,
      ).toBe(400);
      const removeUrl = `/api/menu/items/${b.margherita}/size-price/remove`;
      expect((await post(app, removeUrl, ownerA.cookie, { size_id: b.sizeSmall })).statusCode).toBe(
        404,
      );
      expect(
        (await post(app, '/api/menu/items/keine-id/size-price', ownerA.cookie, body)).statusCode,
      ).toBe(404);
      expect((await margheritaOf(ownerB.cookie, b))?.variants.map((v) => v.price_cents)).toEqual([
        750,
      ]);
    });
  });

  // Gemischte IDs: eigenes Gericht oder eigene Kategorie, aber Groesse oder Extra von B. Sieht aus wie „gibt es nicht“,
  // nichts wird geschrieben, B bleibt unberuehrt.
  it('answers 404 for an own dish with a size or an extra of another restaurant', async () => {
    const before = (await margheritaOf(ownerA.cookie, a))?.variants;
    const priceUrl = `/api/menu/items/${a.margherita}/size-price`;
    const ownSize = await created(a, ownerA.cookie, unique('Gemischt'));
    for (const payload of [
      {
        size_id: b.sizeLarge,
        price_cents: 1,
        surcharges: [{ option_id: a.cheese, surcharge_cents: 1 }],
      },
      {
        size_id: ownSize,
        price_cents: 1,
        surcharges: [
          { option_id: a.cheese, surcharge_cents: 1 },
          { option_id: b.cheese, surcharge_cents: 1 },
        ],
      },
    ]) {
      const res = await post(app, priceUrl, ownerA.cookie, payload);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    }
    const removed = await post(app, `${priceUrl}/remove`, ownerA.cookie, {
      size_id: b.sizeSmall,
    });
    expect(removed.statusCode).toBe(404);
    const dish = await post(app, '/api/menu/items', ownerA.cookie, {
      category_id: a.categoryId,
      name: unique('Grenzgänger'),
      tax_rate: 'reduced',
      prices: [{ size_id: b.sizeSmall, price_cents: 850 }],
      idempotency_key: randomUUID(),
    });
    expect(dish.statusCode).toBe(404);
    expect((await margheritaOf(ownerA.cookie, a))?.variants).toEqual(before);
    expect((await margheritaOf(ownerB.cookie, b))?.variants.map((v) => v.price_cents)).toEqual([
      750,
    ]);
    expect(await events(b.tenantId, 'item_id', b.margherita)).toEqual([]);
  });

  // Vertrag: Jede 409 lesen Client und Oberflaeche mit derselben Pruefung, samt der Gerichte ohne Preis.
  it('answers every conflict in the form the client reads', async () => {
    const fresh = await created(a, ownerA.cookie, unique('Konflikt'));
    const conflicts = [
      await post(app, `/api/menu/categories/${a.categoryId}/sizes`, ownerA.cookie, {
        name: 'klein',
        idempotency_key: `size-${randomUUID()}`,
      }),
      await post(app, `/api/menu/sizes/${a.sizeSmall}/archive`, ownerA.cookie, {}),
      await post(app, `/api/menu/items/${a.margherita}/size-price/remove`, ownerA.cookie, {
        size_id: a.sizeSmall,
      }),
      await post(app, `/api/menu/items/${a.margherita}/size-price`, ownerA.cookie, {
        size_id: fresh,
        price_cents: 1150,
      }),
    ];
    expect(conflicts.map((res) => res.statusCode)).toEqual([409, 409, 409, 409]);
    expect(conflicts.map((res) => MenuConflictResponseSchema.parse(res.json()))).toEqual([
      { error: 'name_taken' },
      { error: 'would_leave_item_without_price', item_ids: [a.margherita] },
      { error: 'last_price' },
      { error: 'price_missing' },
    ]);
  });

  // Vertrag: Jede Antwort der Routen besteht die Pruefung, mit der der Client sie liest (strict).
  it('answers every size route in the form the client reads', async () => {
    const created = await post(app, `/api/menu/categories/${a.categoryId}/sizes`, ownerA.cookie, {
      name: unique('Vertrag'),
      idempotency_key: `size-${randomUUID()}`,
    });
    const size = CreateCategorySizeResponseSchema.parse(created.json()).sizeId;
    for (const [way, payload] of [
      ['name', { name: unique('Vertrag neu') }],
      ['position', { position: 0 }],
    ] as const) {
      const res = await post(app, `/api/menu/sizes/${size}/${way}`, ownerA.cookie, payload);
      expect(MenuSizeCommandResponseSchema.safeParse(res.json()).success, way).toBe(true);
    }
    const priceUrl = `/api/menu/items/${a.margherita}/size-price`;
    const set = await post(app, priceUrl, ownerA.cookie, {
      size_id: size,
      price_cents: 990,
      surcharges: [{ option_id: a.cheese, surcharge_cents: 100 }],
    });
    expect(set.statusCode).toBe(200);
    expect(SetMenuItemSizePriceResponseSchema.safeParse(set.json()).success).toBe(true);
    const removed = await post(app, `${priceUrl}/remove`, ownerA.cookie, { size_id: size });
    expect(MenuSizeCommandResponseSchema.safeParse(removed.json()).success).toBe(true);
    const archived = await post(app, `/api/menu/sizes/${size}/archive`, ownerA.cookie, {});
    expect(MenuSizeCommandResponseSchema.safeParse(archived.json()).success).toBe(true);
  });
});
