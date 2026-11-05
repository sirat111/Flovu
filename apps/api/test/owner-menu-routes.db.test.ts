import { randomUUID } from 'node:crypto';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedIngredient,
  type DbClient,
} from '@fluvo/db/testing';
import { CreateMenuItemIngredientResponseSchema, OrderingMenuSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { seedMenuFixture, type MenuFixture } from './helpers/menu-fixture.js';

// Zutatenpflege über die Routen (ADR 0049 Punkt 8, ADR 0050 Punkt 5): Nur der Inhaber kommt durch, und zwar vor
// jeder Prüfung des Bodys. Tenant, Akteur und Rolle stammen nur aus der Sitzung, ein Fremdfeld ist 400. Eine fremde
// oder unbekannte ID sieht aus wie „gibt es nicht“. Erfundene Testdaten.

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
  return `${label} ${randomUUID().slice(0, 8)} (erfunden)`;
}

describe('owner menu routes', () => {
  let migrator: DbClient;
  let app: App;
  let a: MenuFixture;
  let b: MenuFixture;
  let ownerA: SessionFixture;
  let ownerB: SessionFixture;
  let annahmeA: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedMenuFixture(migrator, 'Pflege A');
    b = await seedMenuFixture(migrator, 'Pflege B');
    ownerA = await seedSignedInSession(migrator, { role: 'owner', tenant: a.session.tenant });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', tenant: b.session.tenant });
    annahmeA = a.session;
    app = buildApp();
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function created(fixture: MenuFixture, cookie: string, name: string, credit = 100) {
    const res = await post(app, `/api/menu/items/${fixture.margherita}/ingredients`, cookie, {
      name,
      credit_cents: credit,
    });
    expect(res.statusCode).toBe(201);
    return CreateMenuItemIngredientResponseSchema.parse(res.json()).ingredientId;
  }

  async function menuIngredients(cookie: string, itemId: string) {
    const res = await app.inject({ method: 'GET', url: '/api/menu', headers: { cookie } });
    const menu = OrderingMenuSchema.parse(res.json());
    return menu.categories.flatMap((c) => c.items).find((i) => i.id === itemId)?.ingredients ?? [];
  }

  async function eventActors(tenantId: string, ingredientId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ type: string; actor: string }>(
        `select type, actor from order_events where payload->>'ingredient_id' = $1
          order by occurred_at, id`,
        [ingredientId],
      );
      return res.rows;
    });
  }

  describe('POST /menu/items/:id/ingredients', () => {
    it('lets the owner add an ingredient: 201 and the menu shows it at once', async () => {
      const name = uniqueName('Champignons');
      const id = await created(a, ownerA.cookie, name, 120);
      expect(await menuIngredients(annahmeA.cookie, a.margherita)).toContainEqual({
        id,
        name,
        credit_cents: 120,
      });
    });

    it('writes the event with the actor of the session', async () => {
      const id = await created(a, ownerA.cookie, uniqueName('Akteur'));
      expect(await eventActors(a.tenantId, id)).toEqual([
        { type: 'menu_ingredient.created', actor: ownerA.actor },
      ]);
    });

    it('answers 409 name_taken for the same name in another spelling', async () => {
      const name = uniqueName('Oliven');
      await created(a, ownerA.cookie, name);
      const res = await post(app, `/api/menu/items/${a.margherita}/ingredients`, ownerA.cookie, {
        name: name.toUpperCase(),
        credit_cents: 50,
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'name_taken' });
    });

    it('answers 401 without a session', async () => {
      const res = await post(app, `/api/menu/items/${a.margherita}/ingredients`, undefined, {
        name: uniqueName('Ohne'),
        credit_cents: 0,
      });
      expect(res.statusCode).toBe(401);
    });

    it('answers 403 for the annahme role and writes nothing', async () => {
      const name = uniqueName('Aushilfe');
      const res = await post(app, `/api/menu/items/${a.margherita}/ingredients`, annahmeA.cookie, {
        name,
        credit_cents: 0,
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'forbidden' });
      const names = (await menuIngredients(ownerA.cookie, a.margherita)).map((i) => i.name);
      expect(names).not.toContain(name);
    });

    it('checks the role before the body: the annahme role learns nothing about its form', async () => {
      const res = await post(app, `/api/menu/items/${a.margherita}/ingredients`, annahmeA.cookie, {
        kaputt: true,
      });
      expect(res.statusCode).toBe(403);
    });

    it('answers 404 for a dish of another tenant and writes nothing there', async () => {
      const name = uniqueName('Fremd');
      const res = await post(app, `/api/menu/items/${b.margherita}/ingredients`, ownerA.cookie, {
        name,
        credit_cents: 0,
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
      const names = (await menuIngredients(ownerB.cookie, b.margherita)).map((i) => i.name);
      expect(names).not.toContain(name);
    });

    it('answers 404 for an id that is no id, like an unknown one', async () => {
      const res = await post(app, '/api/menu/items/keine-id/ingredients', ownerA.cookie, {
        name: uniqueName('Pfad'),
        credit_cents: 0,
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    });

    it.each([
      ['role', { role: 'owner' }],
      ['actor', { actor: 'user:0a11ce00-0000-4000-8000-000000000001' }],
      ['tenant_id', { tenant_id: '11111111-1111-4111-8111-111111111111' }],
      ['item_id', { item_id: '11111111-1111-4111-8111-111111111111' }],
    ])('answers 400 for the foreign field %s, naming only the path', async (_label, field) => {
      const name = uniqueName('Fremdfeld');
      const res = await post(app, `/api/menu/items/${a.margherita}/ingredients`, ownerA.cookie, {
        name,
        credit_cents: 0,
        ...field,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'invalid_input' });
      expect(res.body).not.toContain(name);
    });

    it.each([
      ['a fraction of a cent', { credit_cents: 1.5 }],
      ['a negative credit', { credit_cents: -1 }],
      ['a credit no column could hold', { credit_cents: 3_000_000_000 }],
      ['an empty name', { name: '' }],
      ['a name of 101 characters', { name: 'x'.repeat(101) }],
    ])('answers 400 for %s', async (_label, change) => {
      const res = await post(app, `/api/menu/items/${a.margherita}/ingredients`, ownerA.cookie, {
        name: uniqueName('Grenze'),
        credit_cents: 0,
        ...change,
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('POST /menu/ingredients/:id', () => {
    it('lets the owner change name and credit', async () => {
      const id = await created(a, ownerA.cookie, uniqueName('Vorher'), 100);
      const name = uniqueName('Nachher');
      const res = await post(app, `/api/menu/ingredients/${id}`, ownerA.cookie, {
        name,
        credit_cents: 150,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true, changed: true });
      expect(await menuIngredients(ownerA.cookie, a.margherita)).toContainEqual({
        id,
        name,
        credit_cents: 150,
      });
    });

    it('is harmless when a lost answer makes the client send it again', async () => {
      const id = await created(a, ownerA.cookie, uniqueName('Nochmal'), 100);
      const again = () =>
        post(app, `/api/menu/ingredients/${id}`, ownerA.cookie, { credit_cents: 150 });
      expect((await again()).json()).toEqual({ ok: true, changed: true });
      expect((await again()).json()).toEqual({ ok: true, changed: false });
      expect(await eventActors(a.tenantId, id)).toHaveLength(2);
    });

    it('answers 409 name_taken for the name of another ingredient of the dish', async () => {
      const taken = uniqueName('Belegt');
      await created(a, ownerA.cookie, taken);
      const id = await created(a, ownerA.cookie, uniqueName('Frei'));
      const res = await post(app, `/api/menu/ingredients/${id}`, ownerA.cookie, {
        name: taken.toLowerCase(),
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'name_taken' });
    });

    it('answers 401 without a session and 403 for the annahme role', async () => {
      const id = await created(a, ownerA.cookie, uniqueName('Gate'), 100);
      const body = { credit_cents: 7 };
      const url = `/api/menu/ingredients/${id}`;
      expect((await post(app, url, undefined, body)).statusCode).toBe(401);
      expect((await post(app, url, annahmeA.cookie, body)).statusCode).toBe(403);
      const row = (await menuIngredients(ownerA.cookie, a.margherita)).find((i) => i.id === id);
      expect(row?.credit_cents).toBe(100);
    });

    it('answers 404 for an ingredient of another tenant and changes nothing there', async () => {
      const id = await created(b, ownerB.cookie, uniqueName('Fremd'), 100);
      const res = await post(app, `/api/menu/ingredients/${id}`, ownerA.cookie, {
        credit_cents: 7,
      });
      expect(res.statusCode).toBe(404);
      const row = (await menuIngredients(ownerB.cookie, b.margherita)).find((i) => i.id === id);
      expect(row?.credit_cents).toBe(100);
    });

    it('answers 404 for an id that is no id', async () => {
      const res = await post(app, '/api/menu/ingredients/keine-id', ownerA.cookie, {
        credit_cents: 7,
      });
      expect(res.statusCode).toBe(404);
    });

    it('answers 400 for a foreign field and for an empty change', async () => {
      const id = await created(a, ownerA.cookie, uniqueName('Streng'));
      const url = `/api/menu/ingredients/${id}`;
      for (const body of [
        { credit_cents: 7, role: 'owner' },
        { credit_cents: 7, tenant_id: b.tenantId },
        { credit_cents: 7, ingredient_id: id },
        {},
      ]) {
        expect((await post(app, url, ownerA.cookie, body)).statusCode).toBe(400);
      }
    });
  });

  describe('POST /menu/ingredients/:id/archive', () => {
    it('lets the owner remove an ingredient; the second time changes nothing', async () => {
      const id = await created(a, ownerA.cookie, uniqueName('Weg'));
      const url = `/api/menu/ingredients/${id}/archive`;
      const first = await post(app, url, ownerA.cookie, {});
      expect(first.statusCode).toBe(200);
      expect(first.json()).toEqual({ ok: true, changed: true });
      const ids = (await menuIngredients(ownerA.cookie, a.margherita)).map((i) => i.id);
      expect(ids).not.toContain(id);
      const second = await post(app, url, ownerA.cookie, {});
      expect(second.statusCode).toBe(200);
      expect(second.json()).toEqual({ ok: true, changed: false });
    });

    it('answers 401 without a session and 403 for the annahme role', async () => {
      const id = await created(a, ownerA.cookie, uniqueName('Bleibt'));
      const url = `/api/menu/ingredients/${id}/archive`;
      expect((await post(app, url, undefined, {})).statusCode).toBe(401);
      expect((await post(app, url, annahmeA.cookie, {})).statusCode).toBe(403);
      const ids = (await menuIngredients(ownerA.cookie, a.margherita)).map((i) => i.id);
      expect(ids).toContain(id);
    });

    it('answers 404 for an ingredient of another tenant and leaves it on its menu', async () => {
      const id = await seedIngredient(migrator, b.tenantId, b.margherita, {
        name: uniqueName('Fremd'),
      });
      const res = await post(app, `/api/menu/ingredients/${id}/archive`, ownerA.cookie, {});
      expect(res.statusCode).toBe(404);
      const ids = (await menuIngredients(ownerB.cookie, b.margherita)).map((i) => i.id);
      expect(ids).toContain(id);
    });

    it('answers 404 for an id that is no id and 400 for a foreign field', async () => {
      const bad = await post(app, '/api/menu/ingredients/keine-id/archive', ownerA.cookie, {});
      expect(bad.statusCode).toBe(404);
      const id = await created(a, ownerA.cookie, uniqueName('Feld'));
      const foreign = await post(app, `/api/menu/ingredients/${id}/archive`, ownerA.cookie, {
        role: 'owner',
      });
      expect(foreign.statusCode).toBe(400);
    });
  });

  describe('throttle', () => {
    it('brakes a device that keeps writing, with Retry-After and without touching another tenant', async () => {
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
        const url = `/api/menu/items/${a.margherita}/ingredients`;
        const send = (cookie: string, target: string) =>
          post(braked, target, cookie, { name: uniqueName('Drossel'), credit_cents: 0 });
        expect((await send(ownerA.cookie, url)).statusCode).toBe(201);
        expect((await send(ownerA.cookie, url)).statusCode).toBe(201);
        const limited = await send(ownerA.cookie, url);
        expect(limited.statusCode).toBe(429);
        expect(limited.headers['retry-after']).toBeDefined();
        const other = await send(ownerB.cookie, `/api/menu/items/${b.margherita}/ingredients`);
        expect(other.statusCode).toBe(201);
      } finally {
        await braked.close();
      }
    });

    it('does not count requests of the annahme role against the owner', async () => {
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
        const url = `/api/menu/items/${a.margherita}/ingredients`;
        const body = () => ({ name: uniqueName('Zaehlung'), credit_cents: 0 });
        expect((await post(braked, url, annahmeA.cookie, body())).statusCode).toBe(403);
        expect((await post(braked, url, annahmeA.cookie, body())).statusCode).toBe(403);
        expect((await post(braked, url, ownerA.cookie, body())).statusCode).toBe(201);
      } finally {
        await braked.close();
      }
    });
  });
});
