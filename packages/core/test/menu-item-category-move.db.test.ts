import {
  archiveMenuItem,
  changeMenuItemDetails,
  createOrder,
  readOrderDetail,
  readOrderingMenu,
  readOwnerLog,
  setMenuItemSizePrice,
  type ChangeMenuItemDetailsResult,
} from '@fluvo/core';
import { appendOrderEvent, withTenant } from '@fluvo/db';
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
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Umhaengen eines Gerichts mit Groessenpreisen in eine andere Kategorie (ADR 0054 Nachtrag) gegen echtes PostgreSQL als
// `fluvo_app`: Gleichnamige Groessen (ohne Gross/klein) nehmen ihren Preis mit, Varianten-ID und Aufpreise bleiben.
// Ein Preis ohne Gegenstueck faellt nur weg, wenn die Eingabe genau ihn bestaetigt. Ein Gericht auf der Karte bleibt nie
// ohne Preis; Bestellungen bleiben unveraendert. Karte und Bestellung nehmen nur Groessen der eigenen Kategorie an.
// Fremdes ist `not_found`. Erfundene Daten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000601';
const ANNAHME = 'user:0a22ce00-0000-4000-8000-000000000601';
const owner = { role: 'owner', actor: OWNER } as const;

interface Side {
  readonly tenantId: string;
  readonly menuId: string;
  readonly pizza: string;
  // Gross und KLEIN, in anderer Reihenfolge und Schreibweise als bei der Pizza.
  readonly pasta: string;
  readonly pastaLarge: string;
  readonly pastaSmall: string;
  // Nur „klein“: „groß“ hat dort kein Gegenstueck.
  readonly calzone: string;
  readonly calzoneSmall: string;
  // Ganz ohne Groessen.
  readonly drinks: string;
  readonly cola: string;
}

interface Dish {
  readonly item: string;
  readonly small: string;
  readonly large: string;
  readonly cheese: string;
}

