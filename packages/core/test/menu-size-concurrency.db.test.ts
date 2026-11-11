// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLUVO_PG_POOL_MAX'] = '4';

import {
  archiveMenuOption,
  changeMenuItemDetails,
  createMenuOption,
  removeCategorySize,
  removeMenuItemSizePrice,
  restoreMenuItem,
  restoreMenuOption,
  setMenuItemSizePrice,
  type CreateMenuOptionResult,
  type ChangeMenuItemDetailsResult,
  type MenuOptionCommandResult,
  type RestoreMenuItemResult,
  type RestoreMenuOptionResult,
  type CategorySizeCommandResult,
  type RemoveMenuItemSizePriceResult,
  type SetMenuItemSizePriceResult,
} from '@fluvo/core';
import { withTenant, type Tx } from '@fluvo/db';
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
  type SeededTenant,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Nebenlaeufigkeit der Groessen gegen echtes PostgreSQL (ADR 0054): Ein Gericht auf der Karte verliert nie seinen
// letzten Preis, auch wenn eine Groesse und ein Preis zugleich entfernt werden, und bekommt nie einen Preis in einer
// Groesse, die gerade entfernt wird. Die Reihenfolge wird ohne feste Wartezeit erzwungen: Die erste Transaktion haelt
// nach ihrem Befehl offen, bis die zweite nachweislich an einer Sperre wartet (`pg_locks`, nicht gewaehrt).

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000001';
const owner = { role: 'owner', actor: OWNER } as const;

interface Gate {
  readonly wait: Promise<void>;
  readonly open: () => void;
}

