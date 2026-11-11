import {
  archiveMenuItem,
  assignMenuItemPriceSize,
  readMenuMaintenance,
  readOrderingMenu,
  readOwnerLog,
  removeMenuItemSizePrice,
  restoreMenuItem,
  setMenuItemSinglePrice,
  setMenuItemSizePrice,
  type AssignMenuItemPriceSizeResult,
  type SetMenuItemSinglePriceResult,
  type SetMenuItemSizePriceResult,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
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
import type { SizeSurcharge } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Einheitspreis in eine Groesse umwandeln und ein von der Karte genommenes Gericht ohne Preis bepreisen (ADR 0054
// Nachtrag) gegen echtes PostgreSQL als `fluvo_app`: Umwandeln behaelt Zeile, Preis und Aufpreise; Bepreisen verlangt
// die Aufpreise aller aktiven Extras. Ein gesetzter Preis nimmt die aktive Zeile seiner Groesse, sonst die zuletzt
// archivierte. Nur der Inhaber; Fremdes ist `not_found` und bleibt unberuehrt. Erfundene Daten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000701';
const owner = { role: 'owner', actor: OWNER } as const;
const annahme = { role: 'annahme', actor: 'user:0a22ce00-0000-4000-8000-000000000701' } as const;

interface Side {
  readonly tenantId: string;
  readonly pizza: string;
  readonly small: string;
  readonly large: string;
  readonly drinks: string;
  readonly drinksSize: string;
}

describe('single price into a size, and pricing a dish off the menu', () => {
  let migrator: DbClient;
  let a: Side;
  let b: Side;

  async function seedSide(label: string): Promise<Side> {
    const tenant = await seedTenant(migrator, { name: `Pizzeria Preisform ${label} (erfunden)` });
    const t = tenant.id;
    const menuId = await seedMenu(migrator, t);
    const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza', sortOrder: 0 });
    const small = await seedCategorySize(migrator, t, pizza, { name: 'klein', sortOrder: 0 });
    const large = await seedCategorySize(migrator, t, pizza, { name: 'groß', sortOrder: 1 });
    const drinks = await seedCategory(migrator, t, menuId, { name: 'Getränke', sortOrder: 1 });
    const drinksSize = await seedCategorySize(migrator, t, drinks, { name: '0,5 l' });
    return { tenantId: t, pizza, small, large, drinks, drinksSize };
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedSide('A');
    b = await seedSide('B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Eine Pizza mit Einheitspreis und einem Extra mit Aufpreis.
  async function singleDish(side: Side) {
    const t = side.tenantId;
    const item = await seedItem(migrator, t, side.pizza, {
      name: `Pizza Einheit ${randomUUID().slice(0, 6)} (erfunden)`,
    });
    const variant = await seedVariant(migrator, t, item, { name: 'Standard', priceCents: 900 });
    const cheese = await seedOption(migrator, t, item, { name: 'Käse (erfunden)' });
    await seedOptionVariantPrice(migrator, t, {
      itemId: item,
      optionId: cheese,
      variantId: variant,
      surchargeCents: 120,
    });
    return { item, variant, cheese };
  }

  // Ein von der Karte genommenes Gericht ohne jeden Preis, mit einem aktiven Extra.
  async function unpricedDish(side: Side) {
    const t = side.tenantId;
    const item = await seedItem(migrator, t, side.pizza, {
      name: `Pizza Ohne Preis ${randomUUID().slice(0, 6)} (erfunden)`,
      archivedAt: '2026-11-01T10:00:00.000Z',
    });
    const cheese = await seedOption(migrator, t, item, { name: 'Käse (erfunden)' });
    return { item, cheese };
  }

  function assign(
    side: Side,
    item: string,
    size: string,
    who: typeof owner | typeof annahme = owner,
  ): Promise<AssignMenuItemPriceSizeResult> {
    return withTenant(side.tenantId, (tx) =>
      assignMenuItemPriceSize(tx, { ...who, item_id: item, size_id: size }, deps),
    );
  }

  function singlePrice(
    side: Side,
    item: string,
    cents: number,
    surcharges?: readonly SizeSurcharge[],
  ): Promise<SetMenuItemSinglePriceResult> {
    return withTenant(side.tenantId, (tx) =>
      setMenuItemSinglePrice(
        tx,
        {
          ...owner,
          item_id: item,
          price_cents: cents,
          ...(surcharges === undefined ? {} : { surcharges: [...surcharges] }),
        },
        deps,
      ),
    );
  }

  function sizePrice(
    side: Side,
    item: string,
    size: string,
    cents: number,
    surcharges?: readonly SizeSurcharge[],
  ): Promise<SetMenuItemSizePriceResult> {
    return withTenant(side.tenantId, (tx) =>
      setMenuItemSizePrice(
        tx,
        {
          ...owner,
          item_id: item,
          size_id: size,
          price_cents: cents,
          ...(surcharges === undefined ? {} : { surcharges: [...surcharges] }),
        },
        deps,
      ),
    );
  }

  function restore(side: Side, item: string) {
    return withTenant(side.tenantId, (tx) =>
      restoreMenuItem(tx, { ...owner, item_id: item }, deps),
    );
  }

  async function offered(side: Side, itemId: string) {
    const menu = await withTenant(side.tenantId, (tx) => readOrderingMenu(tx));
    return menu.categories.flatMap((c) => c.items).find((i) => i.id === itemId);
  }

  async function variantRows(side: Side, item: string) {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<{
        id: string;
        size_id: string | null;
        name: string | null;
        archived: boolean;
      }>(
        `select id, size_id, name, archived_at is not null as archived
           from menu_item_variants where item_id = $1 order by id`,
        [item],
      );
      return res.rows;
    });
  }

  async function eventsOf(side: Side, type: string, item: string) {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<{ actor: string; payload: unknown }>(
        `select actor, payload from order_events where type = $1 and payload->>'item_id' = $2
          order by occurred_at, id`,
        [type, item],
      );
      return res.rows;
    });
  }

  describe('assignMenuItemPriceSize', () => {
    it('makes the single price the price of a size, keeping row, price and surcharges', async () => {
      const d = await singleDish(a);
      expect(await assign(a, d.item, a.large)).toEqual({ ok: true, changed: true });
      const item = await offered(a, d.item);
      expect(item?.variants).toEqual([{ id: d.variant, name: 'groß', price_cents: 900 }]);
      expect(item?.options.find((o) => o.id === d.cheese)?.surcharges).toEqual([
        { variant_id: d.variant, surcharge_cents: 120 },
      ]);
      expect(await variantRows(a, d.item)).toEqual([
        { id: d.variant, size_id: a.large, name: null, archived: false },
      ]);
      expect(await eventsOf(a, 'menu_item.price_size_assigned', d.item)).toEqual([
        {
          actor: OWNER,
          payload: { item_id: d.item, variant_id: d.variant, size_from: null, size_to: a.large },
        },
      ]);
      // Wiederholt nach verlorener Antwort: Der Zielzustand besteht schon.
      expect(await assign(a, d.item, a.large)).toEqual({ ok: true, changed: false });
      expect(await eventsOf(a, 'menu_item.price_size_assigned', d.item)).toHaveLength(1);
    });

    it('takes the size over an archived price of the same size', async () => {
      const d = await singleDish(a);
      const old = await seedVariant(migrator, a.tenantId, d.item, {
        name: 'klein',
        priceCents: 700,
        archivedAt: '2026-11-01T10:00:00.000Z',
      });
      expect(await assign(a, d.item, a.small)).toEqual({ ok: true, changed: true });
      expect(await variantRows(a, d.item)).toEqual(
        expect.arrayContaining([
          { id: old, size_id: a.small, name: null, archived: true },
          { id: d.variant, size_id: a.small, name: null, archived: false },
        ]),
      );
      expect((await offered(a, d.item))?.variants).toEqual([
        { id: d.variant, name: 'klein', price_cents: 900 },
      ]);
    });

    it('refuses a size of another category, a removed size, a dish without single price and the counter', async () => {
      const d = await singleDish(a);
      expect(await assign(a, d.item, a.drinksSize)).toEqual({ ok: false, error: 'not_found' });
      const gone = await seedCategorySize(migrator, a.tenantId, a.pizza, {
        name: `Weg ${randomUUID().slice(0, 4)}`,
        archivedAt: '2026-11-01T10:00:00.000Z',
      });
      expect(await assign(a, d.item, gone)).toEqual({ ok: false, error: 'not_found' });
      expect(await assign(a, d.item, a.large, annahme)).toEqual({
        ok: false,
        error: 'forbidden',
      });
      const sized = await seedItem(migrator, a.tenantId, a.pizza, {
        name: 'Pizza Groß (erfunden)',
      });
      await seedVariant(migrator, a.tenantId, sized, { name: 'klein', priceCents: 800 });
      expect(await assign(a, sized, a.large)).toEqual({ ok: false, error: 'no_single_price' });
      expect(await variantRows(a, d.item)).toEqual([
        { id: d.variant, size_id: null, name: 'Standard', archived: false },
      ]);
    });

    it('treats a dish or a size of another restaurant as unknown', async () => {
      const mine = await singleDish(a);
      const theirs = await singleDish(b);
      expect(await assign(a, mine.item, b.large)).toEqual({ ok: false, error: 'not_found' });
      expect(await assign(a, theirs.item, a.large)).toEqual({ ok: false, error: 'not_found' });
      expect(await variantRows(b, theirs.item)).toEqual([
        { id: theirs.variant, size_id: null, name: 'Standard', archived: false },
      ]);
      expect(await variantRows(a, mine.item)).toHaveLength(1);
      expect((await variantRows(a, mine.item))[0]?.size_id).toBeNull();
    });

    it('logs the size a single price became, by its name today', async () => {
      const side = await seedSide('Protokoll');
      const d = await singleDish(side);
      await assign(side, d.item, side.large);
      const read = await withTenant(side.tenantId, (tx) =>
        readOwnerLog(tx, { area: 'menu', limit: 50 }),
      );
      expect(read.brokenEventIds).toEqual([]);
      expect(read.page.entries[0]?.change).toEqual({
        type: 'menu_item.price_size_assigned',
        item: expect.stringContaining('Pizza Einheit'),
        size: 'groß',
      });
    });
  });

  describe('pricing a dish taken off the menu', () => {
    it('asks for the surcharges of all active extras with a size price, then lets it back on', async () => {
      const d = await unpricedDish(a);
      expect(await restore(a, d.item)).toEqual({ ok: false, error: 'price_missing' });
      expect(await sizePrice(a, d.item, a.large, 1200)).toEqual({
        ok: false,
        error: 'price_missing',
      });
      const priced = await sizePrice(a, d.item, a.large, 1200, [
        { option_id: d.cheese, surcharge_cents: 150 },
      ]);
      expect(priced).toMatchObject({ ok: true, changed: true });
      expect(await restore(a, d.item)).toEqual({ ok: true, changed: true });
      expect((await offered(a, d.item))?.variants.map((v) => v.name)).toEqual(['groß']);
    });

    it('takes a single price like a new dish, then lets it back on', async () => {
      const d = await unpricedDish(a);
      expect(await singlePrice(a, d.item, 990)).toEqual({ ok: false, error: 'price_missing' });
      const priced = await singlePrice(a, d.item, 990, [
        { option_id: d.cheese, surcharge_cents: 100 },
      ]);
      if (!priced.ok) throw new Error(`Preis abgelehnt: ${priced.error}`);
      expect(priced.changed).toBe(true);
      expect(await restore(a, d.item)).toEqual({ ok: true, changed: true });
      const item = await offered(a, d.item);
      expect(item?.variants).toEqual([
        { id: priced.variantId, name: 'Standard', price_cents: 990 },
      ]);
      expect(item?.options.find((o) => o.id === d.cheese)?.surcharges).toEqual([
        { variant_id: priced.variantId, surcharge_cents: 100 },
      ]);
      expect(await eventsOf(a, 'menu_item.price_changed', d.item)).toEqual([
        {
          actor: OWNER,
          payload: { item_id: d.item, variant_id: priced.variantId, from: null, to: 990 },
        },
      ]);
      // Steht ein Preis, aendert ihn allein `updateMenuItem`.
      expect(await singlePrice(a, d.item, 990)).toEqual({ ok: false, error: 'has_price' });
    });

    it('refuses a single price next to any active price, and lets nobody but the owner price', async () => {
      const sized = await seedItem(migrator, a.tenantId, a.pizza, {
        name: 'Pizza Klein (erfunden)',
      });
      await seedVariant(migrator, a.tenantId, sized, { name: 'klein', priceCents: 800 });
      expect(await singlePrice(a, sized, 990)).toEqual({ ok: false, error: 'has_price' });
      const single = await singleDish(a);
      expect(await singlePrice(a, single.item, 1990)).toEqual({ ok: false, error: 'has_price' });
      expect(await variantRows(a, single.item)).toEqual([
        { id: single.variant, size_id: null, name: 'Standard', archived: false },
      ]);
      const d = await unpricedDish(a);
      const counter = await withTenant(a.tenantId, (tx) =>
        setMenuItemSinglePrice(tx, { ...annahme, item_id: d.item, price_cents: 990 }, deps),
      );
      expect(counter).toEqual({ ok: false, error: 'forbidden' });
    });

    it('lists the active extras of a dish off the menu for its surcharges', async () => {
      const d = await unpricedDish(a);
      const removed = await seedOption(migrator, a.tenantId, d.item, {
        name: 'Oliven (erfunden)',
        archivedAt: '2026-11-01T10:00:00.000Z',
      });
      const read = await withTenant(a.tenantId, (tx) => readMenuMaintenance(tx));
      const archived = read.archived.find((i) => i.id === d.item);
      expect(archived?.variants).toEqual([]);
      expect(archived?.options).toEqual([{ id: d.cheese, name: 'Käse (erfunden)' }]);
      expect(archived?.options?.map((o) => o.id)).not.toContain(removed);
    });

    it('treats a dish of another restaurant as unknown', async () => {
      const theirs = await unpricedDish(b);
      expect(
        await singlePrice(a, theirs.item, 990, [{ option_id: theirs.cheese, surcharge_cents: 1 }]),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(await variantRows(b, theirs.item)).toEqual([]);
    });
  });

  describe('the row a size price takes', () => {
    it('brings back the archived row archived last, never a second active one', async () => {
      const item = await seedItem(migrator, a.tenantId, a.pizza, {
        name: 'Pizza Zeilen (erfunden)',
      });
      const current = await seedVariant(migrator, a.tenantId, item, {
        name: 'klein',
        priceCents: 800,
      });
      const older = await seedVariant(migrator, a.tenantId, item, {
        name: 'groß',
        priceCents: 1000,
        archivedAt: '2026-10-01T10:00:00.000Z',
      });
      const newer = await seedVariant(migrator, a.tenantId, item, {
        name: 'groß',
        priceCents: 1100,
        archivedAt: '2026-10-20T10:00:00.000Z',
      });
      expect(await sizePrice(a, item, a.large, 1150)).toEqual({
        ok: true,
        changed: true,
        variantId: newer,
      });
      expect(await sizePrice(a, item, a.large, 1200)).toEqual({
        ok: true,
        changed: true,
        variantId: newer,
      });
      const rows = await variantRows(a, item);
      expect(rows.find((r) => r.id === older)?.archived).toBe(true);
      expect(rows.filter((r) => !r.archived).map((r) => r.id)).toEqual([current, newer].sort());
    });

    it('removes only an active price: only archived ones are no change, none is unknown', async () => {
      const item = await seedItem(migrator, a.tenantId, a.pizza, {
        name: 'Pizza Entfernen (erfunden)',
      });
      await seedVariant(migrator, a.tenantId, item, { name: 'klein', priceCents: 800 });
      await seedVariant(migrator, a.tenantId, item, {
        name: 'groß',
        priceCents: 1000,
        archivedAt: '2026-10-01T10:00:00.000Z',
      });
      const remove = (size: string) =>
        withTenant(a.tenantId, (tx) =>
          removeMenuItemSizePrice(tx, { ...owner, item_id: item, size_id: size }, deps),
        );
      expect(await remove(a.large)).toEqual({ ok: true, changed: false });
      expect(await remove(a.drinksSize)).toEqual({ ok: false, error: 'not_found' });
      await withTenant(a.tenantId, (tx) => archiveMenuItem(tx, { ...owner, item_id: item }, deps));
      expect(await remove(a.small)).toEqual({ ok: true, changed: true });
    });
  });
});
