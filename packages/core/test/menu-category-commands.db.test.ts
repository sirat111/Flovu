import {
  changeMenuItemDetails,
  createMenuCategory,
  createMenuItem,
  moveMenuCategory,
  readMenuMaintenance,
  readOrderingMenu,
  readOwnerLog,
  removeMenuCategory,
  renameMenuCategory,
  restoreMenuItem,
  type CreateMenuCategoryResult,
  type MenuCategoryCommandResult,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Kategorien der Karte im Kern gegen echtes PostgreSQL als `fluvo_app` (FA-12): Nur der Inhaber legt an, benennt um,
// verschiebt und entfernt; der Name ist je Restaurant eindeutig, auch bei anderer Schreibweise. Entfernt wird nur eine
// leere Kategorie, auch ein von der Karte genommenes Gericht haelt sie. Jede echte Aenderung steht genau einmal im
// Protokoll, nur mit IDs und Plaetzen. Fremdes ist unsichtbar (`not_found`) und bleibt unberuehrt. Erfundene Daten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000301';
const ANNAHME = 'user:0a22ce00-0000-4000-8000-000000000301';
const ARCHIVED = '2026-10-01T00:00:00.000Z';

interface Who {
  readonly role: 'owner' | 'annahme';
  readonly actor: string;
}

const owner: Who = { role: 'owner', actor: OWNER };
const annahme: Who = { role: 'annahme', actor: ANNAHME };

interface Side {
  readonly tenantId: string;
  // Mit einem Gericht auf der Karte.
  readonly pizza: string;
  // Leer.
  readonly pasta: string;
  // Nur mit einem von der Karte genommenen Gericht.
  readonly drinks: string;
  readonly archivedItemId: string;
}

interface EventRow {
  readonly type: string;
  readonly order_id: string | null;
  readonly actor: string;
  readonly payload: Record<string, unknown>;
}

describe('category commands', () => {
  let migrator: DbClient;
  let a: Side;
  let b: Side;

  async function seedSide(label: string): Promise<Side> {
    const tenant = await seedTenant(migrator, { name: `Pizzeria Kategorien ${label} (erfunden)` });
    const t = tenant.id;
    const menuId = await seedMenu(migrator, t);
    const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza', sortOrder: 0 });
    const pasta = await seedCategory(migrator, t, menuId, { name: 'Pasta', sortOrder: 1 });
    const drinks = await seedCategory(migrator, t, menuId, { name: 'Getränke', sortOrder: 2 });
    const item = await seedItem(migrator, t, pizza, { name: 'Pizza Margherita (erfunden)' });
    await seedVariant(migrator, t, item, { name: 'Standard', priceCents: 850 });
    const archivedItemId = await seedItem(migrator, t, drinks, {
      name: 'Alte Limo (erfunden)',
      archivedAt: ARCHIVED,
    });
    await seedVariant(migrator, t, archivedItemId, { name: 'Standard', priceCents: 300 });
    return { tenantId: t, pizza, pasta, drinks, archivedItemId };
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedSide('A');
    b = await seedSide('B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function uniqueName(label: string): string {
    return `${label} ${randomUUID().slice(0, 8)}`;
  }

  function create(
    side: Side,
    name: string,
    who: Who = owner,
    idempotencyKey?: string,
  ): Promise<CreateMenuCategoryResult> {
    return withTenant(side.tenantId, (tx) =>
      createMenuCategory(
        tx,
        {
          name,
          ...who,
          ...(idempotencyKey === undefined ? {} : { idempotency_key: idempotencyKey }),
        },
        deps,
      ),
    );
  }

  async function createdId(side: Side, name: string): Promise<string> {
    const result = await create(side, name);
    if (!result.ok) throw new Error(`Testaufbau: ${result.error}`);
    return result.categoryId;
  }

  function rename(
    side: Side,
    categoryId: string,
    name: string,
    who: Who = owner,
  ): Promise<MenuCategoryCommandResult> {
    return withTenant(side.tenantId, (tx) =>
      renameMenuCategory(tx, { category_id: categoryId, name, ...who }, deps),
    );
  }

  function move(
    side: Side,
    categoryId: string,
    position: number,
    who: Who = owner,
  ): Promise<MenuCategoryCommandResult> {
    return withTenant(side.tenantId, (tx) =>
      moveMenuCategory(tx, { category_id: categoryId, position, ...who }, deps),
    );
  }

  function remove(
    side: Side,
    categoryId: string,
    who: Who = owner,
  ): Promise<MenuCategoryCommandResult> {
    return withTenant(side.tenantId, (tx) =>
      removeMenuCategory(tx, { category_id: categoryId, ...who }, deps),
    );
  }

  async function categoriesOf(side: Side) {
    const read = await withTenant(side.tenantId, (tx) => readMenuMaintenance(tx));
    return read.categories;
  }

  async function namesOf(side: Side): Promise<readonly string[]> {
    return (await categoriesOf(side)).map((c) => c.name);
  }

  async function eventsOf(side: Side, categoryId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, order_id, actor, payload from order_events
          where payload->>'category_id' = $1 order by occurred_at, id`,
        [categoryId],
      );
      return res.rows;
    });
  }

  async function rowOf(side: Side, categoryId: string) {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<{
        name: string;
        sort_order: number;
        archived_at: Date | null;
      }>('select name, sort_order, archived_at from menu_categories where id = $1', [categoryId]);
      return res.rows[0];
    });
  }

  async function dishInto(side: Side, categoryId: string) {
    return withTenant(side.tenantId, (tx) =>
      createMenuItem(
        tx,
        {
          ...owner,
          category_id: categoryId,
          name: uniqueName('Tiramisu (erfunden)'),
          tax_rate: 'reduced',
          variants: [],
          default_price_cents: 450,
        },
        deps,
      ),
    );
  }

  describe('readMenuMaintenance', () => {
    it('counts the dishes of each category, those taken off the menu included', async () => {
      const side = await seedSide('Zählen');
      expect(await categoriesOf(side)).toEqual([
        { id: side.pizza, name: 'Pizza', item_count: 1 },
        { id: side.pasta, name: 'Pasta', item_count: 0 },
        { id: side.drinks, name: 'Getränke', item_count: 1 },
      ]);
    });
  });

  describe('createMenuCategory', () => {
    it('appends the category at the end, and new dishes and the ordering menu see it at once', async () => {
      const side = await seedSide('Anlegen');
      const id = await createdId(side, 'Dessert');
      expect(await namesOf(side)).toEqual(['Pizza', 'Pasta', 'Getränke', 'Dessert']);
      const dish = await dishInto(side, id);
      expect(dish.ok).toBe(true);
      const menu = await withTenant(side.tenantId, (tx) => readOrderingMenu(tx));
      expect(menu.categories.map((c) => c.name)).toEqual(['Pizza', 'Dessert']);
    });

    it('logs one event without the name, with the person and without an order', async () => {
      const name = uniqueName('Geheimrubrik');
      const id = await createdId(a, name);
      const events = await eventsOf(a, id);
      expect(events).toEqual([
        {
          type: 'menu_category.created',
          order_id: null,
          actor: OWNER,
          payload: { category_id: id },
        },
      ]);
      expect(JSON.stringify(events)).not.toContain(name);
    });

    it('stores the name normalised and refuses the same name in another spelling', async () => {
      const name = uniqueName('Eis und Sorbet');
      const id = await createdId(a, `  ${name.replace(' und ', '   und ')} `);
      expect((await rowOf(a, id))?.name).toBe(name);
      expect(await create(a, name.toUpperCase())).toEqual({ ok: false, error: 'name_taken' });
      expect(await create(a, ' pizza ')).toEqual({ ok: false, error: 'name_taken' });
    });

    it('lets another restaurant use the same name', async () => {
      const name = uniqueName('Gleichnamig');
      await createdId(a, name);
      expect((await create(b, name)).ok).toBe(true);
    });

    it('creates once per key and refuses a key that belongs to another change', async () => {
      const key = `device-1:${randomUUID()}`;
      const name = uniqueName('Wiederholt');
      const first = await create(a, name, owner, key);
      const again = await create(a, name, owner, key);
      expect(first.ok).toBe(true);
      expect(again).toEqual(first);
      expect((await namesOf(a)).filter((n) => n === name)).toHaveLength(1);

      const optionKey = `device-1:${randomUUID()}`;
      await withTenant(a.tenantId, (tx) =>
        createMenuItem(
          tx,
          {
            ...owner,
            category_id: a.pasta,
            name: uniqueName('Schlüsselgericht (erfunden)'),
            tax_rate: 'reduced',
            variants: [],
            default_price_cents: 500,
            idempotency_key: optionKey,
          },
          deps,
        ),
      );
      expect(await create(a, uniqueName('Fremder Schlüssel'), owner, optionKey)).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
    });

    it('lets only the owner create, and rejects an empty name', async () => {
      const name = uniqueName('Annahme darf nicht');
      expect(await create(a, name, annahme)).toEqual({ ok: false, error: 'forbidden' });
      expect(await namesOf(a)).not.toContain(name);
      expect(await create(a, '   ')).toEqual({ ok: false, error: 'invalid_input' });
    });
  });

  describe('renameMenuCategory', () => {
    it('renames and logs the change once', async () => {
      const id = await createdId(a, uniqueName('Alt'));
      const name = uniqueName('Neu');
      expect(await rename(a, id, name)).toEqual({ ok: true, changed: true });
      expect((await rowOf(a, id))?.name).toBe(name);
      expect(await rename(a, id, ` ${name} `)).toEqual({ ok: true, changed: false });
      expect((await eventsOf(a, id)).map((e) => [e.type, e.payload])).toEqual([
        ['menu_category.created', { category_id: id }],
        ['menu_category.renamed', { category_id: id }],
      ]);
    });

    it('allows a change of case only, but not the name of another category', async () => {
      const name = uniqueName('klein geschrieben');
      const id = await createdId(a, name);
      expect(await rename(a, id, name.toUpperCase())).toEqual({ ok: true, changed: true });
      expect(await rename(a, id, 'PASTA')).toEqual({ ok: false, error: 'name_taken' });
      expect((await rowOf(a, id))?.name).toBe(name.toUpperCase());
    });

    it('lets only the owner rename', async () => {
      expect(await rename(a, a.pasta, uniqueName('Annahme'), annahme)).toEqual({
        ok: false,
        error: 'forbidden',
      });
    });
  });

  describe('moveMenuCategory', () => {
    it('moves a category up, and the menu and the ordering menu follow at once', async () => {
      const side = await seedSide('Sortieren');
      const dessert = await createdId(side, 'Dessert');
      await dishInto(side, dessert);
      expect(await move(side, dessert, 0)).toEqual({ ok: true, changed: true });
      expect(await namesOf(side)).toEqual(['Dessert', 'Pizza', 'Pasta', 'Getränke']);
      const menu = await withTenant(side.tenantId, (tx) => readOrderingMenu(tx));
      expect(menu.categories.map((c) => c.name)).toEqual(['Dessert', 'Pizza']);
      const moved = (await eventsOf(side, dessert)).filter((e) => e.type === 'menu_category.moved');
      expect(moved.map((e) => e.payload)).toEqual([{ category_id: dessert, from: 3, to: 0 }]);
    });

    it('moves one place down, and a place behind the end means last', async () => {
      const side = await seedSide('Nach unten');
      expect(await move(side, side.pizza, 1)).toEqual({ ok: true, changed: true });
      expect(await namesOf(side)).toEqual(['Pasta', 'Pizza', 'Getränke']);
      expect(await move(side, side.pasta, 99)).toEqual({ ok: true, changed: true });
      expect(await namesOf(side)).toEqual(['Pizza', 'Getränke', 'Pasta']);
      const moved = (await eventsOf(side, side.pasta)).map((e) => e.payload);
      expect(moved).toEqual([{ category_id: side.pasta, from: 0, to: 2 }]);
    });

    it('changes nothing when the category already stands there', async () => {
      const side = await seedSide('Stehen');
      expect(await move(side, side.pasta, 1)).toEqual({ ok: true, changed: false });
      expect(await move(side, side.drinks, 50)).toEqual({ ok: true, changed: false });
      expect(await eventsOf(side, side.pasta)).toEqual([]);
    });

    it('lets only the owner move', async () => {
      expect(await move(a, a.pasta, 0, annahme)).toEqual({ ok: false, error: 'forbidden' });
    });
  });

  describe('removeMenuCategory', () => {
    it('removes an empty category from menu and log only once, and frees its name', async () => {
      const name = uniqueName('Leer');
      const id = await createdId(a, name);
      expect(await remove(a, id)).toEqual({ ok: true, changed: true });
      expect(await namesOf(a)).not.toContain(name);
      expect((await rowOf(a, id))?.archived_at).toEqual(TUESDAY_NOON_BERLIN);
      expect(await remove(a, id)).toEqual({ ok: true, changed: false });
      expect((await eventsOf(a, id)).map((e) => e.type)).toEqual([
        'menu_category.created',
        'menu_category.archived',
      ]);
      expect((await create(a, name)).ok).toBe(true);
    });

    it('keeps a category with a dish on the menu', async () => {
      expect(await remove(a, a.pizza)).toEqual({ ok: false, error: 'category_not_empty' });
      expect((await rowOf(a, a.pizza))?.archived_at).toBeNull();
      expect(await eventsOf(a, a.pizza)).toEqual([]);
    });

    it('keeps a category whose only dish is off the menu, so restoring finds it', async () => {
      expect(await remove(a, a.drinks)).toEqual({ ok: false, error: 'category_not_empty' });
      const restored = await withTenant(a.tenantId, (tx) =>
        restoreMenuItem(tx, { item_id: a.archivedItemId, ...owner }, deps),
      );
      expect(restored).toEqual({ ok: true, changed: true });
    });

    it('takes no new dish and no moved dish into a removed category', async () => {
      const side = await seedSide('Entfernt');
      const id = await createdId(side, 'Weg');
      await remove(side, id);
      expect(await dishInto(side, id)).toEqual({ ok: false, error: 'not_found' });
      const item = await seedItem(migrator, side.tenantId, side.pizza, {
        name: 'Pizza Wandern (erfunden)',
      });
      const moved = await withTenant(side.tenantId, (tx) =>
        changeMenuItemDetails(tx, { item_id: item, category_id: id, ...owner }, deps),
      );
      expect(moved).toEqual({ ok: false, error: 'not_found' });
      expect(await rename(side, id, 'Wieder da')).toEqual({ ok: false, error: 'not_found' });
      expect(await move(side, id, 0)).toEqual({ ok: false, error: 'not_found' });
    });

    it('lets only the owner remove', async () => {
      expect(await remove(a, a.pasta, annahme)).toEqual({ ok: false, error: 'forbidden' });
      expect((await rowOf(a, a.pasta))?.archived_at).toBeNull();
    });
  });

  describe('two restaurants', () => {
    it('treats a category of another restaurant as unknown and leaves it untouched', async () => {
      expect(await rename(a, b.pasta, uniqueName('Übernahme'))).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await move(a, b.drinks, 0)).toEqual({ ok: false, error: 'not_found' });
      expect(await remove(a, b.pasta)).toEqual({ ok: false, error: 'not_found' });
      expect(await rowOf(b, b.pasta)).toEqual({ name: 'Pasta', sort_order: 1, archived_at: null });
      expect((await rowOf(b, b.drinks))?.sort_order).toBe(2);
      expect(await eventsOf(b, b.pasta)).toEqual([]);
      expect(await eventsOf(b, b.drinks)).toEqual([]);
    });

    it('never shows a category of another restaurant in the maintenance read', async () => {
      const name = uniqueName('Nur B');
      await createdId(b, name);
      expect(await namesOf(a)).not.toContain(name);
    });
  });

  describe('owner log', () => {
    it('shows each change under menu with the name the category has now', async () => {
      const side = await seedSide('Protokoll');
      const id = await createdId(side, 'Dessert');
      await rename(side, id, 'Nachtisch');
      await move(side, id, 0);
      const empty = await createdId(side, 'Kurz');
      await remove(side, empty);
      const read = await withTenant(side.tenantId, (tx) =>
        readOwnerLog(tx, { area: 'menu', limit: 50 }),
      );
      expect(read.brokenEventIds).toEqual([]);
      expect(read.page.entries.map((e) => e.change)).toEqual([
        { type: 'menu_category.archived', category: 'Kurz' },
        { type: 'menu_category.created', category: 'Kurz' },
        { type: 'menu_category.moved', category: 'Nachtisch', from_position: 3, to_position: 0 },
        { type: 'menu_category.renamed', category: 'Nachtisch' },
        { type: 'menu_category.created', category: 'Nachtisch' },
      ]);
    });
  });
});
