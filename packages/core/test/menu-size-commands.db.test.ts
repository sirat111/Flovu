import {
  changeMenuItemDetails,
  createCategorySize,
  createMenuItem,
  createOrder,
  moveCategorySize,
  quoteOrder,
  readMenuMaintenance,
  readOrderDetail,
  readOrderingMenu,
  readOwnerLog,
  removeCategorySize,
  archiveMenuOption,
  removeMenuItemSizePrice,
  renameCategorySize,
  restoreMenuItem,
  restoreMenuOption,
  setMenuItemSizePrice,
  type CategorySizeCommandResult,
  type CreateCategorySizeResult,
  type SetMenuItemSizePriceResult,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedCategorySize,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import { MAX_CATEGORY_SIZES, type SizeSurcharge } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Groessen der Kategorie und Preis je Gericht und Groesse (ADR 0054) gegen echtes PostgreSQL als `fluvo_app`: Nur der
// Inhaber pflegt; der Name einer Groesse steht nur an der Kategorie, der Preis am Gericht. Eine neue Groesse ist ohne
// Preis nicht bestellbar; wer einen Preis setzt, setzt die Aufpreise der Extras mit. Ein Gericht auf der Karte bleibt nie
// ohne Preis. Bestellungen bleiben eingefroren. Fremdes ist `not_found` und bleibt unberuehrt. Erfundene Daten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000501';
const ANNAHME = 'user:0a22ce00-0000-4000-8000-000000000501';
const owner = { role: 'owner', actor: OWNER } as const;
const annahme = { role: 'annahme', actor: ANNAHME } as const;

interface Side {
  readonly tenantId: string;
  readonly pizza: string;
  readonly drinks: string;
  readonly small: string;
  readonly large: string;
  readonly margherita: string;
  readonly mSmall: string;
  readonly mLarge: string;
  readonly cheese: string;
  readonly cola: string;
}

describe('size commands', () => {
  let migrator: DbClient;
  let a: Side;
  let b: Side;

  async function seedSide(label: string): Promise<Side> {
    const tenant = await seedTenant(migrator, { name: `Pizzeria Größen ${label} (erfunden)` });
    const t = tenant.id;
    await seedAlwaysOpen(migrator, t);
    const menuId = await seedMenu(migrator, t);
    const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza', sortOrder: 0 });
    const drinks = await seedCategory(migrator, t, menuId, { name: 'Getränke', sortOrder: 1 });
    const small = await seedCategorySize(migrator, t, pizza, { name: 'klein', sortOrder: 0 });
    const large = await seedCategorySize(migrator, t, pizza, { name: 'groß', sortOrder: 1 });
    const margherita = await seedItem(migrator, t, pizza, { name: 'Pizza Margherita (erfunden)' });
    const mSmall = await seedVariant(migrator, t, margherita, { name: 'klein', priceCents: 750 });
    const mLarge = await seedVariant(migrator, t, margherita, {
      name: 'groß',
      priceCents: 1050,
      sortOrder: 1,
    });
    const cheese = await seedOption(migrator, t, margherita, { name: 'Käse (erfunden)' });
    for (const [variantId, cents] of [
      [mSmall, 100],
      [mLarge, 150],
    ] as const) {
      await seedOptionVariantPrice(migrator, t, {
        itemId: margherita,
        optionId: cheese,
        variantId,
        surchargeCents: cents,
      });
    }
    const cola = await seedItem(migrator, t, drinks, { name: 'Cola (erfunden)' });
    await seedVariant(migrator, t, cola, { name: 'Standard', priceCents: 250 });
    return { tenantId: t, pizza, drinks, small, large, margherita, mSmall, mLarge, cheese, cola };
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedSide('A');
    b = await seedSide('B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const unique = (label: string) => `${label} ${randomUUID().slice(0, 6)}`;

  function createSize(
    side: Side,
    name: string,
    who: typeof owner | typeof annahme = owner,
    category = side.pizza,
    key?: string,
  ): Promise<CreateCategorySizeResult> {
    return withTenant(side.tenantId, (tx) =>
      createCategorySize(
        tx,
        {
          ...who,
          category_id: category,
          name,
          ...(key === undefined ? {} : { idempotency_key: key }),
        },
        deps,
      ),
    );
  }

  async function sizeId(side: Side, name: string, category = side.pizza): Promise<string> {
    const result = await createSize(side, name, owner, category);
    if (!result.ok) throw new Error(`Testaufbau: ${result.error}`);
    return result.sizeId;
  }

  function setPrice(
    side: Side,
    itemId: string,
    size: string,
    priceCents: number,
    surcharges?: readonly SizeSurcharge[],
  ): Promise<SetMenuItemSizePriceResult> {
    return withTenant(side.tenantId, (tx) =>
      setMenuItemSizePrice(
        tx,
        {
          ...owner,
          item_id: itemId,
          size_id: size,
          price_cents: priceCents,
          ...(surcharges === undefined ? {} : { surcharges: [...surcharges] }),
        },
        deps,
      ),
    );
  }

  function removePrice(side: Side, itemId: string, size: string) {
    return withTenant(side.tenantId, (tx) =>
      removeMenuItemSizePrice(tx, { ...owner, item_id: itemId, size_id: size }, deps),
    );
  }

  function removeSize(side: Side, size: string): Promise<CategorySizeCommandResult> {
    return withTenant(side.tenantId, (tx) =>
      removeCategorySize(tx, { ...owner, size_id: size }, deps),
    );
  }

  async function pizzaDish(side: Side, prices: Record<string, number>): Promise<string> {
    const item = await seedItem(migrator, side.tenantId, side.pizza, {
      name: unique('Pizza Test (erfunden)'),
    });
    for (const [name, cents] of Object.entries(prices)) {
      await seedVariant(migrator, side.tenantId, item, { name, priceCents: cents });
    }
    return item;
  }

  async function offered(side: Side, itemId: string) {
    const menu = await withTenant(side.tenantId, (tx) => readOrderingMenu(tx));
    return menu.categories.flatMap((c) => c.items).find((i) => i.id === itemId);
  }

  async function sizesOf(side: Side, category = side.pizza) {
    const read = await withTenant(side.tenantId, (tx) => readMenuMaintenance(tx));
    return read.categories.find((c) => c.id === category)?.sizes ?? [];
  }

  async function eventsWith(side: Side, field: string, id: string) {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<{ type: string; actor: string; payload: unknown }>(
        `select type, actor, payload from order_events where payload->>$1 = $2 order by occurred_at, id`,
        [field, id],
      );
      return res.rows;
    });
  }

  describe('createCategorySize', () => {
    it('appends a size to the category without any price, so nothing is orderable in it yet', async () => {
      const name = unique('Party');
      const party = await sizeId(a, name);
      expect((await sizesOf(a)).at(-1)).toEqual({
        id: party,
        name,
        priced_items: 0,
        sole_items: 0,
      });
      expect((await offered(a, a.margherita))?.variants.map((v) => v.name)).toEqual([
        'klein',
        'groß',
      ]);
      const events = await eventsWith(a, 'size_id', party);
      expect(events).toEqual([
        {
          type: 'menu_category_size.created',
          actor: OWNER,
          payload: { category_id: a.pizza, size_id: party },
        },
      ]);
      expect(JSON.stringify(events)).not.toContain(name);
    });

    it('refuses the same name in another spelling, and allows it in another category', async () => {
      const name = unique('Familie');
      await sizeId(a, name);
      expect(await createSize(a, ` ${name.toUpperCase()} `)).toEqual({
        ok: false,
        error: 'name_taken',
      });
      expect((await createSize(a, name, owner, a.drinks)).ok).toBe(true);
    });

    it('creates once per key', async () => {
      const key = `device-1:${randomUUID()}`;
      const name = unique('Wiederholt');
      const first = await createSize(a, name, owner, a.pizza, key);
      expect(await createSize(a, name, owner, a.pizza, key)).toEqual(first);
      expect((await sizesOf(a)).filter((s) => s.name === name)).toHaveLength(1);
    });

    it('refuses a key used in another category with idempotency_key_reused', async () => {
      const key = `device-1:${randomUUID()}`;
      const name = unique('Einmal');
      expect((await createSize(a, name, owner, a.pizza, key)).ok).toBe(true);
      expect(await createSize(a, name, owner, a.drinks, key)).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
    });

    it('lets only the owner create, and not in a category of another restaurant', async () => {
      expect(await createSize(a, unique('Annahme'), annahme)).toEqual({
        ok: false,
        error: 'forbidden',
      });
      expect(await createSize(a, unique('Fremd'), owner, b.pizza)).toEqual({
        ok: false,
        error: 'not_found',
      });
    });

    it(`stops at ${MAX_CATEGORY_SIZES} sizes in one category`, async () => {
      const side = await seedSide('Voll');
      // Zwei hat die Kategorie schon.
      for (let n = 2; n < MAX_CATEGORY_SIZES; n += 1) await sizeId(side, `Größe ${n}`);
      expect(await createSize(side, 'Eine zu viel')).toEqual({
        ok: false,
        error: 'too_many_sizes',
      });
    });
  });

  describe('renameCategorySize and moveCategorySize', () => {
    it('renames a size for every dish of the category at once', async () => {
      const side = await seedSide('Umbenennen');
      const result = await withTenant(side.tenantId, (tx) =>
        renameCategorySize(tx, { ...owner, size_id: side.large, name: 'Groß' }, deps),
      );
      expect(result).toEqual({ ok: true, changed: true });
      expect((await offered(side, side.margherita))?.variants.map((v) => v.name)).toEqual([
        'klein',
        'Groß',
      ]);
      expect(
        await withTenant(side.tenantId, (tx) =>
          renameCategorySize(tx, { ...owner, size_id: side.large, name: 'KLEIN' }, deps),
        ),
      ).toEqual({ ok: false, error: 'name_taken' });
    });

    it('moves a size, and the ordering menu lists the prices in that order', async () => {
      const side = await seedSide('Sortieren');
      const result = await withTenant(side.tenantId, (tx) =>
        moveCategorySize(tx, { ...owner, size_id: side.large, position: 0 }, deps),
      );
      expect(result).toEqual({ ok: true, changed: true });
      expect((await offered(side, side.margherita))?.variants.map((v) => v.name)).toEqual([
        'groß',
        'klein',
      ]);
      expect((await eventsWith(side, 'size_id', side.large)).map((e) => e.payload)).toEqual([
        { category_id: side.pizza, size_id: side.large, from: 1, to: 0 },
      ]);
    });

    it('renames, moves or removes no size of a removed category', async () => {
      const side = await seedSide('Kategorie weg');
      await runAsTenant(migrator, side.tenantId, () =>
        migrator.query(`update menu_categories set archived_at = now() where id = $1`, [
          side.pizza,
        ]),
      );
      expect(
        await withTenant(side.tenantId, (tx) =>
          renameCategorySize(tx, { ...owner, size_id: side.large, name: 'Riesig' }, deps),
        ),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(
        await withTenant(side.tenantId, (tx) =>
          moveCategorySize(tx, { ...owner, size_id: side.large, position: 0 }, deps),
        ),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(await removeSize(side, side.large)).toEqual({ ok: false, error: 'not_found' });
      expect(await eventsWith(side, 'size_id', side.large)).toEqual([]);
    });

    it('treats a size of another restaurant as unknown', async () => {
      expect(
        await withTenant(a.tenantId, (tx) =>
          renameCategorySize(tx, { ...owner, size_id: b.small, name: 'Übernahme' }, deps),
        ),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(
        await withTenant(a.tenantId, (tx) =>
          moveCategorySize(tx, { ...owner, size_id: b.large, position: 0 }, deps),
        ),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(await removeSize(a, b.small)).toEqual({ ok: false, error: 'not_found' });
      expect((await sizesOf(b)).map((s) => s.name)).toEqual(['klein', 'groß']);
    });
  });

  describe('setMenuItemSizePrice', () => {
    it('makes a dish orderable in a new size, with the surcharges of its extras', async () => {
      const side = await seedSide('Neuer Preis');
      const party = await sizeId(side, 'Party');
      expect(await setPrice(side, side.margherita, party, 1890)).toEqual({
        ok: false,
        error: 'price_missing',
      });
      const result = await setPrice(side, side.margherita, party, 1890, [
        { option_id: side.cheese, surcharge_cents: 250 },
      ]);
      expect(result).toMatchObject({ ok: true, changed: true });
      const dish = await offered(side, side.margherita);
      expect(dish?.variants.map((v) => [v.name, v.price_cents])).toEqual([
        ['klein', 750],
        ['groß', 1050],
        ['Party', 1890],
      ]);
      const variantId = result.ok ? result.variantId : '';
      expect(dish?.options[0]?.surcharges).toContainEqual({
        variant_id: variantId,
        surcharge_cents: 250,
      });
      const quote = await withTenant(side.tenantId, (tx) =>
        quoteOrder(
          tx,
          {
            order_type: 'pickup',
            items: [
              {
                item_id: side.margherita,
                variant_id: variantId,
                quantity: 1,
                option_ids: [side.cheese],
              },
            ],
          },
          'Europe/Berlin',
          TUESDAY_NOON_BERLIN,
          '04:00',
        ),
      );
      expect(quote.goods).toMatchObject({ ok: true, subtotal_cents: 1890 + 250 });
      const events = await eventsWith(side, 'variant_id', variantId);
      // Beide Ereignisse entstehen in derselben Transaktion; ihre Reihenfolge ist nicht festgelegt.
      expect(events.map((e) => [e.type, e.payload])).toEqual(
        expect.arrayContaining([
          [
            'menu_item.price_changed',
            { item_id: side.margherita, variant_id: variantId, from: null, to: 1890 },
          ],
          [
            'menu_option.price_changed',
            {
              item_id: side.margherita,
              option_id: side.cheese,
              variant_id: variantId,
              from: null,
              to: 250,
            },
          ],
        ]),
      );
      expect(events).toHaveLength(2);
    });

    it('changes an existing price only once and logs from and to', async () => {
      const side = await seedSide('Ändern');
      expect(await setPrice(side, side.margherita, side.small, 790)).toEqual({
        ok: true,
        changed: true,
        variantId: side.mSmall,
      });
      expect(await setPrice(side, side.margherita, side.small, 790)).toEqual({
        ok: true,
        changed: false,
        variantId: side.mSmall,
      });
      expect((await eventsWith(side, 'variant_id', side.mSmall)).map((e) => e.payload)).toEqual([
        { item_id: side.margherita, variant_id: side.mSmall, from: 750, to: 790 },
      ]);
    });

    it('refuses a size of another category, a dish with a single price and foreign ids', async () => {
      const drinkSize = await sizeId(a, unique('0,5 l'), a.drinks);
      expect(await setPrice(a, a.margherita, drinkSize, 500, [])).toEqual({
        ok: false,
        error: 'not_found',
      });
      const colaSize = await sizeId(a, unique('1 l'), a.drinks);
      expect(await setPrice(a, a.cola, colaSize, 400)).toEqual({
        ok: false,
        error: 'has_single_price',
      });
      expect(await setPrice(a, b.margherita, b.small, 1)).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect((await offered(b, b.margherita))?.variants.map((v) => v.price_cents)).toEqual([
        750, 1050,
      ]);
    });

    it('lets only the owner set a price', async () => {
      const result = await withTenant(a.tenantId, (tx) =>
        setMenuItemSizePrice(
          tx,
          { ...annahme, item_id: a.margherita, size_id: a.small, price_cents: 1 },
          deps,
        ),
      );
      expect(result).toEqual({ ok: false, error: 'forbidden' });
    });
  });

  describe('removeMenuItemSizePrice', () => {
    it('takes a size off one dish, and a price set again brings back the same row', async () => {
      const side = await seedSide('Preis weg');
      expect(await removePrice(side, side.margherita, side.large)).toEqual({
        ok: true,
        changed: true,
      });
      expect((await offered(side, side.margherita))?.variants.map((v) => v.name)).toEqual([
        'klein',
      ]);
      expect(await removePrice(side, side.margherita, side.large)).toEqual({
        ok: true,
        changed: false,
      });
      const quote = await withTenant(side.tenantId, (tx) =>
        quoteOrder(
          tx,
          {
            order_type: 'pickup',
            items: [{ item_id: side.margherita, variant_id: side.mLarge, quantity: 1 }],
          },
          'Europe/Berlin',
          TUESDAY_NOON_BERLIN,
          '04:00',
        ),
      );
      expect(quote.goods).toMatchObject({ ok: false, error: 'not_found', item_index: 0 });
      // Der alte Aufpreis des Extras gilt mit dem Preis wieder.
      expect(await setPrice(side, side.margherita, side.large, 1100)).toEqual({
        ok: true,
        changed: true,
        variantId: side.mLarge,
      });
      expect((await offered(side, side.margherita))?.variants.map((v) => v.price_cents)).toEqual([
        750, 1100,
      ]);
    });

    it('lets a dish taken off the menu lose its last price, like removing a size does', async () => {
      const side = await seedSide('Abgenommen letzter Preis');
      await removePrice(side, side.margherita, side.large);
      await runAsTenant(migrator, side.tenantId, () =>
        migrator.query(`update menu_items set archived_at = now() where id = $1`, [
          side.margherita,
        ]),
      );
      expect(await removePrice(side, side.margherita, side.small)).toEqual({
        ok: true,
        changed: true,
      });
    });

    it('never takes the last price of a dish', async () => {
      const side = await seedSide('Letzter');
      await removePrice(side, side.margherita, side.large);
      expect(await removePrice(side, side.margherita, side.small)).toEqual({
        ok: false,
        error: 'last_price',
      });
    });
  });

  describe('removeCategorySize', () => {
    it('archives the size and its prices in one step, and logs the prices with it', async () => {
      const side = await seedSide('Größe weg');
      const result = await removeSize(side, side.large);
      expect(result).toEqual({ ok: true, changed: true });
      expect((await sizesOf(side)).map((s) => s.name)).toEqual(['klein']);
      expect((await offered(side, side.margherita))?.variants.map((v) => v.name)).toEqual([
        'klein',
      ]);
      expect((await eventsWith(side, 'size_id', side.large)).map((e) => e.payload)).toEqual([
        { category_id: side.pizza, size_id: side.large, variant_ids: [side.mLarge] },
      ]);
      expect(await removeSize(side, side.large)).toEqual({ ok: true, changed: false });
    });

    it('refuses while a dish on the menu has no other price, and names the dish', async () => {
      const side = await seedSide('Einziger Preis');
      const only = await pizzaDish(side, { groß: 1200 });
      expect(await removeSize(side, side.large)).toEqual({
        ok: false,
        error: 'would_leave_item_without_price',
        item_ids: [only],
      });
      expect((await sizesOf(side)).find((s) => s.id === side.large)).toMatchObject({
        priced_items: 2,
        sole_items: 1,
      });
    });

    it('lets a dish taken off the menu lose its last price, and then refuses to restore it', async () => {
      const side = await seedSide('Abgenommen');
      const only = await pizzaDish(side, { groß: 1200 });
      await runAsTenant(migrator, side.tenantId, () =>
        migrator.query(`update menu_items set archived_at = now() where id = $1`, [only]),
      );
      expect(await removeSize(side, side.large)).toEqual({ ok: true, changed: true });
      const restored = await withTenant(side.tenantId, (tx) =>
        restoreMenuItem(tx, { ...owner, item_id: only }, deps),
      );
      expect(restored).toEqual({ ok: false, error: 'price_missing' });
    });
  });

  describe('two restaurants, mixed ids', () => {
    async function variantsOf(side: Side, itemId: string) {
      return runAsTenant(migrator, side.tenantId, async () => {
        const res = await migrator.query<{
          id: string;
          size_id: string | null;
          archived_at: Date | null;
        }>(
          'select id, size_id, archived_at from menu_item_variants where item_id = $1 order by id',
          [itemId],
        );
        return res.rows;
      });
    }

    it('refuses an own dish with a size of another restaurant and writes nothing', async () => {
      const before = await variantsOf(a, a.margherita);
      expect(await setPrice(a, a.margherita, b.large, 999, [])).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await removePrice(a, a.margherita, b.small)).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await variantsOf(a, a.margherita)).toEqual(before);
    });

    it('refuses a surcharge for an extra of another restaurant and writes nothing', async () => {
      const side = await seedSide('Fremdes Extra');
      const party = await sizeId(side, 'Party');
      expect(
        await setPrice(side, side.margherita, party, 1890, [
          { option_id: side.cheese, surcharge_cents: 100 },
          { option_id: b.cheese, surcharge_cents: 100 },
        ]),
      ).toEqual({ ok: false, error: 'not_found' });
      expect((await variantsOf(side, side.margherita)).map((v) => v.size_id)).not.toContain(party);
      expect(await eventsWith(side, 'size_id', party)).toHaveLength(1);
    });

    it('refuses a new dish in an own category with a size of another restaurant', async () => {
      const result = await withTenant(a.tenantId, (tx) =>
        createMenuItem(
          tx,
          {
            ...owner,
            category_id: a.pizza,
            name: 'Grenzgänger (erfunden)',
            tax_rate: 'reduced',
            prices: [{ size_id: b.small, price_cents: 800 }],
          },
          deps,
        ),
      );
      expect(result).toEqual({ ok: false, error: 'not_found' });
    });

    it('treats a price of another restaurant as unknown when removing, and B keeps it', async () => {
      const before = await variantsOf(b, b.margherita);
      expect(await removePrice(a, b.margherita, b.large)).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await variantsOf(b, b.margherita)).toEqual(before);
      expect(await eventsWith(b, 'variant_id', b.mLarge)).toEqual([]);
    });
  });

  describe('restoring an extra', () => {
    it('asks for the surcharge of a size that got its price while the extra was removed', async () => {
      const side = await seedSide('Extra zurück');
      const party = await sizeId(side, 'Party');
      await withTenant(side.tenantId, (tx) =>
        archiveMenuOption(tx, { ...owner, option_id: side.cheese }, deps),
      );
      expect((await setPrice(side, side.margherita, party, 1890)).ok).toBe(true);
      const restored = await withTenant(side.tenantId, (tx) =>
        restoreMenuOption(tx, { ...owner, option_id: side.cheese }, deps),
      );
      expect(restored).toEqual({ ok: false, error: 'price_missing' });
    });
  });

  describe('createMenuItem with sizes', () => {
    it('takes prices in sizes of its category, and refuses a size of another', async () => {
      const side = await seedSide('Neues Gericht');
      const created = await withTenant(side.tenantId, (tx) =>
        createMenuItem(
          tx,
          {
            ...owner,
            category_id: side.pizza,
            name: 'Pizza Neu (erfunden)',
            tax_rate: 'reduced',
            prices: [{ size_id: side.large, price_cents: 1300 }],
          },
          deps,
        ),
      );
      if (!created.ok) throw new Error(`Testaufbau: ${created.error}`);
      expect((await offered(side, created.itemId))?.variants.map((v) => v.name)).toEqual(['groß']);
      const foreignSize = await withTenant(side.tenantId, (tx) =>
        createMenuItem(
          tx,
          {
            ...owner,
            category_id: side.drinks,
            name: 'Falsche Größe (erfunden)',
            tax_rate: 'reduced',
            prices: [{ size_id: side.large, price_cents: 1300 }],
          },
          deps,
        ),
      );
      expect(foreignSize).toEqual({ ok: false, error: 'not_found' });
    });
  });

  describe('changeMenuItemDetails', () => {
    it('keeps a dish with size prices out of a category without sizes, and lets a single price move', async () => {
      const side = await seedSide('Umziehen');
      const moved = await withTenant(side.tenantId, (tx) =>
        changeMenuItemDetails(
          tx,
          { ...owner, item_id: side.margherita, category_id: side.drinks },
          deps,
        ),
      );
      expect(moved).toEqual({ ok: false, error: 'sizes_differ' });
      const single = await withTenant(side.tenantId, (tx) =>
        changeMenuItemDetails(tx, { ...owner, item_id: side.cola, category_id: side.pizza }, deps),
      );
      expect(single).toEqual({ ok: true, changed: true });
    });
  });

  describe('orders placed earlier', () => {
    it('keep their size name and price when the size is renamed and its price removed', async () => {
      const side = await seedSide('Eingefroren');
      const placed = await withTenant(side.tenantId, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'pickup',
            channel: 'manual',
            actor: ANNAHME,
            idempotency_key: `size-${randomUUID()}`,
            items: [{ item_id: side.margherita, variant_id: side.mLarge, quantity: 1 }],
          },
          deps,
        ),
      );
      if (!placed.ok) throw new Error(`Testaufbau: ${placed.error}`);
      await withTenant(side.tenantId, (tx) =>
        renameCategorySize(tx, { ...owner, size_id: side.large, name: 'Riesig' }, deps),
      );
      await removePrice(side, side.margherita, side.large);
      const read = await withTenant(side.tenantId, (tx) => readOrderDetail(tx, placed.order_id));
      if (!read.ok) throw new Error('Testaufbau: Bestellung fehlt');
      expect(read.detail.positions[0]).toMatchObject({
        variant_name: 'groß',
        unit_price_cents: 1050,
      });
    });
  });

  describe('owner log', () => {
    it('names sizes and prices with the names they have now', async () => {
      const side = await seedSide('Protokoll');
      const party = await sizeId(side, 'Party');
      await setPrice(side, side.margherita, party, 1890, [
        { option_id: side.cheese, surcharge_cents: 250 },
      ]);
      await withTenant(side.tenantId, (tx) =>
        moveCategorySize(tx, { ...owner, size_id: party, position: 0 }, deps),
      );
      await removePrice(side, side.margherita, party);
      const read = await withTenant(side.tenantId, (tx) =>
        readOwnerLog(tx, { area: 'menu', limit: 50 }),
      );
      expect(read.brokenEventIds).toEqual([]);
      const changes = read.page.entries.map((e) => e.change);
      // Preis und Aufpreis entstehen in einer Transaktion; untereinander ist ihre Reihenfolge offen.
      expect([...changes.slice(0, 2), changes[4]]).toEqual([
        { type: 'menu_item.price_removed', item: 'Pizza Margherita (erfunden)', variant: 'Party' },
        {
          type: 'menu_category_size.moved',
          category: 'Pizza',
          size: 'Party',
          from_position: 2,
          to_position: 0,
        },
        { type: 'menu_category_size.created', category: 'Pizza', size: 'Party' },
      ]);
      expect(changes.slice(2, 4)).toEqual(
        expect.arrayContaining([
          {
            type: 'menu_option.price_changed',
            item: 'Pizza Margherita (erfunden)',
            option: 'Käse (erfunden)',
            variant: 'Party',
            from_cents: null,
            to_cents: 250,
          },
          {
            type: 'menu_item.price_changed',
            item: 'Pizza Margherita (erfunden)',
            variant: 'Party',
            from_cents: null,
            to_cents: 1890,
          },
        ]),
      );
    });
  });
});
