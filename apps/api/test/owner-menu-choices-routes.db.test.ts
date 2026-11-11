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
  CopyMenuChoiceGroupsResponseSchema,
  CreateMenuChoiceGroupResponseSchema,
  CreateMenuChoiceResponseSchema,
  OrderingMenuSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { seedMenuFixture, type MenuFixture } from './helpers/menu-fixture.js';

// Pflicht-Auswahl pflegen ueber die Routen (ADR 0055): Nur der Inhaber kommt durch, vor jeder Pruefung des Bodys.
// Tenant, Akteur und Rolle stammen nur aus der Sitzung, ein Fremdfeld ist 400. Eine fremde oder unbekannte ID sieht
// aus wie „gibt es nicht“ (404), fuer jede Route. Die Annahme sieht jede Aenderung sofort in ihrer Karte. Erfundene
// Testdaten.

type App = ReturnType<typeof buildApp>;

// Die Grenzen (5 Gruppen, 20 Optionen) brauchen mehr Anfragen, als die Drossel der Pflege je Minute erlaubt.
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

describe('owner choice group routes', () => {
  let migrator: DbClient;
  let app: App;
  let a: MenuFixture;
  let b: MenuFixture;
  let ownerA: SessionFixture;
  let ownerB: SessionFixture;
  let annahmeA: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedMenuFixture(migrator, 'Wahl A');
    b = await seedMenuFixture(migrator, 'Wahl B');
    ownerA = await seedSignedInSession(migrator, { role: 'owner', tenant: a.session.tenant });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', tenant: b.session.tenant });
    annahmeA = a.session;
    app = buildApp({ ownerMenuThrottle: GENEROUS });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  // Je Test ein frisches Gericht: Die Grenze von 5 Gruppen gilt je Gericht.
  async function dish(fixture: MenuFixture): Promise<string> {
    const itemId = await seedItem(migrator, fixture.tenantId, fixture.categoryId, {
      name: `Pasta ${randomUUID().slice(0, 8)} (erfunden)`,
      sortOrder: 9,
    });
    await seedVariant(migrator, fixture.tenantId, itemId, { name: 'Standard', priceCents: 990 });
    return itemId;
  }

  const groupBody = (name = 'Nudelsorte') => ({
    name,
    choices: [
      { name: 'Spaghetti', surcharge_cents: 0 },
      { name: 'Rigatoni', surcharge_cents: 50 },
    ],
    idempotency_key: `choice-${randomUUID()}`,
  });

  async function createdGroup(itemId: string, cookie: string, name = 'Nudelsorte') {
    const res = await post(app, `/api/menu/items/${itemId}/choice-groups`, cookie, groupBody(name));
    expect(res.statusCode).toBe(201);
    return CreateMenuChoiceGroupResponseSchema.parse(res.json()).groupId;
  }

  async function groupsOf(cookie: string, itemId: string) {
    const res = await app.inject({ method: 'GET', url: '/api/menu', headers: { cookie } });
    const menu = OrderingMenuSchema.parse(res.json());
    return menu.categories.flatMap((c) => c.items).find((i) => i.id === itemId)?.choice_groups;
  }

  async function choiceIds(cookie: string, itemId: string): Promise<string[]> {
    return ((await groupsOf(cookie, itemId)) ?? []).flatMap((g) => g.choices.map((c) => c.id));
  }

  async function eventActors(tenantId: string, key: string, id: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ type: string; actor: string }>(
        `select type, actor from order_events where payload->>'${key}' = $1 order by occurred_at, id`,
        [id],
      );
      return res.rows;
    });
  }

  describe('POST /menu/items/:id/choice-groups', () => {
    it('lets the owner add a group: 201, and the annahme must choose at once', async () => {
      const item = await dish(a);
      const id = await createdGroup(item, ownerA.cookie);
      expect(await groupsOf(annahmeA.cookie, item)).toEqual([
        {
          id,
          name: 'Nudelsorte',
          choices: [
            { id: expect.any(String), name: 'Spaghetti', surcharge_cents: 0 },
            { id: expect.any(String), name: 'Rigatoni', surcharge_cents: 50 },
          ],
        },
      ]);
      expect(await eventActors(a.tenantId, 'group_id', id)).toEqual([
        { type: 'menu_choice_group.created', actor: ownerA.actor },
      ]);
    });

    it('creates once for the same key', async () => {
      const item = await dish(a);
      const payload = groupBody();
      const first = await post(
        app,
        `/api/menu/items/${item}/choice-groups`,
        ownerA.cookie,
        payload,
      );
      const again = await post(
        app,
        `/api/menu/items/${item}/choice-groups`,
        ownerA.cookie,
        payload,
      );
      expect(again.json()).toEqual(first.json());
      expect(await groupsOf(ownerA.cookie, item)).toHaveLength(1);
    });

    it('answers 409 name_taken and too_many_groups with the typed result', async () => {
      const item = await dish(a);
      await createdGroup(item, ownerA.cookie, 'Gruppe 1');
      const url = `/api/menu/items/${item}/choice-groups`;
      const taken = await post(app, url, ownerA.cookie, groupBody('GRUPPE 1'));
      expect(taken.statusCode).toBe(409);
      expect(taken.json()).toEqual({ ok: false, error: 'name_taken' });
      for (const n of [2, 3, 4, 5]) await createdGroup(item, ownerA.cookie, `Gruppe ${n}`);
      const full = await post(app, url, ownerA.cookie, groupBody('Gruppe 6'));
      expect(full.statusCode).toBe(409);
      expect(full.json()).toEqual({ ok: false, error: 'too_many_groups' });
    });

    it('answers 401 without a session and 403 for the annahme before the body', async () => {
      const item = await dish(a);
      const url = `/api/menu/items/${item}/choice-groups`;
      expect((await post(app, url, undefined, groupBody())).statusCode).toBe(401);
      expect((await post(app, url, annahmeA.cookie, groupBody())).statusCode).toBe(403);
      expect((await post(app, url, annahmeA.cookie, { kaputt: true })).statusCode).toBe(403);
      expect(await groupsOf(ownerA.cookie, item)).toEqual([]);
    });

    it.each([
      ['role', { role: 'owner' }],
      ['actor', { actor: 'user:0a11ce00-0000-4000-8000-000000000001' }],
      ['tenant_id', { tenant_id: '11111111-1111-4111-8111-111111111111' }],
      ['item_id', { item_id: '11111111-1111-4111-8111-111111111111' }],
    ])('answers 400 for the foreign field %s, without echoing the name', async (_label, field) => {
      const item = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/choice-groups`, ownerA.cookie, {
        ...groupBody('Geheimsorte'),
        ...field,
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('Geheimsorte');
    });

    it.each([
      ['no option', { choices: [] }],
      ['a negative surcharge', { choices: [{ name: 'Penne', surcharge_cents: -1 }] }],
      ['no idempotency key', { idempotency_key: undefined }],
    ])('answers 400 for %s', async (_label, change) => {
      const item = await dish(a);
      const res = await post(app, `/api/menu/items/${item}/choice-groups`, ownerA.cookie, {
        ...groupBody(),
        ...change,
      });
      expect(res.statusCode).toBe(400);
    });

    it('answers 404 for a dish of another restaurant and for an id that is no id', async () => {
      const itemB = await dish(b);
      const res = await post(
        app,
        `/api/menu/items/${itemB}/choice-groups`,
        ownerA.cookie,
        groupBody(),
      );
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
      expect(await groupsOf(ownerB.cookie, itemB)).toEqual([]);
      expect(
        (await post(app, '/api/menu/items/keine-id/choice-groups', ownerA.cookie, groupBody()))
          .statusCode,
      ).toBe(404);
    });
  });

  describe('POST /menu/choice-groups/:id/name and /archive', () => {
    it('renames and removes a group of the own restaurant', async () => {
      const item = await dish(a);
      const id = await createdGroup(item, ownerA.cookie);
      const renamed = await post(app, `/api/menu/choice-groups/${id}/name`, ownerA.cookie, {
        name: 'Nudeln',
      });
      expect(renamed.statusCode).toBe(200);
      expect(renamed.json()).toEqual({ ok: true, changed: true });
      expect((await groupsOf(annahmeA.cookie, item))?.[0]?.name).toBe('Nudeln');
      const removed = await post(app, `/api/menu/choice-groups/${id}/archive`, ownerA.cookie, {});
      expect(removed.json()).toEqual({ ok: true, changed: true });
      expect(await groupsOf(annahmeA.cookie, item)).toEqual([]);
    });

    it('answers 404 for a group of another restaurant and changes nothing there', async () => {
      const itemB = await dish(b);
      const groupB = await createdGroup(itemB, ownerB.cookie);
      const rename = await post(app, `/api/menu/choice-groups/${groupB}/name`, ownerA.cookie, {
        name: 'Fremd',
      });
      expect(rename.statusCode).toBe(404);
      const archive = await post(
        app,
        `/api/menu/choice-groups/${groupB}/archive`,
        ownerA.cookie,
        {},
      );
      expect(archive.statusCode).toBe(404);
      expect((await groupsOf(ownerB.cookie, itemB))?.[0]?.name).toBe('Nudelsorte');
    });

    it('answers 403 for the annahme and 400 for a foreign field', async () => {
      const item = await dish(a);
      const id = await createdGroup(item, ownerA.cookie);
      expect(
        (await post(app, `/api/menu/choice-groups/${id}/name`, annahmeA.cookie, { name: 'X' }))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await post(app, `/api/menu/choice-groups/${id}/archive`, ownerA.cookie, {
            role: 'owner',
          })
        ).statusCode,
      ).toBe(400);
    });
  });

  describe('POST /menu/choice-groups/:id/choices, /menu/choices/:id and /archive', () => {
    it('adds, changes and removes an option; the last one stays with 409 last_choice', async () => {
      const item = await dish(a);
      const group = await createdGroup(item, ownerA.cookie);
      const added = await post(app, `/api/menu/choice-groups/${group}/choices`, ownerA.cookie, {
        name: 'Tagliatelle',
        surcharge_cents: 70,
        idempotency_key: `c-${randomUUID()}`,
      });
      expect(added.statusCode).toBe(201);
      const choiceId = CreateMenuChoiceResponseSchema.parse(added.json()).choiceId;
      const changed = await post(app, `/api/menu/choices/${choiceId}`, ownerA.cookie, {
        surcharge_cents: 80,
      });
      expect(changed.json()).toEqual({ ok: true, changed: true });
      expect((await groupsOf(annahmeA.cookie, item))?.[0]?.choices.at(-1)).toEqual({
        id: choiceId,
        name: 'Tagliatelle',
        surcharge_cents: 80,
      });

      const [first, second] = await choiceIds(ownerA.cookie, item);
      for (const id of [first, second]) {
        const res = await post(app, `/api/menu/choices/${id}/archive`, ownerA.cookie, {});
        expect(res.json()).toEqual({ ok: true, changed: true });
      }
      const last = await post(app, `/api/menu/choices/${choiceId}/archive`, ownerA.cookie, {});
      expect(last.statusCode).toBe(409);
      expect(last.json()).toEqual({ ok: false, error: 'last_choice' });
      expect(await choiceIds(annahmeA.cookie, item)).toEqual([choiceId]);
      expect(await eventActors(a.tenantId, 'choice_id', choiceId)).toEqual([
        { type: 'menu_choice.created', actor: ownerA.actor },
        { type: 'menu_choice.updated', actor: ownerA.actor },
      ]);
    });

    it('answers 409 too_many_choices and 400 for a change without content', async () => {
      const item = await dish(a);
      const group = await createdGroup(item, ownerA.cookie);
      for (let n = 3; n <= 20; n += 1) {
        const res = await post(app, `/api/menu/choice-groups/${group}/choices`, ownerA.cookie, {
          name: `Sorte ${n}`,
          surcharge_cents: 0,
          idempotency_key: `c-${randomUUID()}`,
        });
        expect(res.statusCode).toBe(201);
      }
      const full = await post(app, `/api/menu/choice-groups/${group}/choices`, ownerA.cookie, {
        name: 'Sorte 21',
        surcharge_cents: 0,
        idempotency_key: `c-${randomUUID()}`,
      });
      expect(full.json()).toEqual({ ok: false, error: 'too_many_choices' });
      const [first] = await choiceIds(ownerA.cookie, item);
      expect((await post(app, `/api/menu/choices/${first}`, ownerA.cookie, {})).statusCode).toBe(
        400,
      );
    });

    it('answers 404 for a group or option of another restaurant and changes nothing there', async () => {
      const itemB = await dish(b);
      const groupB = await createdGroup(itemB, ownerB.cookie);
      const before = await groupsOf(ownerB.cookie, itemB);
      const [choiceB] = await choiceIds(ownerB.cookie, itemB);
      const add = await post(app, `/api/menu/choice-groups/${groupB}/choices`, ownerA.cookie, {
        name: 'Fremd',
        surcharge_cents: 0,
        idempotency_key: `c-${randomUUID()}`,
      });
      expect(add.statusCode).toBe(404);
      const change = await post(app, `/api/menu/choices/${choiceB}`, ownerA.cookie, {
        name: 'Fremd',
        surcharge_cents: 1,
      });
      expect(change.statusCode).toBe(404);
      const archive = await post(app, `/api/menu/choices/${choiceB}/archive`, ownerA.cookie, {});
      expect(archive.statusCode).toBe(404);
      expect(await groupsOf(ownerB.cookie, itemB)).toEqual(before);
    });

    it('answers 403 for the annahme on every option route', async () => {
      const item = await dish(a);
      const group = await createdGroup(item, ownerA.cookie);
      const [first] = await choiceIds(ownerA.cookie, item);
      const tries = [
        post(app, `/api/menu/choice-groups/${group}/choices`, annahmeA.cookie, {
          name: 'X',
          surcharge_cents: 0,
          idempotency_key: `c-${randomUUID()}`,
        }),
        post(app, `/api/menu/choices/${first}`, annahmeA.cookie, { surcharge_cents: 5 }),
        post(app, `/api/menu/choices/${first}/archive`, annahmeA.cookie, {}),
      ];
      for (const res of await Promise.all(tries)) expect(res.statusCode).toBe(403);
    });
  });

  describe('POST /menu/items/:id/choice-groups/copy', () => {
    it('copies the groups of another dish of the own restaurant', async () => {
      const source = await dish(a);
      await createdGroup(source, ownerA.cookie);
      const target = await dish(a);
      const res = await post(app, `/api/menu/items/${target}/choice-groups/copy`, ownerA.cookie, {
        from_item_id: source,
        idempotency_key: `copy-${randomUUID()}`,
      });
      expect(res.statusCode).toBe(200);
      const ids = CopyMenuChoiceGroupsResponseSchema.parse(res.json()).groupIds;
      expect((await groupsOf(annahmeA.cookie, target))?.map((g) => g.id)).toEqual(ids);
    });

    it('answers 409 name_taken and copies nothing when the name is there already', async () => {
      const source = await dish(a);
      await createdGroup(source, ownerA.cookie);
      const target = await dish(a);
      await createdGroup(target, ownerA.cookie);
      const res = await post(app, `/api/menu/items/${target}/choice-groups/copy`, ownerA.cookie, {
        from_item_id: source,
        idempotency_key: `copy-${randomUUID()}`,
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'name_taken' });
      expect(await groupsOf(ownerA.cookie, target)).toHaveLength(1);
    });

    it('cannot copy from or into a dish of another restaurant: 404, nothing written', async () => {
      const own = await dish(a);
      await createdGroup(own, ownerA.cookie, 'Sauce');
      const foreign = await dish(b);
      await createdGroup(foreign, ownerB.cookie);
      const from = await post(app, `/api/menu/items/${own}/choice-groups/copy`, ownerA.cookie, {
        from_item_id: foreign,
        idempotency_key: `copy-${randomUUID()}`,
      });
      expect(from.statusCode).toBe(404);
      expect(await groupsOf(ownerA.cookie, own)).toHaveLength(1);
      const into = await post(app, `/api/menu/items/${foreign}/choice-groups/copy`, ownerA.cookie, {
        from_item_id: own,
        idempotency_key: `copy-${randomUUID()}`,
      });
      expect(into.statusCode).toBe(404);
      expect(await groupsOf(ownerB.cookie, foreign)).toHaveLength(1);
    });

    it('answers 403 for the annahme and 400 for a foreign field', async () => {
      const source = await dish(a);
      const target = await dish(a);
      const url = `/api/menu/items/${target}/choice-groups/copy`;
      const key = `copy-${randomUUID()}`;
      expect(
        (await post(app, url, annahmeA.cookie, { from_item_id: source, idempotency_key: key }))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await post(app, url, ownerA.cookie, {
            from_item_id: source,
            idempotency_key: key,
            role: 'owner',
          })
        ).statusCode,
      ).toBe(400);
    });

    it('answers 400 without the idempotency key, and the same answer for the same key', async () => {
      const source = await dish(a);
      await createdGroup(source, ownerA.cookie);
      const target = await dish(a);
      const url = `/api/menu/items/${target}/choice-groups/copy`;
      expect((await post(app, url, ownerA.cookie, { from_item_id: source })).statusCode).toBe(400);
      const payload = { from_item_id: source, idempotency_key: `copy-${randomUUID()}` };
      const first = await post(app, url, ownerA.cookie, payload);
      const again = await post(app, url, ownerA.cookie, payload);
      expect(first.statusCode).toBe(200);
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual(first.json());
      expect(await groupsOf(ownerA.cookie, target)).toHaveLength(1);
    });
  });
});
