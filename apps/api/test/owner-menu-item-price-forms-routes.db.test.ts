import { randomUUID } from 'node:crypto';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedCategorySize,
  seedItem,
  seedOption,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import {
  MenuConflictResponseSchema,
  MenuItemCommandResponseSchema,
  MenuMaintenanceSchema,
  OrderingMenuSchema,
  SetMenuItemSizePriceResponseSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { seedMenuFixture, type MenuFixture } from './helpers/menu-fixture.js';

// Umhaengen mit Rueckfrage, Einheitspreis in eine Groesse umwandeln und ein abgenommenes Gericht bepreisen ueber die
// Routen (ADR 0054 Nachtrag): Nur der Inhaber kommt durch, vor jeder Pruefung des Bodys. Tenant, Akteur und Rolle
// stammen nur aus der Sitzung, ein Fremdfeld ist 400. Ablehnungen des Kerns sind 409 mit ihrem Code; eine fremde oder
// unbekannte ID sieht aus wie „gibt es nicht“ und bleibt unberuehrt. Erfundene Testdaten.

type App = ReturnType<typeof buildApp>;

function post(app: App, url: string, cookie: string | undefined, payload: Record<string, unknown>) {
  return app.inject({
    method: 'POST',
    url,
    ...(cookie === undefined ? {} : { headers: { cookie } }),
    payload,
  });
}

interface Extra {
  // Zweite Kategorie mit „KLEIN“ (Gegenstueck zu „klein“), aber ohne „groß“.
  readonly pasta: string;
  readonly pastaSmall: string;
  // Gericht mit Einheitspreis in der Pizza-Kategorie.
  readonly single: string;
  readonly singleVariant: string;
  // Von der Karte genommen, ohne Preis, mit einem aktiven Extra.
  readonly unpriced: string;
  readonly unpricedCheese: string;
}

describe('owner routes for moving, converting and pricing a dish', () => {
  let migrator: DbClient;
  let app: App;
  let a: MenuFixture;
  let b: MenuFixture;
  let ax: Extra;
  let bx: Extra;
  let ownerA: SessionFixture;
  let ownerB: SessionFixture;
  let annahmeA: SessionFixture;

  async function seedExtra(fixture: MenuFixture): Promise<Extra> {
    const t = fixture.tenantId;
    const menuId = await menuOf(fixture);
    const pasta = await seedCategory(migrator, t, menuId, {
      name: 'Pasta (erfunden)',
      sortOrder: 5,
    });
    const pastaSmall = await seedCategorySize(migrator, t, pasta, { name: 'KLEIN' });
    const single = await seedItem(migrator, t, fixture.categoryId, {
      name: 'Pizza Einheit (erfunden)',
      sortOrder: 7,
    });
    const singleVariant = await seedVariant(migrator, t, single, {
      name: 'Standard',
      priceCents: 900,
    });
    const unpriced = await seedItem(migrator, t, fixture.categoryId, {
      name: 'Pizza Ohne Preis (erfunden)',
      sortOrder: 8,
      archivedAt: '2026-11-01T10:00:00.000Z',
    });
    const unpricedCheese = await seedOption(migrator, t, unpriced, { name: 'Käse (erfunden)' });
    return { pasta, pastaSmall, single, singleVariant, unpriced, unpricedCheese };
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedMenuFixture(migrator, 'Preisform A');
    b = await seedMenuFixture(migrator, 'Preisform B');
    ax = await seedExtra(a);
    bx = await seedExtra(b);
    ownerA = await seedSignedInSession(migrator, { role: 'owner', tenant: a.session.tenant });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', tenant: b.session.tenant });
    annahmeA = a.session;
    app = buildApp();
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function offered(cookie: string, itemId: string) {
    const res = await app.inject({ method: 'GET', url: '/api/menu', headers: { cookie } });
    const menu = OrderingMenuSchema.parse(res.json());
    const category = menu.categories.find((c) => c.items.some((i) => i.id === itemId));
    return { category: category?.id, item: category?.items.find((i) => i.id === itemId) };
  }

  async function maintenance(cookie: string) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/menu/maintenance',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    return MenuMaintenanceSchema.parse(res.json());
  }

  describe('moving a dish with size prices', () => {
    it('asks back with 409 until the dropped prices are confirmed, then moves the rest along', async () => {
      const t = a.tenantId;
      const dish = await seedItem(migrator, t, a.categoryId, { name: 'Pizza Umzug (erfunden)' });
      const small = await seedVariant(migrator, t, dish, { name: 'klein', priceCents: 750 });
      const large = await seedVariant(migrator, t, dish, { name: 'groß', priceCents: 1050 });
      const url = `/api/menu/items/${dish}/details`;

      const asked = await post(app, url, ownerA.cookie, { category_id: ax.pasta });
      expect(asked.statusCode).toBe(409);
      // Die Rueckfrage nennt, was wegfiele; die Oberflaeche gleicht keine Namen selbst ab.
      expect(MenuConflictResponseSchema.parse(asked.json())).toEqual({
        error: 'confirmation_stale',
        dropped_variant_ids: [large],
      });

      const moved = await post(app, url, ownerA.cookie, {
        category_id: ax.pasta,
        dropped_variant_ids: [large],
      });
      expect(moved.statusCode).toBe(200);
      expect(MenuItemCommandResponseSchema.parse(moved.json())).toEqual({
        ok: true,
        changed: true,
      });
      const seen = await offered(annahmeA.cookie, dish);
      expect(seen.category).toBe(ax.pasta);
      expect(seen.item?.variants).toEqual([{ id: small, name: 'KLEIN', price_cents: 750 }]);
    });

    it('answers 409 last_price and sizes_differ', async () => {
      const t = a.tenantId;
      const dish = await seedItem(migrator, t, a.categoryId, { name: 'Pizza Groß (erfunden)' });
      const large = await seedVariant(migrator, t, dish, { name: 'groß', priceCents: 1050 });
      const url = `/api/menu/items/${dish}/details`;
      const last = await post(app, url, ownerA.cookie, {
        category_id: ax.pasta,
        dropped_variant_ids: [large],
      });
      expect(last.statusCode).toBe(409);
      expect(last.json()).toEqual({ ok: false, error: 'last_price' });

      const empty = await seedCategory(migrator, t, await menuOf(a), { name: 'Leer (erfunden)' });
      const differ = await post(app, url, ownerA.cookie, { category_id: empty });
      expect(differ.statusCode).toBe(409);
      expect(differ.json()).toEqual({ ok: false, error: 'sizes_differ' });
      expect((await offered(ownerA.cookie, dish)).category).toBe(a.categoryId);
    });

    it('answers 400 for dropped prices without a category, 403 for the counter, 404 across tenants', async () => {
      const url = `/api/menu/items/${a.margherita}/details`;
      expect(
        (await post(app, url, ownerA.cookie, { dropped_variant_ids: [a.small] })).statusCode,
      ).toBe(400);
      expect((await post(app, url, annahmeA.cookie, { category_id: ax.pasta })).statusCode).toBe(
        403,
      );
      expect(
        (await post(app, url, ownerA.cookie, { category_id: bx.pasta, dropped_variant_ids: [] }))
          .statusCode,
      ).toBe(404);
      expect(
        (
          await post(app, `/api/menu/items/${b.margherita}/details`, ownerA.cookie, {
            category_id: ax.pasta,
          })
        ).statusCode,
      ).toBe(404);
      expect((await offered(ownerB.cookie, b.margherita)).category).toBe(b.categoryId);
    });
  });

  describe('turning the single price into a size', () => {
    it('lets the owner make the single price the price of a size', async () => {
      const url = `/api/menu/items/${ax.single}/single-price/size`;
      const res = await post(app, url, ownerA.cookie, { size_id: a.sizeLarge });
      expect(res.statusCode).toBe(200);
      expect(MenuItemCommandResponseSchema.parse(res.json())).toEqual({ ok: true, changed: true });
      expect((await offered(annahmeA.cookie, ax.single)).item?.variants).toEqual([
        { id: ax.singleVariant, name: 'groß', price_cents: 900 },
      ]);
      const again = await post(
        app,
        `/api/menu/items/${a.margherita}/single-price/size`,
        ownerA.cookie,
        {
          size_id: a.sizeLarge,
        },
      );
      expect(again.statusCode).toBe(409);
      expect(again.json()).toEqual({ ok: false, error: 'no_single_price' });
    });

    it('answers 401, 403 before the body, 404 for another tenant and 400 for a foreign field', async () => {
      const foreign = `/api/menu/items/${bx.single}/single-price/size`;
      const body = { size_id: b.sizeLarge };
      expect((await post(app, foreign, undefined, body)).statusCode).toBe(401);
      expect((await post(app, foreign, annahmeA.cookie, { kaputt: true })).statusCode).toBe(403);
      expect((await post(app, foreign, ownerA.cookie, body)).statusCode).toBe(404);
      expect(
        (
          await post(app, `/api/menu/items/${ax.single}/single-price/size`, ownerA.cookie, {
            size_id: b.sizeLarge,
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await post(app, `/api/menu/items/${ax.single}/single-price/size`, ownerA.cookie, {
            size_id: a.sizeLarge,
            role: 'owner',
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (await post(app, '/api/menu/items/keine-id/single-price/size', ownerA.cookie, body))
          .statusCode,
      ).toBe(404);
      expect((await offered(ownerB.cookie, bx.single)).item?.variants).toEqual([
        { id: bx.singleVariant, name: 'Standard', price_cents: 900 },
      ]);
    });
  });

  describe('pricing a dish taken off the menu', () => {
    it('lists its active extras, takes a single price with their surcharges, then lets it back on', async () => {
      const archived = (await maintenance(ownerA.cookie)).archived.find(
        (i) => i.id === ax.unpriced,
      );
      expect(archived?.options).toEqual([{ id: ax.unpricedCheese, name: 'Käse (erfunden)' }]);

      const url = `/api/menu/items/${ax.unpriced}/single-price`;
      const missing = await post(app, url, ownerA.cookie, { price_cents: 990 });
      expect(missing.statusCode).toBe(409);
      expect(missing.json()).toEqual({ ok: false, error: 'price_missing' });
      const res = await post(app, url, ownerA.cookie, {
        price_cents: 990,
        surcharges: [{ option_id: ax.unpricedCheese, surcharge_cents: 100 }],
      });
      expect(res.statusCode).toBe(200);
      const priced = SetMenuItemSizePriceResponseSchema.parse(res.json());
      const again = await post(app, url, ownerA.cookie, { price_cents: 1090 });
      expect(again.statusCode).toBe(409);
      expect(again.json()).toEqual({ ok: false, error: 'has_price' });
      const restored = await post(app, `/api/menu/items/${ax.unpriced}/restore`, ownerA.cookie, {});
      expect(restored.json()).toEqual({ ok: true, changed: true });
      expect((await offered(annahmeA.cookie, ax.unpriced)).item?.variants).toEqual([
        { id: priced.variantId, name: 'Standard', price_cents: 990 },
      ]);
    });

    it('answers 401, 403 before the body, 404 for another tenant and 400 for a foreign field', async () => {
      const foreign = `/api/menu/items/${bx.unpriced}/single-price`;
      const body = {
        price_cents: 990,
        surcharges: [{ option_id: bx.unpricedCheese, surcharge_cents: 1 }],
      };
      expect((await post(app, foreign, undefined, body)).statusCode).toBe(401);
      expect((await post(app, foreign, annahmeA.cookie, { kaputt: true })).statusCode).toBe(403);
      expect((await post(app, foreign, ownerA.cookie, body)).statusCode).toBe(404);
      expect(
        (
          await post(app, `/api/menu/items/${ax.unpriced}/single-price`, ownerA.cookie, {
            price_cents: 990,
            actor: 'user:x',
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (await maintenance(ownerB.cookie)).archived.find((i) => i.id === bx.unpriced)?.variants,
      ).toEqual([]);
    });
  });

  async function menuOf(fixture: MenuFixture): Promise<string> {
    return runAsTenant(migrator, fixture.tenantId, async () => {
      const res = await migrator.query<{ menu_id: string }>(
        `select menu_id from menu_categories where id = $1`,
        [fixture.categoryId],
      );
      return res.rows[0]?.menu_id ?? randomUUID();
    });
  }
});