function gate(): Gate {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

interface Dish {
  readonly categoryId: string;
  readonly itemId: string;
  readonly smallVariant: string;
  readonly largeVariant: string;
  readonly small: string;
  readonly large: string;
  readonly party: string;
}

describe('size commands under concurrency', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let menuId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    menuId = await seedMenu(migrator, tenant.id);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Eine eigene Kategorie je Fall: klein und gross mit Preis, „Party“ noch ohne.
  async function dish(sortOrder: number): Promise<Dish> {
    const categoryId = await seedCategory(migrator, tenant.id, menuId, { sortOrder });
    const small = await seedCategorySize(migrator, tenant.id, categoryId, {
      name: 'klein',
      sortOrder: 0,
    });
    const large = await seedCategorySize(migrator, tenant.id, categoryId, {
      name: 'groß',
      sortOrder: 1,
    });
    const party = await seedCategorySize(migrator, tenant.id, categoryId, {
      name: 'Party',
      sortOrder: 2,
    });
    const itemId = await seedItem(migrator, tenant.id, categoryId);
    const smallVariant = await seedVariant(migrator, tenant.id, itemId, {
      name: 'klein',
      priceCents: 750,
    });
    const largeVariant = await seedVariant(migrator, tenant.id, itemId, {
      name: 'groß',
      priceCents: 1050,
    });
    return { categoryId, itemId, smallVariant, largeVariant, small, large, party };
  }

  // Wartet, bis eine Verbindung dieser Datenbank an einer Sperre haengt. Die Grenze haelt einen Fehler im Befehl davon
  // ab, den Lauf endlos zu blockieren.
  async function untilWaitingOnLock(): Promise<void> {
    for (let attempt = 0; attempt < 500; attempt += 1) {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from pg_locks
          where not granted
            and (database is null or database = (select oid from pg_database where datname = current_database()))`,
      );
      if (Number(res.rows[0]?.n ?? '0') > 0) return;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error('Testaufbau: Die zweite Transaktion wartet nicht an einer Sperre.');
  }

  // Fuehrt `command` in einer Transaktion aus und haelt sie danach offen, bis `release` geoeffnet wird.
  function held<T>(command: (tx: Tx) => Promise<T>, done: Gate, release: Gate): Promise<T> {
    return withTenant(tenant.id, async (tx) => {
      const result = await command(tx);
      done.open();
      await release.wait;
      return result;
    });
  }

  // Erst die erste Transaktion bis zum Halten, dann die zweite bis an die Sperre, dann beide abschliessen.
  async function race<A, B>(
    first: (tx: Tx) => Promise<A>,
    second: (tx: Tx) => Promise<B>,
  ): Promise<[A, B]> {
    const done = gate();
    const release = gate();
    const running = held(first, done, release);
    await done.wait;
    const waiting = withTenant(tenant.id, second);
    try {
      await untilWaitingOnLock();
    } finally {
      release.open();
    }
    return [await running, await waiting];
  }

  const removeSize = (sizeId: string) => (tx: Tx) =>
    removeCategorySize(tx, { ...owner, size_id: sizeId }, deps);
  const removePrice = (itemId: string, sizeId: string) => (tx: Tx) =>
    removeMenuItemSizePrice(tx, { ...owner, item_id: itemId, size_id: sizeId }, deps);
  const setPrice = (itemId: string, sizeId: string) => (tx: Tx) =>
    setMenuItemSizePrice(
      tx,
      { ...owner, item_id: itemId, size_id: sizeId, price_cents: 1890 },
      deps,
    );

  // Ein Extra mit Aufpreis in klein und gross; `archived`: schon entfernt.
  async function extra(d: Dish, archived = false): Promise<string> {
    const optionId = await seedOption(migrator, tenant.id, d.itemId, {
      archivedAt: archived ? '2026-10-01T00:00:00Z' : null,
    });
    for (const variantId of [d.smallVariant, d.largeVariant]) {
      await seedOptionVariantPrice(migrator, tenant.id, {
        itemId: d.itemId,
        optionId,
        variantId,
        surchargeCents: 100,
      });
    }
    return optionId;
  }

  const restoreOption = (optionId: string) => (tx: Tx) =>
    restoreMenuOption(tx, { ...owner, option_id: optionId }, deps);
  const newOption = (d: Dish) => (tx: Tx) =>
    createMenuOption(
      tx,
      {
        ...owner,
        item_id: d.itemId,
        name: 'Oliven (erfunden)',
        surcharges: [
          { variant_id: d.smallVariant, surcharge_cents: 100 },
          { variant_id: d.largeVariant, surcharge_cents: 150 },
        ],
      },
      deps,
    );

  async function archiveItem(itemId: string): Promise<void> {
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(`update menu_items set archived_at = now() where id = $1`, [itemId]),
    );
  }

  // Ein von der Karte genommenes Gericht mit seinem einzigen Preis in `groß`.
  async function archivedWithLargeOnly(d: Dish): Promise<void> {
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(`update menu_item_variants set archived_at = now() where id = $1`, [
        d.smallVariant,
      ]),
    );
    await archiveItem(d.itemId);
  }

  async function archived(itemId: string): Promise<boolean> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ archived_at: Date | null }>(
        `select archived_at from menu_items where id = $1`,
        [itemId],
      );
      return res.rows[0]?.archived_at !== null;
    });
  }

  async function categoryOf(itemId: string): Promise<string | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ category_id: string }>(
        `select category_id from menu_items where id = $1`,
        [itemId],
      );
      return res.rows[0]?.category_id;
    });
  }

  // Jede aktive Groesse des Gerichts hat fuer jedes aktive Extra einen Aufpreis.
  async function surchargesComplete(itemId: string): Promise<boolean> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n
           from menu_item_variants v
           join menu_options o on o.item_id = v.item_id and o.archived_at is null
          where v.item_id = $1 and v.archived_at is null
            and not exists (select 1 from menu_option_variant_prices p
                             where p.option_id = o.id and p.variant_id = v.id)`,
        [itemId],
      );
      return res.rows[0]?.n === '0';
    });
  }

  async function activeSizes(itemId: string): Promise<string[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ size_id: string }>(
        `select size_id from menu_item_variants where item_id = $1 and archived_at is null order by size_id`,
        [itemId],
      );
      return res.rows.map((r) => r.size_id);
    });
  }

  it('removing a size first: removing the other price of the dish is refused, one price stays', async () => {
    const d = await dish(1);
    const [size, price] = await race<CategorySizeCommandResult, RemoveMenuItemSizePriceResult>(
      removeSize(d.large),
      removePrice(d.itemId, d.small),
    );
    expect(size).toEqual({ ok: true, changed: true });
    expect(price).toEqual({ ok: false, error: 'last_price' });
    expect(await activeSizes(d.itemId)).toEqual([d.small]);
  });

  it('removing a price first: removing the other size is refused, one price stays', async () => {
    const d = await dish(2);
    const [price, size] = await race<RemoveMenuItemSizePriceResult, CategorySizeCommandResult>(
      removePrice(d.itemId, d.small),
      removeSize(d.large),
    );
    expect(price).toEqual({ ok: true, changed: true });
    expect(size).toEqual({
      ok: false,
      error: 'would_leave_item_without_price',
      item_ids: [d.itemId],
    });
    expect(await activeSizes(d.itemId)).toEqual([d.large]);
  });

  it('removing a size first: a price set in it meanwhile is refused with not_found', async () => {
    const d = await dish(3);
    const [size, price] = await race<CategorySizeCommandResult, SetMenuItemSizePriceResult>(
      removeSize(d.party),
      setPrice(d.itemId, d.party),
    );
    expect(size).toEqual({ ok: true, changed: true });
    expect(price).toEqual({ ok: false, error: 'not_found' });
    expect(await activeSizes(d.itemId)).not.toContain(d.party);
  });

  describe('extras and new size prices', () => {
    it('restoring an extra first: a new size price without its surcharge is refused', async () => {
      const d = await dish(11);
      const optionId = await extra(d, true);
      const [restored, price] = await race<RestoreMenuOptionResult, SetMenuItemSizePriceResult>(
        restoreOption(optionId),
        setPrice(d.itemId, d.party),
      );
      expect(restored).toEqual({ ok: true, changed: true });
      expect(price).toEqual({ ok: false, error: 'price_missing' });
      expect(await surchargesComplete(d.itemId)).toBe(true);
    });

    it('setting a size price first: restoring the extra without that surcharge is refused', async () => {
      const d = await dish(12);
      const optionId = await extra(d, true);
      const [price, restored] = await race<SetMenuItemSizePriceResult, RestoreMenuOptionResult>(
        setPrice(d.itemId, d.party),
        restoreOption(optionId),
      );
      expect(price).toMatchObject({ ok: true, changed: true });
      expect(restored).toEqual({ ok: false, error: 'price_missing' });
      expect(await surchargesComplete(d.itemId)).toBe(true);
    });

    it('creating an extra first: a new size price without its surcharge is refused', async () => {
      const d = await dish(13);
      const [created, price] = await race<CreateMenuOptionResult, SetMenuItemSizePriceResult>(
        newOption(d),
        setPrice(d.itemId, d.party),
      );
      expect(created.ok).toBe(true);
      expect(price).toEqual({ ok: false, error: 'price_missing' });
      expect(await surchargesComplete(d.itemId)).toBe(true);
    });

    it('setting a size price first: an extra without a surcharge for it is refused', async () => {
      const d = await dish(14);
      const [price, created] = await race<SetMenuItemSizePriceResult, CreateMenuOptionResult>(
        setPrice(d.itemId, d.party),
        newOption(d),
      );
      expect(price).toMatchObject({ ok: true, changed: true });
      expect(created).toEqual({ ok: false, error: 'price_missing' });
      expect(await surchargesComplete(d.itemId)).toBe(true);
    });

    it('archiving an extra first: a size price with its surcharge is refused with not_found', async () => {
      const d = await dish(15);
      const optionId = await extra(d);
      const [archivedOption, price] = await race<
        MenuOptionCommandResult,
        SetMenuItemSizePriceResult
      >(
        (tx) => archiveMenuOption(tx, { ...owner, option_id: optionId }, deps),
        (tx) =>
          setMenuItemSizePrice(
            tx,
            {
              ...owner,
              item_id: d.itemId,
              size_id: d.party,
              price_cents: 1890,
              surcharges: [{ option_id: optionId, surcharge_cents: 200 }],
            },
            deps,
          ),
      );
      expect(archivedOption).toEqual({ ok: true, changed: true });
      expect(price).toEqual({ ok: false, error: 'not_found' });
    });
  });

  describe('dishes taken off the menu', () => {
    it('removing the size first: restoring the dish whose only price it was is refused', async () => {
      const d = await dish(21);
      await archivedWithLargeOnly(d);
      const [size, restored] = await race<CategorySizeCommandResult, RestoreMenuItemResult>(
        removeSize(d.large),
        (tx) => restoreMenuItem(tx, { ...owner, item_id: d.itemId }, deps),
      );
      expect(size).toEqual({ ok: true, changed: true });
      expect(restored).toEqual({ ok: false, error: 'price_missing' });
      expect(await archived(d.itemId)).toBe(true);
    });

    it('restoring the dish first: removing its only size is refused', async () => {
      const d = await dish(22);
      await archivedWithLargeOnly(d);
      const [restored, size] = await race<RestoreMenuItemResult, CategorySizeCommandResult>(
        (tx) => restoreMenuItem(tx, { ...owner, item_id: d.itemId }, deps),
        removeSize(d.large),
      );
      expect(restored).toEqual({ ok: true, changed: true });
      expect(size).toEqual({
        ok: false,
        error: 'would_leave_item_without_price',
        item_ids: [d.itemId],
      });
      expect(await activeSizes(d.itemId)).toEqual([d.large]);
    });

    // Ohne Preis wechselt ein abgenommenes Gericht die Kategorie; mit einem Groessenpreis nicht in eine Kategorie ohne
    // Groessen (`sizes_differ`).
    async function withoutPrice(d: Dish): Promise<string> {
      await runAsTenant(migrator, tenant.id, () =>
        migrator.query(`update menu_item_variants set archived_at = now() where item_id = $1`, [
          d.itemId,
        ]),
      );
      await archiveItem(d.itemId);
      return seedCategory(migrator, tenant.id, menuId, { sortOrder: 90 });
    }

    const move = (itemId: string, categoryId: string) => (tx: Tx) =>
      changeMenuItemDetails(tx, { ...owner, item_id: itemId, category_id: categoryId }, deps);

    it('moving the dish first: a size price of the old category is refused', async () => {
      const d = await dish(23);
      const target = await withoutPrice(d);
      const [moved, price] = await race<ChangeMenuItemDetailsResult, SetMenuItemSizePriceResult>(
        move(d.itemId, target),
        setPrice(d.itemId, d.party),
      );
      expect(moved).toEqual({ ok: true, changed: true });
      expect(price).toEqual({ ok: false, error: 'not_found' });
      expect(await activeSizes(d.itemId)).toEqual([]);
    });

    it('setting a size price first: moving the dish is refused with sizes_differ', async () => {
      const d = await dish(24);
      const target = await withoutPrice(d);
      const [price, moved] = await race<SetMenuItemSizePriceResult, ChangeMenuItemDetailsResult>(
        setPrice(d.itemId, d.party),
        move(d.itemId, target),
      );
      expect(price).toMatchObject({ ok: true, changed: true });
      expect(moved).toEqual({ ok: false, error: 'sizes_differ' });
      expect(await categoryOf(d.itemId)).toBe(d.categoryId);
    });
  });

  it('setting a price first: removing the size afterwards takes that price along', async () => {
    const d = await dish(4);
    const [price, size] = await race<SetMenuItemSizePriceResult, CategorySizeCommandResult>(
      setPrice(d.itemId, d.party),
      removeSize(d.party),
    );
    expect(price).toMatchObject({ ok: true, changed: true });
    expect(size).toEqual({ ok: true, changed: true });
    expect(await activeSizes(d.itemId)).not.toContain(d.party);
  });
});
