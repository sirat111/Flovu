import { randomUUID } from 'node:crypto';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  CreateMenuOptionResponseSchema,
  MenuMaintenanceSchema,
  OrderingMenuSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { seedMenuFixture, type MenuFixture } from './helpers/menu-fixture.js';

// Extras je Groesse ueber die Routen (FA-12): Nur der Inhaber kommt durch, und zwar vor jeder Pruefung des Bodys.
// Tenant, Akteur und Rolle stammen nur aus der Sitzung, ein Fremdfeld ist 400. Eine fremde oder unbekannte ID sieht
// aus wie „gibt es nicht“. Die Annahme sieht jede Aenderung sofort in ihrer Karte. Erfundene Testdaten.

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

describe('owner extra routes', () => {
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
    a = await seedMenuFixture(migrator, 'Extras A');
    b = await seedMenuFixture(migrator, 'Extras B');
    ownerA = await seedSignedInSession(migrator, { role: 'owner', tenant: a.session.tenant });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', tenant: b.session.tenant });
    annahmeA = a.session;
    app = buildApp({ log: collectingLog(logLines) });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  const createUrl = (fixture: MenuFixture) => `/api/menu/items/${fixture.margherita}/options`;
  const body = (fixture: MenuFixture, name: string, cents = 120) => ({
    name,
    surcharges: [{ variant_id: fixture.small, surcharge_cents: cents }],
    idempotency_key: `extra-${randomUUID()}`,
  });

  async function created(fixture: MenuFixture, cookie: string, name: string, cents = 120) {
    const res = await post(app, createUrl(fixture), cookie, body(fixture, name, cents));
    expect(res.statusCode).toBe(201);
    return CreateMenuOptionResponseSchema.parse(res.json()).optionId;
  }

  async function menuExtras(cookie: string, itemId: string) {
    const res = await app.inject({ method: 'GET', url: '/api/menu', headers: { cookie } });
    const menu = OrderingMenuSchema.parse(res.json());
    return menu.categories.flatMap((c) => c.items).find((i) => i.id === itemId)?.options ?? [];
  }

  async function removedExtras(cookie: string, itemId: string) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/menu/maintenance',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const read = MenuMaintenanceSchema.parse(res.json());
    return read.items.find((i) => i.id === itemId)?.removed_options ?? [];
  }

  async function eventActors(tenantId: string, optionId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ type: string; actor: string }>(
        `select type, actor from order_events where payload->>'option_id' = $1
          order by occurred_at, id`,
        [optionId],
      );
      return res.rows;
    });
  }

  describe('POST /menu/items/:id/options', () => {
    it('lets the owner add an extra: 201, and the menu of the annahme offers it at once', async () => {
      const name = uniqueName('Rucola');
      const id = await created(a, ownerA.cookie, name, 120);
      expect(await menuExtras(annahmeA.cookie, a.margherita)).toContainEqual({
        id,
        name,
        surcharges: [{ variant_id: a.small, surcharge_cents: 120 }],
      });
      expect(await eventActors(a.tenantId, id)).toEqual([
        { type: 'menu_option.created', actor: ownerA.actor },
      ]);
    });

    it('creates once when a lost answer makes the client send the same key again', async () => {
      const payload = body(a, uniqueName('Nochmal'));
      const first = await post(app, createUrl(a), ownerA.cookie, payload);
      const again = await post(app, createUrl(a), ownerA.cookie, payload);
      expect(first.statusCode).toBe(201);
      expect(again.statusCode).toBe(201);
      expect(again.json()).toEqual(first.json());
      const id = CreateMenuOptionResponseSchema.parse(first.json()).optionId;
      expect(await eventActors(a.tenantId, id)).toHaveLength(1);
    });

    it('answers 409 name_taken for the same name in another spelling', async () => {
      const name = uniqueName('Oliven');
      await created(a, ownerA.cookie, name);
      const taken = await post(app, createUrl(a), ownerA.cookie, body(a, name.toUpperCase()));
      expect(taken.statusCode).toBe(409);
      expect(taken.json()).toEqual({ ok: false, error: 'name_taken' });
    });

    it('answers 401 without a session and 403 for the annahme role before the body', async () => {
      expect(
        (await post(app, createUrl(a), undefined, body(a, uniqueName('Ohne')))).statusCode,
      ).toBe(401);
      const name = uniqueName('Aushilfe');
      expect((await post(app, createUrl(a), annahmeA.cookie, body(a, name))).statusCode).toBe(403);
      expect((await post(app, createUrl(a), annahmeA.cookie, { kaputt: true })).statusCode).toBe(
        403,
      );
      const names = (await menuExtras(ownerA.cookie, a.margherita)).map((o) => o.name);
      expect(names).not.toContain(name);
    });

    it('answers 404 for a dish of another tenant and writes nothing there', async () => {
      const name = uniqueName('Fremd');
      const res = await post(app, createUrl(b), ownerA.cookie, body(b, name));
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
      const names = (await menuExtras(ownerB.cookie, b.margherita)).map((o) => o.name);
      expect(names).not.toContain(name);
    });

    it('answers 404 for an id that is no id', async () => {
      const res = await post(app, '/api/menu/items/keine-id/options', ownerA.cookie, body(a, 'X'));
      expect(res.statusCode).toBe(404);
    });

    it.each([
      ['role', { role: 'owner' }],
      ['actor', { actor: 'user:0a11ce00-0000-4000-8000-000000000001' }],
      ['tenant_id', { tenant_id: '11111111-1111-4111-8111-111111111111' }],
      ['item_id', { item_id: '11111111-1111-4111-8111-111111111111' }],
    ])('answers 400 for the foreign field %s, without echoing the name', async (_label, field) => {
      const name = uniqueName('Fremdfeld');
      const res = await post(app, createUrl(a), ownerA.cookie, { ...body(a, name), ...field });
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain(name);
    });

    it.each([
      ['a fraction of a cent', [{ surcharge_cents: 1.5 }]],
      ['a negative surcharge', [{ surcharge_cents: -1 }]],
      ['no surcharge at all', []],
    ])('answers 400 for %s', async (_label, list) => {
      const surcharges = list.map((s) => ({ variant_id: a.small, ...s }));
      const res = await post(app, createUrl(a), ownerA.cookie, {
        ...body(a, uniqueName('Grenze')),
        surcharges,
      });
      expect(res.statusCode).toBe(400);
    });

    it('answers 400 without the idempotency key', async () => {
      const { idempotency_key: _key, ...withoutKey } = body(a, uniqueName('Schlüssel'));
      expect((await post(app, createUrl(a), ownerA.cookie, withoutKey)).statusCode).toBe(400);
    });
  });

  describe('POST /menu/options/:id/prices', () => {
    it('lets the owner change the surcharge of a size; the second time changes nothing', async () => {
      const id = await created(a, ownerA.cookie, uniqueName('Preis'), 100);
      const send = () =>
        post(app, `/api/menu/options/${id}/prices`, ownerA.cookie, {
          surcharges: [{ variant_id: a.small, surcharge_cents: 130 }],
        });
      const first = await send();
      expect(first.statusCode).toBe(200);
      expect(first.json()).toEqual({ ok: true, changed: true });
      expect((await send()).json()).toEqual({ ok: true, changed: false });
      expect((await menuExtras(annahmeA.cookie, a.margherita)).find((o) => o.id === id)).toEqual(
        expect.objectContaining({ surcharges: [{ variant_id: a.small, surcharge_cents: 130 }] }),
      );
    });

    it('answers 401, 403 and 404 for another tenant, and changes nothing', async () => {
      const id = await created(b, ownerB.cookie, uniqueName('Fremd'), 100);
      const url = `/api/menu/options/${id}/prices`;
      const payload = { surcharges: [{ variant_id: b.small, surcharge_cents: 7 }] };
      expect((await post(app, url, undefined, payload)).statusCode).toBe(401);
      expect((await post(app, url, annahmeA.cookie, payload)).statusCode).toBe(403);
      expect((await post(app, url, ownerA.cookie, payload)).statusCode).toBe(404);
      const extra = (await menuExtras(ownerB.cookie, b.margherita)).find((o) => o.id === id);
      expect(extra?.surcharges).toEqual([{ variant_id: b.small, surcharge_cents: 100 }]);
    });

    it('answers 404 for an id that is no id and 400 for a foreign field', async () => {
      const payload = { surcharges: [{ variant_id: a.small, surcharge_cents: 7 }] };
      expect(
        (await post(app, '/api/menu/options/keine-id/prices', ownerA.cookie, payload)).statusCode,
      ).toBe(404);
      const id = await created(a, ownerA.cookie, uniqueName('Streng'));
      const url = `/api/menu/options/${id}/prices`;
      for (const extra of [{ role: 'owner' }, { option_id: id }, { tenant_id: b.tenantId }]) {
        expect((await post(app, url, ownerA.cookie, { ...payload, ...extra })).statusCode).toBe(
          400,
        );
      }
    });
  });

  describe('POST /menu/options/:id/archive and /restore', () => {
    it('removes and restores: the annahme sees it go and come back, the owner sees it as removed', async () => {
      const name = uniqueName('Hin und zurück');
      const id = await created(a, ownerA.cookie, name);
      const removed = await post(app, `/api/menu/options/${id}/archive`, ownerA.cookie, {});
      expect(removed.statusCode).toBe(200);
      expect(removed.json()).toEqual({ ok: true, changed: true });
      expect((await menuExtras(annahmeA.cookie, a.margherita)).map((o) => o.id)).not.toContain(id);
      expect(await removedExtras(ownerA.cookie, a.margherita)).toContainEqual({ id, name });

      const back = await post(app, `/api/menu/options/${id}/restore`, ownerA.cookie, {});
      expect(back.statusCode).toBe(200);
      expect(back.json()).toEqual({ ok: true, changed: true });
      expect((await menuExtras(annahmeA.cookie, a.margherita)).map((o) => o.id)).toContain(id);
      expect(await eventActors(a.tenantId, id)).toEqual([
        { type: 'menu_option.created', actor: ownerA.actor },
        { type: 'menu_option.archived', actor: ownerA.actor },
        { type: 'menu_option.restored', actor: ownerA.actor },
      ]);
    });

    it('answers 409 name_taken when restoring a name that is in use again', async () => {
      const name = uniqueName('Doppelt');
      const id = await created(a, ownerA.cookie, name);
      await post(app, `/api/menu/options/${id}/archive`, ownerA.cookie, {});
      await created(a, ownerA.cookie, name);
      const res = await post(app, `/api/menu/options/${id}/restore`, ownerA.cookie, {});
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'name_taken' });
    });

    it.each(['archive', 'restore'])(
      '%s: answers 401, 403, 404 for another tenant and 400 for a foreign field',
      async (way) => {
        const id = await created(b, ownerB.cookie, uniqueName('Fremd'));
        if (way === 'restore')
          await post(app, `/api/menu/options/${id}/archive`, ownerB.cookie, {});
        const url = `/api/menu/options/${id}/${way}`;
        expect((await post(app, url, undefined, {})).statusCode).toBe(401);
        expect((await post(app, url, annahmeA.cookie, {})).statusCode).toBe(403);
        expect((await post(app, url, ownerA.cookie, {})).statusCode).toBe(404);
        expect((await post(app, url, ownerB.cookie, { role: 'owner' })).statusCode).toBe(400);
        expect(
          (await post(app, `/api/menu/options/keine-id/${way}`, ownerA.cookie, {})).statusCode,
        ).toBe(404);
        const listed = (await menuExtras(ownerB.cookie, b.margherita)).map((o) => o.id);
        expect(listed.includes(id)).toBe(way === 'archive');
      },
    );
  });

  it('logs no name of an extra, only ids', async () => {
    logLines.length = 0;
    const name = uniqueName('Logprobe');
    const id = await created(a, ownerA.cookie, name);
    await post(app, `/api/menu/options/${id}/prices`, ownerA.cookie, {
      surcharges: [{ variant_id: a.small, surcharge_cents: 1 }],
    });
    await post(app, `/api/menu/options/${id}/archive`, ownerA.cookie, {});
    const scanned = logLines
      .map((line) => line.replace(/"responseTime":[0-9.e+-]+/g, ''))
      .join('\n');
    expect(scanned).not.toContain('Logprobe');
  });

  it('brakes a device that keeps writing extras, with Retry-After', async () => {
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
      const send = () => post(braked, createUrl(a), ownerA.cookie, body(a, uniqueName('Drossel')));
      expect((await send()).statusCode).toBe(201);
      const limited = await send();
      expect(limited.statusCode).toBe(429);
      expect(limited.headers['retry-after']).toBeDefined();
    } finally {
      await braked.close();
    }
  });
});
