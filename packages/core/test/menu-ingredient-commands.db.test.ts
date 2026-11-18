import {
  archiveMenuItemIngredient,
  createMenuItemIngredient,
  createOrder,
  quoteOrder,
  readOrderDetail,
  readOrderingMenu,
  updateMenuItemIngredient,
  type CreateMenuItemIngredientResult,
  type MenuItemIngredientCommandResult,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedIngredient,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import { ActorSchema, type CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Zutatenpflege im Kern gegen echtes PostgreSQL als `fluvo_app` (ADR 0049 Punkt 8): Nur der Inhaber schreibt,
// jede echte Änderung steht genau einmal im Protokoll, und zwar nur mit IDs und Cent-Beträgen. Entfernen heißt
// archivieren; eine aufgenommene Bestellung bleibt, wie sie ist. Uhr und IDs hereingereicht, erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000094';
const ANNAHME = 'user:0a22ce00-0000-4000-8000-000000000094';
const ARCHIVED = '2026-10-01T00:00:00.000Z';

interface Who {
  readonly role: 'owner' | 'annahme';
  readonly actor: string;
}

const owner: Who = { role: 'owner', actor: OWNER };
const annahme: Who = { role: 'annahme', actor: ANNAHME };

interface Side {
  readonly tenantId: string;
  readonly itemId: string;
  readonly otherItemId: string;
  readonly archivedItemId: string;
  readonly variantId: string;
  readonly onionId: string;
}

async function seedSide(migrator: DbClient, label: string): Promise<Side> {
  const tenant = await seedTenant(migrator, { name: `Pizzeria ${label} (erfunden)` });
  const t = tenant.id;
  await seedAlwaysOpen(migrator, t);
  const menuId = await seedMenu(migrator, t);
  const categoryId = await seedCategory(migrator, t, menuId);
  const itemId = await seedItem(migrator, t, categoryId, { name: 'Pizza Funghi (erfunden)' });
  const variantId = await seedVariant(migrator, t, itemId, { name: 'klein', priceCents: 850 });
  const onionId = await seedOption(migrator, t, itemId, { name: 'Zwiebeln (erfunden)' });
  await seedOptionVariantPrice(migrator, t, {
    itemId,
    optionId: onionId,
    variantId,
    surchargeCents: 120,
  });
  const otherItemId = await seedItem(migrator, t, categoryId, {
    name: 'Pizza Salami (erfunden)',
    sortOrder: 1,
  });
  await seedVariant(migrator, t, otherItemId, { name: 'klein', priceCents: 900 });
  const archivedItemId = await seedItem(migrator, t, categoryId, {
    name: 'Alte Pizza (erfunden)',
    archivedAt: ARCHIVED,
    sortOrder: 2,
  });
  return { tenantId: t, itemId, otherItemId, archivedItemId, variantId, onionId };
}

interface EventRow {
  readonly type: string;
  readonly order_id: string | null;
  readonly seq: string | number | null;
  readonly actor: string;
  readonly payload: Record<string, unknown>;
}

interface NewIngredient {
  readonly name: string;
  readonly credit_cents: number;
  readonly item_id?: string;
}

describe('ingredient commands', () => {
  let migrator: DbClient;
  let a: Side;
  let b: Side;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedSide(migrator, 'A');
    b = await seedSide(migrator, 'B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function uniqueName(label: string): string {
    return `${label} ${randomUUID().slice(0, 8)} (erfunden)`;
  }

  function create(
    side: Side,
    fields: NewIngredient,
    who: Who = owner,
  ): Promise<CreateMenuItemIngredientResult> {
    return withTenant(side.tenantId, (tx) =>
      createMenuItemIngredient(tx, { item_id: side.itemId, ...fields, ...who }, deps),
    );
  }

  async function createdId(side: Side, fields: NewIngredient): Promise<string> {
    const result = await create(side, fields);
    if (!result.ok) throw new Error(`Testaufbau: ${result.error}`);
    return result.ingredientId;
  }

  function update(
    side: Side,
    ingredientId: string,
    change: { readonly name?: string; readonly credit_cents?: number },
    who: Who = owner,
  ): Promise<MenuItemIngredientCommandResult> {
    return withTenant(side.tenantId, (tx) =>
      updateMenuItemIngredient(tx, { ingredient_id: ingredientId, ...change, ...who }, deps),
    );
  }

  function archive(
    side: Side,
    ingredientId: string,
    who: Who = owner,
  ): Promise<MenuItemIngredientCommandResult> {
    return withTenant(side.tenantId, (tx) =>
      archiveMenuItemIngredient(tx, { ingredient_id: ingredientId, ...who }, deps),
    );
  }

  async function eventsOf(side: Side, ingredientId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, order_id, seq, actor, payload from order_events
          where payload->>'ingredient_id' = $1 order by occurred_at, id`,
        [ingredientId],
      );
      return res.rows;
    });
  }

  async function ingredientsOf(side: Side, itemId: string) {
    const menu = await withTenant(side.tenantId, (tx) => readOrderingMenu(tx));
    return menu.categories.flatMap((c) => c.items).find((i) => i.id === itemId)?.ingredients ?? [];
  }

  async function rowOf(side: Side, ingredientId: string) {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<{
        name: string;
        credit_cents: number;
        archived_at: Date | null;
      }>('select name, credit_cents, archived_at from menu_item_ingredients where id = $1', [
        ingredientId,
      ]);
      return res.rows[0];
    });
  }

  describe('createMenuItemIngredient', () => {
    it('adds the ingredient, and the ordering menu offers it at once', async () => {
      const name = uniqueName('Champignons');
      const id = await createdId(a, { name, credit_cents: 120 });
      expect(await ingredientsOf(a, a.itemId)).toContainEqual({ id, name, credit_cents: 120 });
    });

    it('logs one event with ids and cents only, without an order and without the name', async () => {
      const name = uniqueName('Geheimzutat');
      const id = await createdId(a, { name, credit_cents: 90 });
      const events = await eventsOf(a, id);
      expect(events).toHaveLength(1);
      const event = events[0];
      expect(event?.type).toBe('menu_ingredient.created');
      expect(event?.order_id).toBeNull();
      expect(event?.seq).toBeNull();
      expect(event?.actor).toBe(OWNER);
      expect(ActorSchema.safeParse(event?.actor).success).toBe(true);
      expect(event?.payload).toEqual({ item_id: a.itemId, ingredient_id: id, credit_cents: 90 });
      expect(JSON.stringify(event)).not.toContain(name);
    });

    it('appends new ingredients behind the existing ones', async () => {
      const first = await createdId(a, { name: uniqueName('Erste'), credit_cents: 0 });
      const second = await createdId(a, { name: uniqueName('Zweite'), credit_cents: 0 });
      const ids = (await ingredientsOf(a, a.itemId)).map((i) => i.id);
      expect(ids.indexOf(first)).toBeGreaterThanOrEqual(0);
      expect(ids.indexOf(second)).toBe(ids.indexOf(first) + 1);
    });

    it('answers name_taken for the same name in another spelling, writes nothing and stays usable', async () => {
      const name = uniqueName('Oliven');
      const id = await createdId(a, { name, credit_cents: 10 });
      const before = (await ingredientsOf(a, a.itemId)).length;
      // Die aeussere Transaktion muss die Verletzung ueberleben: Nach dem SAVEPOINT geht es in ihr weiter.
      const [taken, afterwards] = await withTenant(a.tenantId, async (tx) => {
        const first = await createMenuItemIngredient(
          tx,
          { ...owner, item_id: a.itemId, name: name.toUpperCase(), credit_cents: 20 },
          deps,
        );
        const second = await createMenuItemIngredient(
          tx,
          { ...owner, item_id: a.otherItemId, name, credit_cents: 20 },
          deps,
        );
        return [first, second];
      });
      expect(taken).toEqual({ ok: false, error: 'name_taken' });
      expect(afterwards.ok).toBe(true);
      expect(await ingredientsOf(a, a.itemId)).toHaveLength(before);
      expect(await eventsOf(a, id)).toHaveLength(1);
    });

    it('treats a name with surrounding spaces as the same name', async () => {
      const name = uniqueName('Thunfisch');
      await createdId(a, { name, credit_cents: 10 });
      expect(await create(a, { name: `  ${name} `, credit_cents: 10 })).toEqual({
        ok: false,
        error: 'name_taken',
      });
    });

    it('allows the same name on another dish and at another tenant', async () => {
      const name = uniqueName('Paprika');
      await createdId(a, { name, credit_cents: 10 });
      expect((await create(a, { name, credit_cents: 10, item_id: a.otherItemId })).ok).toBe(true);
      expect((await create(b, { name, credit_cents: 10 })).ok).toBe(true);
    });

    it('answers not_found for an archived dish', async () => {
      expect(
        await create(a, { name: uniqueName('Mais'), credit_cents: 0, item_id: a.archivedItemId }),
      ).toEqual({ ok: false, error: 'not_found' });
    });

    it('answers not_found for a dish of another tenant and writes nothing there', async () => {
      const name = uniqueName('Fremd');
      expect(await create(a, { name, credit_cents: 0, item_id: b.itemId })).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect((await ingredientsOf(b, b.itemId)).map((i) => i.name)).not.toContain(name);
    });

    it('answers forbidden for the annahme role and writes nothing', async () => {
      const name = uniqueName('Verboten');
      expect(await create(a, { name, credit_cents: 0 }, annahme)).toEqual({
        ok: false,
        error: 'forbidden',
      });
      expect((await ingredientsOf(a, a.itemId)).map((i) => i.name)).not.toContain(name);
    });

    it('answers invalid_input for a broken input', async () => {
      expect(await create(a, { name: '', credit_cents: 0 })).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(await create(a, { name: uniqueName('Bruch'), credit_cents: 1.5 })).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    });
  });

  describe('updateMenuItemIngredient', () => {
    it('changes the credit and logs from and to in cents', async () => {
      const id = await createdId(a, { name: uniqueName('Speck'), credit_cents: 100 });
      expect(await update(a, id, { credit_cents: 150 })).toEqual({ ok: true, changed: true });
      expect((await rowOf(a, id))?.credit_cents).toBe(150);
      const event = (await eventsOf(a, id)).at(-1);
      expect(event?.type).toBe('menu_ingredient.updated');
      expect(event?.actor).toBe(OWNER);
      expect(event?.order_id).toBeNull();
      expect(event?.payload).toEqual({
        item_id: a.itemId,
        ingredient_id: id,
        name_changed: false,
        credit_from: 100,
        credit_to: 150,
      });
    });

    it('logs a rename only as the fact, never the old or new name', async () => {
      const before = uniqueName('Altname');
      const after = uniqueName('Neuname');
      const id = await createdId(a, { name: before, credit_cents: 100 });
      expect(await update(a, id, { name: after })).toEqual({ ok: true, changed: true });
      expect((await rowOf(a, id))?.name).toBe(after);
      const event = (await eventsOf(a, id)).at(-1);
      expect(event?.payload).toEqual({
        item_id: a.itemId,
        ingredient_id: id,
        name_changed: true,
        credit_from: 100,
        credit_to: 100,
      });
      expect(JSON.stringify(event)).not.toContain(before);
      expect(JSON.stringify(event)).not.toContain(after);
    });

    it('is without effect when nothing changes: changed false and no event', async () => {
      const name = uniqueName('Gleich');
      const id = await createdId(a, { name, credit_cents: 70 });
      expect(await update(a, id, { name: `  ${name} `, credit_cents: 70 })).toEqual({
        ok: true,
        changed: false,
      });
      expect(await update(a, id, { credit_cents: 70 })).toEqual({ ok: true, changed: false });
      expect(await eventsOf(a, id)).toHaveLength(1);
    });

    it('lets an ingredient change only its spelling', async () => {
      const name = uniqueName('schreibweise');
      const id = await createdId(a, { name, credit_cents: 0 });
      expect(await update(a, id, { name: name.toUpperCase() })).toEqual({
        ok: true,
        changed: true,
      });
    });

    it('answers name_taken for the name of another ingredient of the dish and changes nothing', async () => {
      const taken = uniqueName('Belegt');
      const before = uniqueName('Frei');
      await createdId(a, { name: taken, credit_cents: 0 });
      const id = await createdId(a, { name: before, credit_cents: 40 });
      expect(await update(a, id, { name: taken.toLowerCase(), credit_cents: 50 })).toEqual({
        ok: false,
        error: 'name_taken',
      });
      const row = await rowOf(a, id);
      expect(row?.name).toBe(before);
      expect(row?.credit_cents).toBe(40);
      expect(await eventsOf(a, id)).toHaveLength(1);
    });

    it('answers not_found for an ingredient of another tenant and changes nothing there', async () => {
      const id = await createdId(b, { name: uniqueName('Fremd'), credit_cents: 10 });
      expect(await update(a, id, { credit_cents: 99 })).toEqual({ ok: false, error: 'not_found' });
      expect((await rowOf(b, id))?.credit_cents).toBe(10);
      expect(await eventsOf(b, id)).toHaveLength(1);
    });

    it('answers not_found for a removed ingredient: there is no way back', async () => {
      const id = await createdId(a, { name: uniqueName('Weg'), credit_cents: 10 });
      await archive(a, id);
      expect(await update(a, id, { credit_cents: 99 })).toEqual({ ok: false, error: 'not_found' });
      expect((await rowOf(a, id))?.credit_cents).toBe(10);
    });

    it('answers not_found for an ingredient of an archived dish', async () => {
      const id = await seedIngredient(migrator, a.tenantId, a.archivedItemId, {
        name: uniqueName('Altbestand'),
      });
      expect(await update(a, id, { credit_cents: 5 })).toEqual({ ok: false, error: 'not_found' });
      expect(await archive(a, id)).toEqual({ ok: false, error: 'not_found' });
    });

    it('answers forbidden for the annahme role and changes nothing', async () => {
      const id = await createdId(a, { name: uniqueName('Rolle'), credit_cents: 10 });
      expect(await update(a, id, { credit_cents: 99 }, annahme)).toEqual({
        ok: false,
        error: 'forbidden',
      });
      expect((await rowOf(a, id))?.credit_cents).toBe(10);
    });

    it('answers invalid_input for a call without a change', async () => {
      const id = await createdId(a, { name: uniqueName('Leer'), credit_cents: 10 });
      expect(await update(a, id, {})).toEqual({ ok: false, error: 'invalid_input' });
    });
  });

  describe('archiveMenuItemIngredient', () => {
    it('takes the ingredient off the menu, keeps the row and logs ids only', async () => {
      const name = uniqueName('Entfernt');
      const id = await createdId(a, { name, credit_cents: 30 });
      expect(await archive(a, id)).toEqual({ ok: true, changed: true });
      expect((await ingredientsOf(a, a.itemId)).map((i) => i.id)).not.toContain(id);
      const row = await rowOf(a, id);
      expect(row?.name).toBe(name);
      expect(row?.archived_at?.toISOString()).toBe(TUESDAY_NOON_BERLIN.toISOString());
      const event = (await eventsOf(a, id)).at(-1);
      expect(event?.type).toBe('menu_ingredient.archived');
      expect(event?.order_id).toBeNull();
      expect(event?.payload).toEqual({ item_id: a.itemId, ingredient_id: id });
    });

    it('is without effect the second time: changed false and no second event', async () => {
      const id = await createdId(a, { name: uniqueName('Zweimal'), credit_cents: 30 });
      await archive(a, id);
      expect(await archive(a, id)).toEqual({ ok: true, changed: false });
      expect((await eventsOf(a, id)).map((e) => e.type)).toEqual([
        'menu_ingredient.created',
        'menu_ingredient.archived',
      ]);
    });

    it('frees the name for a new ingredient', async () => {
      const name = uniqueName('Wiederkehr');
      const first = await createdId(a, { name, credit_cents: 30 });
      await archive(a, first);
      const second = await create(a, { name, credit_cents: 60 });
      expect(second.ok).toBe(true);
      if (second.ok) expect(second.ingredientId).not.toBe(first);
    });

    it('answers not_found for an ingredient of another tenant and leaves it on the menu', async () => {
      const id = await createdId(b, { name: uniqueName('Fremd'), credit_cents: 30 });
      expect(await archive(a, id)).toEqual({ ok: false, error: 'not_found' });
      expect((await ingredientsOf(b, b.itemId)).map((i) => i.id)).toContain(id);
    });

    it('answers forbidden for the annahme role and leaves it on the menu', async () => {
      const id = await createdId(a, { name: uniqueName('Bleibt'), credit_cents: 30 });
      expect(await archive(a, id, annahme)).toEqual({ ok: false, error: 'forbidden' });
      expect((await ingredientsOf(a, a.itemId)).map((i) => i.id)).toContain(id);
    });
  });

  describe('at the same time', () => {
    it('removes once and logs once, when two remove the same ingredient', async () => {
      const id = await createdId(a, { name: uniqueName('Gleichzeitig'), credit_cents: 30 });
      const results = await Promise.all([archive(a, id), archive(a, id)]);
      expect(results).toContainEqual({ ok: true, changed: true });
      expect(results).toContainEqual({ ok: true, changed: false });
      expect((await eventsOf(a, id)).map((e) => e.type)).toEqual([
        'menu_ingredient.created',
        'menu_ingredient.archived',
      ]);
    });

    it('creates one, when two add the same name', async () => {
      const name = uniqueName('Zugleich');
      const results = await Promise.all([
        create(a, { name, credit_cents: 10 }),
        create(a, { name: name.toUpperCase(), credit_cents: 20 }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results).toContainEqual({ ok: false, error: 'name_taken' });
    });

    it('logs the real from and to, when two change the credit', async () => {
      const id = await createdId(a, { name: uniqueName('Wechsel'), credit_cents: 10 });
      await Promise.all([update(a, id, { credit_cents: 20 }), update(a, id, { credit_cents: 30 })]);
      const payloads = (await eventsOf(a, id)).slice(1).map((e) => e.payload);
      expect(payloads).toHaveLength(2);
      const final = (await rowOf(a, id))?.credit_cents;
      // Der zweite sieht unter der Sperre den Stand des ersten: Die Kette geht lückenlos auf.
      const ordered = [payloads[0], payloads[1]].sort((p, q) =>
        p?.['credit_from'] === 10 ? -1 : q?.['credit_from'] === 10 ? 1 : 0,
      );
      expect(ordered[0]?.['credit_from']).toBe(10);
      expect(ordered[1]?.['credit_from']).toBe(ordered[0]?.['credit_to']);
      expect(ordered[1]?.['credit_to']).toBe(final);
    });
  });

  describe('orders', () => {
    async function order(ingredientId: string): Promise<string> {
      const result = await withTenant<CreateOrderResult>(a.tenantId, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'pickup',
            channel: 'manual',
            actor: ANNAHME,
            idempotency_key: `pflege-${randomUUID()}`,
            contact_name: 'Testkunde Pflege (erfunden)',
            items: [
              {
                item_id: a.itemId,
                variant_id: a.variantId,
                quantity: 1,
                option_ids: [a.onionId],
                removed_ingredient_ids: [ingredientId],
              },
            ],
          },
          deps,
        ),
      );
      if (!result.ok) throw new Error(`Testaufbau: ${result.error}`);
      return result.order_id;
    }

    function positionOf(orderId: string) {
      return withTenant(a.tenantId, async (tx) => {
        const read = await readOrderDetail(tx, orderId);
        if (!read.ok) throw new Error('Testaufbau: Bestellung fehlt');
        return { total: read.detail.total_cents, position: read.detail.positions[0] };
      });
    }

    it('credits a maintained ingredient: without mushrooms, with onions costs no surcharge', async () => {
      const name = uniqueName('Champignons');
      const id = await createdId(a, { name, credit_cents: 120 });
      const orderId = await order(id);
      const { total, position } = await positionOf(orderId);
      expect(total).toBe(850);
      expect(position?.credit_cents).toBe(120);
      expect(position?.removals).toEqual([{ name, credit_cents: 120 }]);
    });

    it('leaves an order placed earlier as it is, whatever happens to the ingredient', async () => {
      const name = uniqueName('Eingefroren');
      const id = await createdId(a, { name, credit_cents: 120 });
      const orderId = await order(id);
      const before = await positionOf(orderId);

      await update(a, id, { name: uniqueName('Umbenannt'), credit_cents: 10 });
      expect(await positionOf(orderId)).toEqual(before);
      await archive(a, id);
      expect(await positionOf(orderId)).toEqual(before);
    });

    it('rejects a removed ingredient in a new order as not_found', async () => {
      const id = await createdId(a, { name: uniqueName('Abgelehnt'), credit_cents: 120 });
      await archive(a, id);
      await expect(order(id)).rejects.toThrow('not_found');
      const quote = await withTenant(a.tenantId, (tx) =>
        quoteOrder(
          tx,
          {
            order_type: 'pickup',
            items: [
              {
                item_id: a.itemId,
                variant_id: a.variantId,
                quantity: 1,
                removed_ingredient_ids: [id],
              },
            ],
          },
          'Europe/Berlin',
          TUESDAY_NOON_BERLIN,
          '04:00',
        ),
      );
      expect(quote.goods).toMatchObject({ ok: false, error: 'not_found', item_index: 0 });
    });
  });
});
