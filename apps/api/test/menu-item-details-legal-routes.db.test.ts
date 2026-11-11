import { randomUUID } from 'node:crypto';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedItem,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import { MenuMaintenanceSchema, OrderingMenuSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { seedMenuFixture, type MenuFixture } from './helpers/menu-fixture.js';

// Name, Nummer, Kategorie, Allergene und Steuersatz über die Routen (FA-12). Nur der Inhaber; Allergene und Steuersatz
// nur mit bestätigter Warnung, die den gespeicherten Stand nennt. Tenant, Rolle und Akteur kommen aus der Sitzung,
// Fremdes sieht aus wie „gibt es nicht“. Die Annahme liest die Karte weiter ohne Allergene (Q17). Erfundene Testdaten.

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

describe('menu item details and legal routes', () => {
  let migrator: DbClient;
  let app: App;
  let a: MenuFixture;
  let b: MenuFixture;
  let ownerA: SessionFixture;
  let ownerB: SessionFixture;
  let annahmeA: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedMenuFixture(migrator, 'Gericht ändern A');
    b = await seedMenuFixture(migrator, 'Gericht ändern B');
    ownerA = await seedSignedInSession(migrator, { role: 'owner', tenant: a.session.tenant });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', tenant: b.session.tenant });
    annahmeA = a.session;
    app = buildApp({ ownerMenuThrottle: GENEROUS });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function dish(
    fixture: MenuFixture,
    extra: { allergens?: string[]; taxRate?: 'standard' | 'reduced' } = {},
  ) {
    const item = await seedItem(migrator, fixture.tenantId, fixture.categoryId, {
      name: `Pizza Test ${randomUUID().slice(0, 8)} (erfunden)`,
      ...extra,
    });
    await seedVariant(migrator, fixture.tenantId, item, { name: 'Standard', priceCents: 900 });
    return item;
  }

  async function menuRaw(cookie: string) {
    const res = await app.inject({ method: 'GET', url: '/api/menu', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    return res;
  }

  async function menuItem(cookie: string, itemId: string) {
    const menu = OrderingMenuSchema.parse((await menuRaw(cookie)).json());
    for (const category of menu.categories) {
      const found = category.items.find((i) => i.id === itemId);
      if (found !== undefined) return { category: category.id, item: found };
    }
    return undefined;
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

  describe('POST /menu/items/:id/details', () => {
    it('lets the owner rename and renumber a dish; the annahme sees it at the next read', async () => {
      const item = await dish(a);
      const number = `8${randomUUID().slice(0, 4)}`;
      const res = await post(app, `/api/menu/items/${item}/details`, ownerA.cookie, {
        name: 'Pizza Umbenannt (erfunden)',
        item_number: number,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true, changed: true });
      const seen = await menuItem(annahmeA.cookie, item);
      expect(seen?.item.name).toBe('Pizza Umbenannt (erfunden)');
      expect(seen?.item.item_number).toBe(number);
      expect(await eventsOf(a.tenantId, item)).toEqual([
        { type: 'menu_item.details_changed', actor: ownerA.actor },
      ]);
    });

    it('answers 409 item_number_taken for a number the menu already has', async () => {
      const item = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/details`, ownerA.cookie, {
        item_number: '23',
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'item_number_taken' });
      expect(await eventsOf(a.tenantId, item)).toEqual([]);
    });

    it('answers 403 for the annahme role before looking at the body', async () => {
      const item = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/details`, annahmeA.cookie, {
        kaputt: true,
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'forbidden' });
    });

    it('answers 401 without a session', async () => {
      const item = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/details`, undefined, {
        name: 'Ohne Sitzung (erfunden)',
      });
      expect(res.statusCode).toBe(401);
    });

    it('answers 404 for a dish of another tenant and changes nothing there', async () => {
      const item = await dish(b);
      const res = await post(app, `/api/menu/items/${item}/details`, ownerA.cookie, {
        name: 'Gekapert (erfunden)',
      });
      expect(res.statusCode).toBe(404);
      expect((await menuItem(ownerB.cookie, item))?.item.name).not.toBe('Gekapert (erfunden)');
      expect(await eventsOf(b.tenantId, item)).toEqual([]);
    });

    it('answers 404 for a category of another tenant and leaves the dish where it is', async () => {
      const item = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/details`, ownerA.cookie, {
        category_id: b.categoryId,
      });
      expect(res.statusCode).toBe(404);
      expect((await menuItem(ownerA.cookie, item))?.category).toBe(a.categoryId);
    });

    it.each([
      ['nothing to change', {}],
      ['a role', { name: 'Pizza (erfunden)', role: 'owner' }],
      ['a tax rate, which has its own way', { tax_rate: 'standard' }],
    ])('answers 400 for %s', async (_label, body) => {
      const item = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/details`, ownerA.cookie, body);
      expect(res.statusCode).toBe(400);
    });
  });

  describe('POST /menu/items/:id/legal', () => {
    it('changes allergens after the confirmed warning; the annahme menu still carries no allergens', async () => {
      const item = await dish(a, { allergens: ['gluten'] });
      const res = await post(app, `/api/menu/items/${item}/legal`, ownerA.cookie, {
        allergens: ['gluten', 'mustard'],
        warning: { confirmed: true, allergens_before: ['gluten'] },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true, changed: true });
      const read = await maintenance(ownerA.cookie);
      expect(read.items.find((i) => i.id === item)?.allergens).toEqual(['gluten', 'mustard']);
      expect((await menuRaw(annahmeA.cookie)).body).not.toContain('allergen');
      expect((await menuRaw(annahmeA.cookie)).body).not.toContain('mustard');
      expect(await eventsOf(a.tenantId, item)).toEqual([
        { type: 'menu_item.allergens_changed', actor: ownerA.actor },
      ]);
    });

    it('changes the tax rate after the confirmed warning', async () => {
      const item = await dish(a, { taxRate: 'reduced' });
      const res = await post(app, `/api/menu/items/${item}/legal`, ownerA.cookie, {
        tax_rate: 'standard',
        warning: { confirmed: true, tax_rate_before: 'reduced' },
      });
      expect(res.statusCode).toBe(200);
      expect((await maintenance(ownerA.cookie)).items.find((i) => i.id === item)?.tax_rate).toBe(
        'standard',
      );
    });

    it('answers 400 without the confirmed warning and changes nothing', async () => {
      const item = await dish(a, { taxRate: 'reduced' });
      const res = await post(app, `/api/menu/items/${item}/legal`, ownerA.cookie, {
        tax_rate: 'standard',
      });
      expect(res.statusCode).toBe(400);
      expect((await maintenance(ownerA.cookie)).items.find((i) => i.id === item)?.tax_rate).toBe(
        'reduced',
      );
      expect(await eventsOf(a.tenantId, item)).toEqual([]);
    });

    it('answers 409 confirmation_stale when the warning showed another stand', async () => {
      const item = await dish(a, { allergens: ['milk'] });
      const res = await post(app, `/api/menu/items/${item}/legal`, ownerA.cookie, {
        allergens: [],
        warning: { confirmed: true, allergens_before: ['gluten'] },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'confirmation_stale' });
      expect(
        (await maintenance(ownerA.cookie)).items.find((i) => i.id === item)?.allergens,
      ).toEqual(['milk']);
    });

    it('answers 403 for the annahme role, also with a confirmed warning', async () => {
      const item = await dish(a, { allergens: [] });
      const res = await post(app, `/api/menu/items/${item}/legal`, annahmeA.cookie, {
        allergens: ['gluten'],
        warning: { confirmed: true, allergens_before: [] },
      });
      expect(res.statusCode).toBe(403);
      expect(await eventsOf(a.tenantId, item)).toEqual([]);
    });

    it('answers 404 for a dish of another tenant and changes nothing there', async () => {
      const item = await dish(b, { allergens: [] });
      const res = await post(app, `/api/menu/items/${item}/legal`, ownerA.cookie, {
        allergens: ['gluten'],
        warning: { confirmed: true, allergens_before: [] },
      });
      expect(res.statusCode).toBe(404);
      expect(
        (await maintenance(ownerB.cookie)).items.find((i) => i.id === item)?.allergens,
      ).toEqual([]);
      expect(await eventsOf(b.tenantId, item)).toEqual([]);
    });
  });

  describe('GET /menu/maintenance', () => {
    it('lists tax rate and allergens only of the own dishes on the menu', async () => {
      const own = await dish(a, { allergens: ['celery'], taxRate: 'reduced' });
      const foreign = await dish(b, { allergens: ['fish'] });
      const read = await maintenance(ownerA.cookie);
      expect(read.items.find((i) => i.id === own)).toEqual({
        id: own,
        tax_rate: 'reduced',
        allergens: ['celery'],
        removed_options: [],
        sizes: [],
      });
      expect(read.items.map((i) => i.id)).not.toContain(foreign);
    });
  });
});
