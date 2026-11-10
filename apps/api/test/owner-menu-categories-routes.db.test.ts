import { randomUUID } from 'node:crypto';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  CreateMenuCategoryResponseSchema,
  MenuMaintenanceSchema,
  OwnerLogResponseSchema,
  OrderingMenuSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { seedMenuFixture, type MenuFixture } from './helpers/menu-fixture.js';

// Kategorien ueber die Routen (FA-12): Nur der Inhaber kommt durch, vor jeder Pruefung des Bodys. Tenant, Akteur und
// Rolle stammen nur aus der Sitzung, ein Fremdfeld ist 400. Eine fremde oder unbekannte ID sieht aus wie „gibt es
// nicht“ und bleibt unberuehrt. Neue Gerichte und die Annahme sehen jede Aenderung sofort. Erfundene Testdaten.

type App = ReturnType<typeof buildApp>;

function post(app: App, url: string, cookie: string | undefined, payload: unknown) {
  return app.inject({
    method: 'POST',
    url,
    ...(cookie === undefined ? {} : { headers: { cookie } }),
    payload: payload as Record<string, unknown>,
  });
}

function uniqueName(label: string): string {
  return `${label} ${randomUUID().slice(0, 8)}`;
}

function collectingLog(lines: string[]) {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

describe('owner category routes', () => {
  let migrator: DbClient;
  let app: App;
  let a: MenuFixture;
  let b: MenuFixture;
  let ownerA: SessionFixture;
  let ownerB: SessionFixture;
  let annahmeA: SessionFixture;
  const logLines: string[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedMenuFixture(migrator, 'Kategorien A');
    b = await seedMenuFixture(migrator, 'Kategorien B');
    ownerA = await seedSignedInSession(migrator, { role: 'owner', tenant: a.session.tenant });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', tenant: b.session.tenant });
    annahmeA = a.session;
    app = buildApp({ log: collectingLog(logLines) });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  const body = (name: string) => ({ name, idempotency_key: `cat-${randomUUID()}` });

  async function created(cookie: string, name: string): Promise<string> {
    const res = await post(app, '/api/menu/categories', cookie, body(name));
    expect(res.statusCode).toBe(201);
    return CreateMenuCategoryResponseSchema.parse(res.json()).categoryId;
  }

  async function maintenance(cookie: string) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/menu/maintenance',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    return MenuMaintenanceSchema.parse(res.json()).categories;
  }

  async function names(cookie: string): Promise<readonly string[]> {
    return (await maintenance(cookie)).map((c) => c.name);
  }

  async function events(tenantId: string, categoryId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ type: string; actor: string }>(
        `select type, actor from order_events where payload->>'category_id' = $1
          order by occurred_at, id`,
        [categoryId],
      );
      return res.rows;
    });
  }

  async function dishInto(cookie: string, categoryId: string) {
    return post(app, '/api/menu/items', cookie, {
      category_id: categoryId,
      name: uniqueName('Tiramisu (erfunden)'),
      tax_rate: 'reduced',
      default_price_cents: 450,
      idempotency_key: `item-${randomUUID()}`,
    });
  }

  describe('POST /menu/categories', () => {
    it('lets the owner create: 201, a new dish can go in, the annahme sees it with the dish', async () => {
      const name = uniqueName('Dessert');
      const id = await created(ownerA.cookie, name);
      expect(await maintenance(ownerA.cookie)).toContainEqual({
        id,
        name,
        item_count: 0,
        sizes: [],
      });
      expect((await dishInto(ownerA.cookie, id)).statusCode).toBe(201);
      const res = await app.inject({
        method: 'GET',
        url: '/api/menu',
        headers: { cookie: annahmeA.cookie },
      });
      const menu = OrderingMenuSchema.parse(res.json());
      expect(menu.categories.map((c) => c.name)).toContain(name);
      expect(await events(a.tenantId, id)).toEqual([
        { type: 'menu_category.created', actor: ownerA.actor },
      ]);
    });

    it('creates once when a lost answer makes the client send the same key again', async () => {
      const payload = body(uniqueName('Nochmal'));
      const first = await post(app, '/api/menu/categories', ownerA.cookie, payload);
      const again = await post(app, '/api/menu/categories', ownerA.cookie, payload);
      expect(first.statusCode).toBe(201);
      expect(again.json()).toEqual(first.json());
    });

    it('answers 409 name_taken for the same name in another spelling', async () => {
      const name = uniqueName('Salate');
      await created(ownerA.cookie, name);
      const taken = await post(
        app,
        '/api/menu/categories',
        ownerA.cookie,
        body(` ${name.toUpperCase()} `),
      );
      expect(taken.statusCode).toBe(409);
      expect(taken.json()).toEqual({ ok: false, error: 'name_taken' });
    });

    it('answers 401 without a session and 403 for the annahme role before the body', async () => {
      const name = uniqueName('Aushilfe');
      expect((await post(app, '/api/menu/categories', undefined, body(name))).statusCode).toBe(401);
      expect(
        (await post(app, '/api/menu/categories', annahmeA.cookie, body(name))).statusCode,
      ).toBe(403);
      expect(
        (await post(app, '/api/menu/categories', annahmeA.cookie, { kaputt: true })).statusCode,
      ).toBe(403);
      expect(await names(ownerA.cookie)).not.toContain(name);
    });

    it.each([
      ['role', { role: 'owner' }],
      ['actor', { actor: 'user:0a11ce00-0000-4000-8000-000000000001' }],
      ['tenant_id', { tenant_id: '11111111-1111-4111-8111-111111111111' }],
    ])('answers 400 for the foreign field %s, without echoing the name', async (_label, field) => {
      const name = uniqueName('Fremdfeld');
      const res = await post(app, '/api/menu/categories', ownerA.cookie, {
        ...body(name),
        ...field,
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('Fremdfeld');
    });

    it('answers 400 without the idempotency key or with an empty name', async () => {
      expect(
        (await post(app, '/api/menu/categories', ownerA.cookie, { name: uniqueName('Ohne') }))
          .statusCode,
      ).toBe(400);
      expect((await post(app, '/api/menu/categories', ownerA.cookie, body('   '))).statusCode).toBe(
        400,
      );
    });
  });

  describe('POST /menu/categories/:id/name', () => {
    it('renames; the same name again changes nothing', async () => {
      const id = await created(ownerA.cookie, uniqueName('Alt'));
      const name = uniqueName('Neu');
      const send = () => post(app, `/api/menu/categories/${id}/name`, ownerA.cookie, { name });
      expect((await send()).json()).toEqual({ ok: true, changed: true });
      expect((await send()).json()).toEqual({ ok: true, changed: false });
      expect(await names(ownerA.cookie)).toContain(name);
      expect(await events(a.tenantId, id)).toEqual([
        { type: 'menu_category.created', actor: ownerA.actor },
        { type: 'menu_category.renamed', actor: ownerA.actor },
      ]);
    });

    it('answers 409 name_taken for the name of another category', async () => {
      const id = await created(ownerA.cookie, uniqueName('Zweite'));
      const res = await post(app, `/api/menu/categories/${id}/name`, ownerA.cookie, {
        name: 'PIZZA (ERFUNDEN)',
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'name_taken' });
    });
  });

  describe('POST /menu/categories/:id/position', () => {
    it('moves a category to the top, and the annahme sees the new order', async () => {
      const id = await created(ownerA.cookie, uniqueName('Vorne'));
      expect((await dishInto(ownerA.cookie, id)).statusCode).toBe(201);
      const res = await post(app, `/api/menu/categories/${id}/position`, ownerA.cookie, {
        position: 0,
      });
      expect(res.json()).toEqual({ ok: true, changed: true });
      expect((await maintenance(ownerA.cookie))[0]?.id).toBe(id);
      const menu = await app.inject({
        method: 'GET',
        url: '/api/menu',
        headers: { cookie: annahmeA.cookie },
      });
      expect(OrderingMenuSchema.parse(menu.json()).categories[0]?.id).toBe(id);
    });

    it('answers 400 for a negative position', async () => {
      const res = await post(app, `/api/menu/categories/${a.categoryId}/position`, ownerA.cookie, {
        position: -1,
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('POST /menu/categories/:id/archive', () => {
    it('removes an empty category once', async () => {
      const name = uniqueName('Leer');
      const id = await created(ownerA.cookie, name);
      const url = `/api/menu/categories/${id}/archive`;
      expect((await post(app, url, ownerA.cookie, {})).json()).toEqual({
        ok: true,
        changed: true,
      });
      expect((await post(app, url, ownerA.cookie, {})).json()).toEqual({
        ok: true,
        changed: false,
      });
      expect(await names(ownerA.cookie)).not.toContain(name);
    });

    it('answers 409 category_not_empty while a dish is in it', async () => {
      const res = await post(
        app,
        `/api/menu/categories/${a.categoryId}/archive`,
        ownerA.cookie,
        {},
      );
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'category_not_empty' });
      expect((await maintenance(ownerA.cookie)).map((c) => c.id)).toContain(a.categoryId);
    });
  });

  describe('every way', () => {
    const ways = [
      ['name', () => ({ name: uniqueName('Übernahme') })],
      ['position', () => ({ position: 0 })],
      ['archive', () => ({})],
    ] as const;

    it.each(ways)(
      '%s: answers 401, 403, 404 for another tenant and 400 for a foreign field, and changes nothing',
      async (way, payload) => {
        const foreign = await created(ownerB.cookie, uniqueName('Fremd'));
        const before = await maintenance(ownerB.cookie);
        const url = `/api/menu/categories/${foreign}/${way}`;
        expect((await post(app, url, undefined, payload())).statusCode).toBe(401);
        expect((await post(app, url, annahmeA.cookie, payload())).statusCode).toBe(403);
        const res = await post(app, url, ownerA.cookie, payload());
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual({ error: 'not_found' });
        expect(
          (await post(app, url, ownerB.cookie, { ...payload(), role: 'owner' })).statusCode,
        ).toBe(400);
        expect(
          (await post(app, `/api/menu/categories/keine-id/${way}`, ownerA.cookie, payload()))
            .statusCode,
        ).toBe(404);
        expect(await maintenance(ownerB.cookie)).toEqual(before);
        expect(await events(b.tenantId, foreign)).toEqual([
          { type: 'menu_category.created', actor: ownerB.actor },
        ]);
      },
    );
  });

  it('names the category in the owner log even when the path writes its id in capitals', async () => {
    const id = await created(ownerA.cookie, uniqueName('Groß'));
    const upper = id.toUpperCase();
    const name = uniqueName('Großbuchstaben');
    const url = (way: string) => `/api/menu/categories/${upper}/${way}`;
    expect((await post(app, url('name'), ownerA.cookie, { name })).statusCode).toBe(200);
    expect((await post(app, url('position'), ownerA.cookie, { position: 0 })).statusCode).toBe(200);
    const res = await app.inject({
      method: 'GET',
      url: '/api/owner-log?area=menu',
      headers: { cookie: ownerA.cookie },
    });
    const changes = OwnerLogResponseSchema.parse(res.json()).entries.map((e) => e.change);
    expect(changes).toContainEqual({ type: 'menu_category.renamed', category: name });
    expect(changes).toContainEqual(
      expect.objectContaining({ type: 'menu_category.moved', category: name, to_position: 0 }),
    );
  });

  it('logs no category name, only ids', async () => {
    logLines.length = 0;
    const id = await created(ownerA.cookie, uniqueName('Logprobe'));
    await post(app, `/api/menu/categories/${id}/name`, ownerA.cookie, {
      name: uniqueName('Logprobe Neu'),
    });
    await post(app, `/api/menu/categories/${id}/archive`, ownerA.cookie, {});
    expect(logLines.join('\n')).not.toContain('Logprobe');
  });
});