describe('moving a dish with size prices', () => {
  let migrator: DbClient;
  let a: Side;
  let b: Side;

  async function seedSide(label: string): Promise<Side> {
    const tenant = await seedTenant(migrator, { name: `Pizzeria Umhängen ${label} (erfunden)` });
    const t = tenant.id;
    await seedAlwaysOpen(migrator, t);
    const menuId = await seedMenu(migrator, t);
    const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza', sortOrder: 0 });
    await seedCategorySize(migrator, t, pizza, { name: 'klein', sortOrder: 0 });
    await seedCategorySize(migrator, t, pizza, { name: 'groß', sortOrder: 1 });
    const pasta = await seedCategory(migrator, t, menuId, { name: 'Pasta', sortOrder: 1 });
    const pastaLarge = await seedCategorySize(migrator, t, pasta, { name: 'Groß', sortOrder: 0 });
    const pastaSmall = await seedCategorySize(migrator, t, pasta, { name: 'KLEIN', sortOrder: 1 });
    await seedCategorySize(migrator, t, pasta, { name: 'Familie', sortOrder: 2 });
    const calzone = await seedCategory(migrator, t, menuId, { name: 'Calzone', sortOrder: 2 });
    const calzoneSmall = await seedCategorySize(migrator, t, calzone, { name: 'klein' });
    const drinks = await seedCategory(migrator, t, menuId, { name: 'Getränke', sortOrder: 3 });
    const cola = await seedItem(migrator, t, drinks, { name: 'Cola (erfunden)' });
    await seedVariant(migrator, t, cola, { name: 'Standard', priceCents: 250 });
    return {
      tenantId: t,
      menuId,
      pizza,
      pasta,
      pastaLarge,
      pastaSmall,
      calzone,
      calzoneSmall,
      drinks,
      cola,
    };
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedSide('A');
    b = await seedSide('B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Eine Pizza mit klein und groß und einem Extra mit Aufpreis je Groesse.
  async function dish(side: Side): Promise<Dish> {
    const t = side.tenantId;
    const item = await seedItem(migrator, t, side.pizza, {
      name: `Pizza Umzug ${randomUUID().slice(0, 6)} (erfunden)`,
    });
    const small = await seedVariant(migrator, t, item, { name: 'klein', priceCents: 750 });
    const large = await seedVariant(migrator, t, item, { name: 'groß', priceCents: 1050 });
    const cheese = await seedOption(migrator, t, item, { name: 'Käse (erfunden)' });
    for (const [variantId, cents] of [
      [small, 100],
      [large, 150],
    ] as const) {
      await seedOptionVariantPrice(migrator, t, {
        itemId: item,
        optionId: cheese,
        variantId,
        surchargeCents: cents,
      });
    }
    return { item, small, large, cheese };
  }

  function move(
    side: Side,
    item: string,
    category: string,
    dropped?: readonly string[],
  ): Promise<ChangeMenuItemDetailsResult> {
    return withTenant(side.tenantId, (tx) =>
      changeMenuItemDetails(
        tx,
        {
          ...owner,
          item_id: item,
          category_id: category,
          ...(dropped === undefined ? {} : { dropped_variant_ids: [...dropped] }),
        },
        deps,
      ),
    );
  }

  async function offered(side: Side, itemId: string) {
    const menu = await withTenant(side.tenantId, (tx) => readOrderingMenu(tx));
    const category = menu.categories.find((c) => c.items.some((i) => i.id === itemId));
    const item = category?.items.find((i) => i.id === itemId);
    return { category: category?.id, item };
  }

  async function variantRows(side: Side, item: string) {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<{
        id: string;
        size_id: string | null;
        archived: boolean;
        price_cents: number;
      }>(
        `select id, size_id, archived_at is not null as archived, price_cents
           from menu_item_variants where item_id = $1 order by id`,
        [item],
      );
      return res.rows;
    });
  }

  async function categoryOf(side: Side, item: string): Promise<string | undefined> {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<{ category_id: string }>(
        `select category_id from menu_items where id = $1`,
        [item],
      );
      return res.rows[0]?.category_id;
    });
  }

  async function detailsEvents(side: Side, item: string) {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<{ payload: unknown }>(
        `select payload from order_events
          where type = 'menu_item.details_changed' and payload->>'item_id' = $1
          order by occurred_at, id`,
        [item],
      );
      return res.rows.map((r) => r.payload);
    });
  }

  async function archive(side: Side, item: string) {
    const result = await withTenant(side.tenantId, (tx) =>
      archiveMenuItem(tx, { ...owner, item_id: item }, deps),
    );
    if (!result.ok) throw new Error(`Testaufbau: ${result.error}`);
  }

  const byId = (x: { variant_id: string }, y: { variant_id: string }) =>
    x.variant_id < y.variant_id ? -1 : x.variant_id > y.variant_id ? 1 : 0;

  it('takes prices along whose size has a namesake, keeping the variant and its surcharges', async () => {
    const d = await dish(a);
    const before = await variantRows(a, d.item);
    expect(await move(a, d.item, a.pasta)).toEqual({ ok: true, changed: true });

    const { category, item } = await offered(a, d.item);
    expect(category).toBe(a.pasta);
    // In der Reihenfolge und mit den Namen der neuen Kategorie.
    expect(item?.variants).toEqual([
      { id: d.large, name: 'Groß', price_cents: 1050 },
      { id: d.small, name: 'KLEIN', price_cents: 750 },
    ]);
    expect(item?.options.find((o) => o.id === d.cheese)?.surcharges).toEqual(
      expect.arrayContaining([
        { variant_id: d.small, surcharge_cents: 100 },
        { variant_id: d.large, surcharge_cents: 150 },
      ]),
    );
    expect((await variantRows(a, d.item)).map((v) => v.id)).toEqual(before.map((v) => v.id));

    const sizeOf = new Map(before.map((v) => [v.id, v.size_id]));
    expect(await detailsEvents(a, d.item)).toEqual([
      {
        item_id: d.item,
        name_changed: false,
        item_number_changed: false,
        category_changed: true,
        category_from: a.pizza,
        category_to: a.pasta,
        variants_moved: [
          { variant_id: d.small, size_from: sizeOf.get(d.small), size_to: a.pastaSmall },
          { variant_id: d.large, size_from: sizeOf.get(d.large), size_to: a.pastaLarge },
        ].sort(byId),
        variants_archived: [],
      },
    ]);
  });

  it('drops a price without namesake only when exactly it is confirmed', async () => {
    const d = await dish(a);
    // Die Ablehnung nennt, was wegfiele: Der Client fragt genau das nach, ohne die Namen selbst abzugleichen.
    const stale = { ok: false, error: 'confirmation_stale', dropped_variant_ids: [d.large] };
    expect(await move(a, d.item, a.calzone)).toEqual(stale);
    expect(await move(a, d.item, a.calzone, [d.small])).toEqual(stale);
    expect(await move(a, d.item, a.calzone, [d.small, d.large])).toEqual(stale);
    expect(await categoryOf(a, d.item)).toBe(a.pizza);
    expect(await detailsEvents(a, d.item)).toEqual([]);

    expect(await move(a, d.item, a.calzone, [d.large.toUpperCase()])).toEqual({
      ok: true,
      changed: true,
    });
    const { category, item } = await offered(a, d.item);
    expect(category).toBe(a.calzone);
    expect(item?.variants).toEqual([{ id: d.small, name: 'klein', price_cents: 750 }]);
    // Der weggefallene Preis bleibt archiviert an seiner alten Groesse.
    const large = (await variantRows(a, d.item)).find((v) => v.id === d.large);
    expect(large).toMatchObject({ archived: true, price_cents: 1050 });
    expect(large?.size_id).not.toBe(a.calzoneSmall);
    expect(await detailsEvents(a, d.item)).toEqual([
      expect.objectContaining({
        category_to: a.calzone,
        variants_moved: [expect.objectContaining({ variant_id: d.small, size_to: a.calzoneSmall })],
        variants_archived: [d.large],
      }),
    ]);
  });

  it('refuses a category without any size with sizes_differ, also for a dish off the menu', async () => {
    const d = await dish(a);
    expect(await move(a, d.item, a.drinks, [d.small, d.large])).toEqual({
      ok: false,
      error: 'sizes_differ',
    });
    await archive(a, d.item);
    expect(await move(a, d.item, a.drinks, [d.small, d.large])).toEqual({
      ok: false,
      error: 'sizes_differ',
    });
    expect(await categoryOf(a, d.item)).toBe(a.pizza);
  });

  it('never leaves a dish on the menu without a price; one off the menu may lose them all', async () => {
    const d = await dish(a);
    const salad = await seedCategory(migrator, a.tenantId, a.menuId, { name: 'Salat' });
    await seedCategorySize(migrator, a.tenantId, salad, { name: 'Schale' });
    expect(await move(a, d.item, salad, [d.small, d.large])).toEqual({
      ok: false,
      error: 'last_price',
    });
    await archive(a, d.item);
    expect(await move(a, d.item, salad, [d.small, d.large])).toEqual({ ok: true, changed: true });
    expect((await variantRows(a, d.item)).every((v) => v.archived)).toBe(true);
    expect(await categoryOf(a, d.item)).toBe(salad);
  });

  it('moves a single price as before, and finds nothing to confirm there', async () => {
    const side = await seedSide('Einheitspreis');
    expect(await move(side, side.cola, side.pizza, [randomUUID()])).toEqual({
      ok: false,
      error: 'confirmation_stale',
      dropped_variant_ids: [],
    });
    expect(await move(side, side.cola, side.pizza)).toEqual({ ok: true, changed: true });
    expect(await detailsEvents(side, side.cola)).toEqual([
      expect.objectContaining({
        category_to: side.pizza,
        variants_moved: [],
        variants_archived: [],
      }),
    ]);
    expect((await offered(side, side.cola)).item?.variants.map((v) => v.name)).toEqual([
      'Standard',
    ]);
  });

  it('goes there and back: a dropped price returns as the same row', async () => {
    const d = await dish(a);
    await move(a, d.item, a.calzone, [d.large]);
    expect(await move(a, d.item, a.pizza)).toEqual({ ok: true, changed: true });
    const pizzaLarge = (await variantRows(a, d.item)).find((v) => v.id === d.large)?.size_id;
    if (pizzaLarge === undefined || pizzaLarge === null) throw new Error('Testaufbau');
    const price = await withTenant(a.tenantId, (tx) =>
      setMenuItemSizePrice(
        tx,
        { ...owner, item_id: d.item, size_id: pizzaLarge, price_cents: 1100 },
        deps,
      ),
    );
    expect(price).toEqual({ ok: true, changed: true, variantId: d.large });
    const { item } = await offered(a, d.item);
    expect(item?.variants).toEqual([
      { id: d.small, name: 'klein', price_cents: 750 },
      { id: d.large, name: 'groß', price_cents: 1100 },
    ]);
    expect(item?.options.find((o) => o.id === d.cheese)?.surcharges).toEqual(
      expect.arrayContaining([{ variant_id: d.large, surcharge_cents: 150 }]),
    );
  });

  it('leaves orders placed earlier unchanged, and a draft with the old variant still orders', async () => {
    const d = await dish(a);
    const order = (variantId: string) =>
      withTenant(a.tenantId, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'pickup',
            channel: 'manual',
            actor: ANNAHME,
            idempotency_key: `move-${randomUUID()}`,
            items: [{ item_id: d.item, variant_id: variantId, quantity: 1 }],
          },
          deps,
        ),
      );
    const placed = await order(d.small);
    if (!placed.ok) throw new Error(`Testaufbau: ${placed.error}`);
    const frozen = () =>
      runAsTenant(migrator, a.tenantId, async () => {
        const res = await migrator.query(
          `select * from order_items where order_id = $1 order by id`,
          [placed.order_id],
        );
        return JSON.stringify(res.rows);
      });
    const before = await frozen();

    expect(await move(a, d.item, a.pasta)).toEqual({ ok: true, changed: true });
    expect(await frozen()).toBe(before);

    const again = await order(d.small);
    if (!again.ok) throw new Error(`Bestellung abgelehnt: ${again.error}`);
    const read = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, again.order_id));
    if (!read.ok) throw new Error('Testaufbau: Bestellung fehlt');
    expect(read.detail.positions[0]).toMatchObject({
      variant_name: 'KLEIN',
      unit_price_cents: 750,
    });
  });

  it('offers and orders no price in a size of another category', async () => {
    const t = a.tenantId;
    const item = await seedItem(migrator, t, a.pizza, { name: 'Pizza Falsch (erfunden)' });
    const variant = randomUUID();
    await runAsTenant(migrator, t, () =>
      migrator.query(
        `insert into menu_item_variants (id, tenant_id, item_id, size_id, name, price_cents)
         values ($1, $2, $3, $4, null, 900)`,
        [variant, t, item, a.calzoneSmall],
      ),
    );
    expect((await offered(a, item)).item).toBeUndefined();
    const placed = await withTenant(t, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `foreign-size-${randomUUID()}`,
          items: [{ item_id: item, variant_id: variant, quantity: 1 }],
        },
        deps,
      ),
    );
    expect(placed).toEqual({ ok: false, error: 'not_found' });
  });

  it('logs the sizes that fell away by their name, and reads an older move', async () => {
    const side = await seedSide('Protokoll');
    const d = await dish(side);
    await withTenant(side.tenantId, (tx) =>
      appendOrderEvent(tx, {
        type: 'menu_item.details_changed',
        actor: OWNER,
        payload: {
          item_id: d.item,
          name_changed: false,
          item_number_changed: false,
          category_changed: true,
          category_from: side.drinks,
          category_to: side.pizza,
        },
      }),
    );
    await move(side, d.item, side.calzone, [d.large]);
    const read = await withTenant(side.tenantId, (tx) =>
      readOwnerLog(tx, { area: 'menu', limit: 50 }),
    );
    expect(read.brokenEventIds).toEqual([]);
    const moves = read.page.entries
      .map((e) => e.change)
      .filter((c) => c.type === 'menu_item.details_changed');
    expect(moves).toEqual([
      expect.objectContaining({ category_changed: true, dropped_sizes: ['groß'] }),
      expect.not.objectContaining({ dropped_sizes: expect.anything() }),
    ]);
    expect(JSON.stringify(await detailsEvents(side, d.item))).not.toContain('groß');
  });

  // Eine Wiederholung nach verlorener Antwort trifft die schon gewechselte Kategorie: Ihre Liste nennt nichts oder nur
  // schon Weggefallenes, das ist der Zielzustand. Ein noch aktiver Preis in der Liste wäre ein Widerspruch.
  it('answers a repeated move as done, and refuses an active price to drop in the same category', async () => {
    const d = await dish(a);
    expect(await move(a, d.item, a.pizza, [d.large])).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(await move(a, d.item, a.pizza, [])).toEqual({ ok: true, changed: false });
    expect((await variantRows(a, d.item)).every((v) => !v.archived)).toBe(true);

    expect(await move(a, d.item, a.calzone, [d.large])).toEqual({ ok: true, changed: true });
    expect(await move(a, d.item, a.calzone, [d.large])).toEqual({ ok: true, changed: false });
    expect(await move(a, d.item, a.calzone, [d.small])).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(await detailsEvents(a, d.item)).toHaveLength(1);
  });

  it('treats a dish or a category of another restaurant as unknown', async () => {
    const mine = await dish(a);
    const theirs = await dish(b);
    expect(await move(a, mine.item, b.pasta)).toEqual({ ok: false, error: 'not_found' });
    expect(await move(a, theirs.item, a.pasta)).toEqual({ ok: false, error: 'not_found' });
    expect(await categoryOf(a, mine.item)).toBe(a.pizza);
    expect(await categoryOf(b, theirs.item)).toBe(b.pizza);
    expect((await variantRows(b, theirs.item)).every((v) => !v.archived)).toBe(true);
  });
});
