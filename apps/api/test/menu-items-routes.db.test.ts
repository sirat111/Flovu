import { randomUUID } from 'node:crypto';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedItem,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import {
  CreateMenuItemResponseSchema,
  MenuItemCommandResponseSchema,
  MenuMaintenanceSchema,
  OrderingMenuSchema,
  type OrderingMenuItem,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { seedMenuFixture, type MenuFixture } from './helpers/menu-fixture.js';

// Kartenpflege über die Routen (FA-12): Anlegen, Preis je Größe, „momentan aus“, von der Karte nehmen und
// wiederherstellen, dazu die Lesung der Pflege. Wer was darf, entscheidet die Rollenregel des Kerns: Die Annahme
// darf „momentan aus“ und von der Karte nehmen, alles andere nur der Inhaber. Tenant, Rolle und Akteur kommen nur aus
// der Sitzung. Fremdes sieht aus wie „gibt es nicht“. Was hier geändert wird, sieht die Annahme bei der nächsten
// Lesung der Karte (Regel 9). Erfundene Testdaten.

type App = ReturnType<typeof buildApp>;

const GENEROUS = {
  limit: 1000,
  tenantLimit: 1000,
  windowMs: 60_000,
  maxKeys: 100,
  globalLimit: 1000,
};

function post(app: App, url: string, cookie: string | undefined, payload: unknown) {
  return app.inject({
    method: 'POST',
    url,
    ...(cookie === undefined ? {} : { headers: { cookie } }),
    payload: payload as Record<string, unknown>,
  });
}

function uniqueName(label: string): string {
  return `${label} ${randomUUID().slice(0, 8)} (erfunden)`;
}

describe('menu item routes', () => {
  let migrator: DbClient;
  let app: App;
  let a: MenuFixture;
  let b: MenuFixture;
  let ownerA: SessionFixture;
  let ownerB: SessionFixture;
  let annahmeA: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedMenuFixture(migrator, 'Kartenpflege A');
    // Gleicher Gerichtname bei B: Eine Verwechslung wäre sichtbar.
    b = await seedMenuFixture(migrator, 'Kartenpflege B');
    ownerA = await seedSignedInSession(migrator, { role: 'owner', tenant: a.session.tenant });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', tenant: b.session.tenant });
    annahmeA = a.session;
    app = buildApp({ ownerMenuThrottle: GENEROUS });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function menuItem(cookie: string, itemId: string): Promise<OrderingMenuItem | undefined> {
    const res = await app.inject({ method: 'GET', url: '/api/menu', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const menu = OrderingMenuSchema.parse(res.json());
    return menu.categories.flatMap((c) => c.items).find((i) => i.id === itemId);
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

  async function eventsOf(tenantId: string, itemId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ type: string; actor: string }>(
        `select type, actor from order_events where payload->>'item_id' = $1
          order by occurred_at, id`,
        [itemId],
      );
      return res.rows;
    });
  }

  // Eigenes Gericht je Test, damit Tests einander nicht den Zustand ändern.
  async function dish(fixture: MenuFixture, price = 900) {
    const item = await seedItem(migrator, fixture.tenantId, fixture.categoryId, {
      name: uniqueName('Pizza Test'),
    });
    const small = await seedVariant(migrator, fixture.tenantId, item, {
      name: 'klein',
      priceCents: price,
      sortOrder: 0,
    });
    const large = await seedVariant(migrator, fixture.tenantId, item, {
      name: 'groß',
      priceCents: price + 300,
      sortOrder: 1,
    });
    return { item, small, large };
  }

  function createBody(name: string, extra: Record<string, unknown> = {}) {
    return {
      category_id: a.categoryId,
      name,
      tax_rate: 'reduced',
      prices: [
        { size_id: a.sizeSmall, price_cents: 850 },
        { size_id: a.sizeLarge, price_cents: 1150 },
      ],
      idempotency_key: randomUUID(),
      ...extra,
    };
  }

  describe('GET /menu/maintenance', () => {
    it('gives the owner all categories and the dishes taken off the menu', async () => {
      const { item } = await dish(a);
      expect(
        (await post(app, `/api/menu/items/${item}/archive`, ownerA.cookie, {})).statusCode,
      ).toBe(200);
      const read = await maintenance(ownerA.cookie);
      expect(read.categories.map((c) => c.id)).toContain(a.categoryId);
      const archived = read.archived.find((i) => i.id === item);
      expect(archived?.variants.map((v) => v.price_cents)).toEqual([900, 1200]);
    });

    it('never lists the categories or dishes of another tenant', async () => {
      const { item } = await dish(b);
      await post(app, `/api/menu/items/${item}/archive`, ownerB.cookie, {});
      const read = await maintenance(ownerA.cookie);
      expect(read.archived.map((i) => i.id)).not.toContain(item);
      expect(read.categories.map((c) => c.id)).not.toContain(b.categoryId);
    });

    it('answers 401 without a session and 403 for the annahme role', async () => {
      const none = await app.inject({ method: 'GET', url: '/api/menu/maintenance' });
      expect(none.statusCode).toBe(401);
      const annahme = await app.inject({
        method: 'GET',
        url: '/api/menu/maintenance',
        headers: { cookie: annahmeA.cookie },
      });
      expect(annahme.statusCode).toBe(403);
    });
  });

  describe('POST /menu/items', () => {
    it('lets the owner add a dish: 201, and the annahme finds it with its prices at the next read', async () => {
      const name = uniqueName('Pizza Neu');
      const res = await post(app, '/api/menu/items', ownerA.cookie, createBody(name));
      expect(res.statusCode).toBe(201);
      const created = CreateMenuItemResponseSchema.parse(res.json());
      const seen = await menuItem(annahmeA.cookie, created.itemId);
      expect(seen?.name).toBe(name);
      expect(seen?.available).toBe(true);
      expect(seen?.variants.map((v) => [v.name, v.price_cents])).toEqual([
        ['klein', 850],
        ['groß', 1150],
      ]);
    });

    it('takes one price without sizes', async () => {
      const name = uniqueName('Cola');
      const res = await post(
        app,
        '/api/menu/items',
        ownerA.cookie,
        createBody(name, { prices: [], default_price_cents: 250 }),
      );
      expect(res.statusCode).toBe(201);
      const created = CreateMenuItemResponseSchema.parse(res.json());
      expect((await menuItem(ownerA.cookie, created.itemId))?.variants).toHaveLength(1);
    });

    it('writes the event with the person of the session', async () => {
      const res = await post(
        app,
        '/api/menu/items',
        ownerA.cookie,
        createBody(uniqueName('Akteur')),
      );
      const created = CreateMenuItemResponseSchema.parse(res.json());
      expect(await eventsOf(a.tenantId, created.itemId)).toEqual([
        { type: 'menu_item.created', actor: ownerA.actor },
      ]);
    });

    it('rejects a dish without a price with 409 price_missing and stores nothing', async () => {
      const name = uniqueName('Ohne Preis');
      const res = await post(
        app,
        '/api/menu/items',
        ownerA.cookie,
        createBody(name, { prices: [] }),
      );
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'price_missing' });
      const stored = await runAsTenant(migrator, a.tenantId, async () => {
        const r = await migrator.query(`select 1 from menu_items where name = $1`, [name]);
        return r.rowCount;
      });
      expect(stored).toBe(0);
    });

    it('answers a repeat with the same key with the same dish, not a second one', async () => {
      const body = createBody(uniqueName('Wiederholung'));
      const first = await post(app, '/api/menu/items', ownerA.cookie, body);
      const again = await post(app, '/api/menu/items', ownerA.cookie, body);
      expect(first.statusCode).toBe(201);
      expect(again.statusCode).toBe(201);
      expect(again.json()).toEqual(first.json());
    });

    it('answers 409 item_number_taken for a number the menu already has', async () => {
      const res = await post(
        app,
        '/api/menu/items',
        ownerA.cookie,
        createBody(uniqueName('Nummer'), { item_number: '23' }),
      );
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'item_number_taken' });
    });

    it('answers 403 for the annahme role before looking at the body', async () => {
      const res = await post(app, '/api/menu/items', annahmeA.cookie, { kaputt: true });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'forbidden' });
    });

    it('answers 401 without a session', async () => {
      const res = await post(app, '/api/menu/items', undefined, createBody(uniqueName('Ohne')));
      expect(res.statusCode).toBe(401);
    });

    it('answers 404 for a category of another tenant and stores nothing there', async () => {
      const name = uniqueName('Fremde Kategorie');
      const res = await post(
        app,
        '/api/menu/items',
        ownerA.cookie,
        createBody(name, { category_id: b.categoryId }),
      );
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
      const stored = await runAsTenant(migrator, b.tenantId, async () => {
        const r = await migrator.query(`select 1 from menu_items where name = $1`, [name]);
        return r.rowCount;
      });
      expect(stored).toBe(0);
    });

    it.each([
      ['role', { role: 'owner' }],
      ['actor', { actor: 'user:0a11ce00-0000-4000-8000-000000000001' }],
      ['tenant_id', { tenant_id: '11111111-1111-4111-8111-111111111111' }],
    ])('answers 400 for the foreign field %s, naming only the path', async (_label, field) => {
      const name = uniqueName('Fremdfeld');
      const res = await post(app, '/api/menu/items', ownerA.cookie, createBody(name, field));
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'invalid_input' });
      expect(res.body).not.toContain(name);
    });
  });

  describe('POST /menu/items/:id/prices', () => {
    it('lets the owner change the price of one size; the annahme sees it at the next read', async () => {
      const { item, small, large } = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/prices`, ownerA.cookie, {
        variant_prices: [{ variant_id: large, price_cents: 1350 }],
      });
      expect(res.statusCode).toBe(200);
      expect(MenuItemCommandResponseSchema.parse(res.json())).toEqual({ ok: true, changed: true });
      const seen = await menuItem(annahmeA.cookie, item);
      expect(seen?.variants).toEqual([
        { id: small, name: 'klein', price_cents: 900 },
        { id: large, name: 'groß', price_cents: 1350 },
      ]);
      expect(await eventsOf(a.tenantId, item)).toEqual([
        { type: 'menu_item.price_changed', actor: ownerA.actor },
      ]);
    });

    it('answers changed:false when the price is already the target, e.g. after a lost answer', async () => {
      const { item, small } = await dish(a);
      const body = { variant_prices: [{ variant_id: small, price_cents: 990 }] };
      await post(app, `/api/menu/items/${item}/prices`, ownerA.cookie, body);
      const again = await post(app, `/api/menu/items/${item}/prices`, ownerA.cookie, body);
      expect(again.json()).toEqual({ ok: true, changed: false });
      expect(await eventsOf(a.tenantId, item)).toHaveLength(1);
    });

    it('answers 403 for the annahme role and changes nothing', async () => {
      const { item, small } = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/prices`, annahmeA.cookie, {
        variant_prices: [{ variant_id: small, price_cents: 1 }],
      });
      expect(res.statusCode).toBe(403);
      expect((await menuItem(ownerA.cookie, item))?.variants[0]?.price_cents).toBe(900);
    });

    it('answers 404 for a dish of another tenant and changes nothing there', async () => {
      const { item, small } = await dish(b);
      const res = await post(app, `/api/menu/items/${item}/prices`, ownerA.cookie, {
        variant_prices: [{ variant_id: small, price_cents: 1 }],
      });
      expect(res.statusCode).toBe(404);
      expect((await menuItem(ownerB.cookie, item))?.variants[0]?.price_cents).toBe(900);
      expect(await eventsOf(b.tenantId, item)).toEqual([]);
    });

    it('answers 404 for a size of another dish', async () => {
      const { item } = await dish(a);
      const other = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/prices`, ownerA.cookie, {
        variant_prices: [{ variant_id: other.small, price_cents: 1 }],
      });
      expect(res.statusCode).toBe(404);
      expect((await menuItem(ownerA.cookie, other.item))?.variants[0]?.price_cents).toBe(900);
    });

    it('answers 404 for an id that is no id', async () => {
      const res = await post(app, '/api/menu/items/keine-id/prices', ownerA.cookie, {
        variant_prices: [{ variant_id: a.small, price_cents: 1 }],
      });
      expect(res.statusCode).toBe(404);
    });

    it.each([
      ['no change', { variant_prices: [] }],
      ['a tax rate, which this way does not change', { tax_rate: 'standard' }],
      [
        'a fraction of a cent',
        { variant_prices: [{ variant_id: randomUUID(), price_cents: 1.5 }] },
      ],
    ])('answers 400 for %s', async (_label, body) => {
      const { item } = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/prices`, ownerA.cookie, body);
      expect(res.statusCode).toBe(400);
    });
  });

  describe('POST /menu/items/:id/availability', () => {
    it.each([
      ['the owner', () => ownerA],
      ['the annahme', () => annahmeA],
    ])(
      'lets %s switch a dish off and on; the annahme sees it at the next read',
      async (_l, who) => {
        const { item } = await dish(a);
        const off = await post(app, `/api/menu/items/${item}/availability`, who().cookie, {
          available: false,
        });
        expect(off.statusCode).toBe(200);
        expect(off.json()).toEqual({ ok: true, changed: true });
        expect((await menuItem(annahmeA.cookie, item))?.available).toBe(false);
        await post(app, `/api/menu/items/${item}/availability`, who().cookie, { available: true });
        expect((await menuItem(annahmeA.cookie, item))?.available).toBe(true);
        expect(await eventsOf(a.tenantId, item)).toEqual([
          { type: 'menu_item.availability_changed', actor: who().actor },
          { type: 'menu_item.availability_changed', actor: who().actor },
        ]);
      },
    );

    it('answers 404 for a dish of another tenant and changes nothing there', async () => {
      const { item } = await dish(b);
      const res = await post(app, `/api/menu/items/${item}/availability`, ownerA.cookie, {
        available: false,
      });
      expect(res.statusCode).toBe(404);
      expect((await menuItem(ownerB.cookie, item))?.available).toBe(true);
    });

    it('answers 400 without the target state and for a role in the body', async () => {
      const { item } = await dish(a);
      expect(
        (await post(app, `/api/menu/items/${item}/availability`, annahmeA.cookie, {})).statusCode,
      ).toBe(400);
      const withRole = await post(app, `/api/menu/items/${item}/availability`, annahmeA.cookie, {
        available: false,
        role: 'owner',
      });
      expect(withRole.statusCode).toBe(400);
    });

    it('answers 401 without a session', async () => {
      const { item } = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/availability`, undefined, {
        available: false,
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('POST /menu/items/:id/archive and /restore', () => {
    it('lets the annahme take a dish off the menu; the owner restores it with its old prices', async () => {
      const { item } = await dish(a);
      const off = await post(app, `/api/menu/items/${item}/archive`, annahmeA.cookie, {});
      expect(off.statusCode).toBe(200);
      expect(off.json()).toEqual({ ok: true, changed: true });
      expect(await menuItem(annahmeA.cookie, item)).toBeUndefined();
      expect((await maintenance(ownerA.cookie)).archived.map((i) => i.id)).toContain(item);

      const back = await post(app, `/api/menu/items/${item}/restore`, ownerA.cookie, {});
      expect(back.statusCode).toBe(200);
      expect(back.json()).toEqual({ ok: true, changed: true });
      expect((await menuItem(annahmeA.cookie, item))?.variants.map((v) => v.price_cents)).toEqual([
        900, 1200,
      ]);
      expect((await maintenance(ownerA.cookie)).archived.map((i) => i.id)).not.toContain(item);
      expect(await eventsOf(a.tenantId, item)).toEqual([
        { type: 'menu_item.archived', actor: annahmeA.actor },
        { type: 'menu_item.restored', actor: ownerA.actor },
      ]);
    });

    it('answers 403 when the annahme tries to restore, and the dish stays off the menu', async () => {
      const { item } = await dish(a);
      await post(app, `/api/menu/items/${item}/archive`, ownerA.cookie, {});
      const res = await post(app, `/api/menu/items/${item}/restore`, annahmeA.cookie, {});
      expect(res.statusCode).toBe(403);
      expect(await menuItem(ownerA.cookie, item)).toBeUndefined();
    });

    it('answers changed:false for a dish already off the menu', async () => {
      const { item } = await dish(a);
      await post(app, `/api/menu/items/${item}/archive`, ownerA.cookie, {});
      const again = await post(app, `/api/menu/items/${item}/archive`, ownerA.cookie, {});
      expect(again.json()).toEqual({ ok: true, changed: false });
    });

    it('answers 404 for a dish of another tenant on both ways and changes nothing there', async () => {
      const { item } = await dish(b);
      expect(
        (await post(app, `/api/menu/items/${item}/archive`, ownerA.cookie, {})).statusCode,
      ).toBe(404);
      expect((await menuItem(ownerB.cookie, item))?.id).toBe(item);
      await post(app, `/api/menu/items/${item}/archive`, ownerB.cookie, {});
      expect(
        (await post(app, `/api/menu/items/${item}/restore`, ownerA.cookie, {})).statusCode,
      ).toBe(404);
      expect(await menuItem(ownerB.cookie, item)).toBeUndefined();
    });

    it('answers 400 for a body that is not empty', async () => {
      const { item } = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/archive`, ownerA.cookie, {
        item_id: item,
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('throttle', () => {
    it('brakes a device that keeps switching, with Retry-After, without touching another tenant', async () => {
      const braked = buildApp({
        ownerMenuThrottle: {
          limit: 2,
          tenantLimit: 100,
          windowMs: 60_000,
          maxKeys: 100,
          globalLimit: 100,
        },
      });
      try {
        const { item } = await dish(a);
        const other = await dish(b);
        const send = (cookie: string, target: string) =>
          post(braked, `/api/menu/items/${target}/availability`, cookie, { available: false });
        expect((await send(annahmeA.cookie, item)).statusCode).toBe(200);
        expect((await send(annahmeA.cookie, item)).statusCode).toBe(200);
        const limited = await send(annahmeA.cookie, item);
        expect(limited.statusCode).toBe(429);
        expect(limited.headers['retry-after']).toBeDefined();
        expect((await send(ownerB.cookie, other.item)).statusCode).toBe(200);
      } finally {
        await braked.close();
      }
    });

    it('does not count rejected owner-only requests of the annahme role', async () => {
      const braked = buildApp({
        ownerMenuThrottle: {
          limit: 1,
          tenantLimit: 100,
          windowMs: 60_000,
          maxKeys: 100,
          globalLimit: 100,
        },
      });
      try {
        const { item } = await dish(a);
        expect(
          (await post(braked, `/api/menu/items/${item}/restore`, annahmeA.cookie, {})).statusCode,
        ).toBe(403);
        expect(
          (await post(braked, `/api/menu/items/${item}/restore`, annahmeA.cookie, {})).statusCode,
        ).toBe(403);
        expect(
          (
            await post(braked, `/api/menu/items/${item}/availability`, annahmeA.cookie, {
              available: false,
            })
          ).statusCode,
        ).toBe(200);
      } finally {
        await braked.close();
      }
    });
  });
});
