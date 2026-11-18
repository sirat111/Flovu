// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import {
  archiveMenuItem,
  changeMenuItemDetails,
  createOffer,
  moveMenuCategory,
  removeCategorySize,
  removeMenuItemSizePrice,
  type CreateOfferResult,
} from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedCategorySize,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOfferInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Anlegen eines Angebots nebenlaeufig zu den Karten-Befehlen (ADR 0065 Punkt 2, Sperrreihenfolge Karte → Kategorien
// nach ID → Gerichte nach ID → Angebot → Eintraege) gegen echtes PostgreSQL mit zwei Verbindungen: Wer zuerst sperrt,
// gewinnt; der Spaetere sieht dessen Stand, und es entsteht kein Deadlock. Die Reihenfolge wird ohne feste Wartezeit
// erzwungen: Gewartet wird, bis genau die zweite Verbindung an einer Sperre haengt (`pg_locks`). Erfundene Daten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const owner = { role: 'owner', actor: 'user:0a11ce00-0000-4000-8000-000000000179' } as const;

interface Gate<T = void> {
  readonly wait: Promise<T>;
  readonly open: (value: T) => void;
}

function gate<T = void>(): Gate<T> {
  let open!: (value: T) => void;
  const wait = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

async function pidOf(tx: Tx): Promise<number> {
  const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  const pid = res.rows[0]?.pid;
  if (pid === undefined) throw new Error('Testaufbau: keine Verbindungs-ID');
  return Number(pid);
}

interface Shop {
  readonly tenantId: string;
  readonly menuId: string;
  // `pizza` hat die kleinere ID: Das Verschieben einer Kategorie nummeriert erst `pasta`, dann sie.
  readonly pizza: string;
  readonly pasta: string;
  readonly salads: string;
  readonly s28: string;
  readonly s32: string;
  readonly margherita: string;
  readonly penne: string;
}

describe('creating an offer while the menu changes', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedShop(): Promise<Shop> {
    const tenant = await seedTenant(migrator, { name: 'Pizzeria Wettlauf (erfunden)' });
    const t = tenant.id;
    const menuId = await seedMenu(migrator, t);
    const [pizza, pasta] = [randomUUID(), randomUUID()].sort();
    if (pizza === undefined || pasta === undefined) throw new Error('Testaufbau');
    await seedCategory(migrator, t, menuId, { id: pizza, name: 'Pizza', sortOrder: 0 });
    await seedCategory(migrator, t, menuId, { id: pasta, name: 'Pasta', sortOrder: 1 });
    const salads = await seedCategory(migrator, t, menuId, { name: 'Salate', sortOrder: 2 });
    const s28 = await seedCategorySize(migrator, t, pizza, { name: '28 cm', sortOrder: 0 });
    const s32 = await seedCategorySize(migrator, t, pizza, { name: '32 cm', sortOrder: 1 });
    const margherita = await seedItem(migrator, t, pizza, { name: 'Pizza Margherita (erfunden)' });
    await seedVariant(migrator, t, margherita, { name: '28 cm', priceCents: 950 });
    await seedVariant(migrator, t, margherita, { name: '32 cm', priceCents: 1250 });
    const penne = await seedItem(migrator, t, pasta, { name: 'Penne Testfall (erfunden)' });
    await seedVariant(migrator, t, penne, { name: 'Standard', priceCents: 890 });
    return { tenantId: t, menuId, pizza, pasta, salads, s28, s32, margherita, penne };
  }

  // Wartet, bis die Verbindung `pid` an einer Sperre haengt. Die Grenze haelt einen Fehler davon ab, den Lauf endlos
  // zu blockieren.
  async function untilWaitingOnLock(pid: number): Promise<void> {
    for (let attempt = 0; attempt < 500; attempt += 1) {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from pg_locks where not granted and pid = $1`,
        [pid],
      );
      if (Number(res.rows[0]?.n ?? '0') > 0) return;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error('Testaufbau: Die zweite Transaktion wartet nicht an einer Sperre.');
  }

  // Startet `command` auf einer eigenen Verbindung und liefert ihre Verbindungs-ID, sobald sie bekannt ist.
  function started<T>(tenantId: string, command: (tx: Tx) => Promise<T>) {
    const pid = gate<number>();
    const result = withTenant(tenantId, async (tx) => {
      pid.open(await pidOf(tx));
      return command(tx);
    });
    return { pid: pid.wait, result };
  }

  // Erst die erste Transaktion bis zum Halten, dann die zweite bis an die Sperre, dann beide abschliessen. Das Ergebnis
  // der zweiten kommt als Versprechen zurueck, damit ein Wurf darin pruefbar bleibt.
  async function race<A, B>(
    shop: Shop,
    first: (tx: Tx) => Promise<A>,
    second: (tx: Tx) => Promise<B>,
  ): Promise<[A, Promise<B>]> {
    const done = gate();
    const release = gate();
    const running = withTenant(shop.tenantId, async (tx) => {
      const result = await first(tx);
      done.open();
      await release.wait;
      return result;
    });
    // Wirft der erste Befehl, wird der Lauf sofort rot, statt auf sein Halten zu warten.
    await Promise.race([done.wait, running.then(() => undefined)]);
    const waiting = started(shop.tenantId, second);
    try {
      await untilWaitingOnLock(await waiting.pid);
    } finally {
      release.open();
    }
    // Ein Wurf der zweiten gilt als behandelt, bis der Test ihn prueft; sonst meldete Vitest ihn vorher als unbehandelt.
    waiting.result.catch(() => undefined);
    return [await running, waiting.result];
  }

  function offer(selection: CreateOfferInput['selection'], key?: string): CreateOfferInput {
    return {
      ...owner,
      name: 'Wettlauf-Angebot (erfunden)',
      price_cents: 700,
      weekdays: [1],
      order_types: ['pickup'],
      active: true,
      selection,
      ...(key === undefined ? {} : { idempotency_key: key }),
    };
  }

  const create =
    (input: CreateOfferInput) =>
    (tx: Tx): Promise<CreateOfferResult> =>
      createOffer(tx, input, deps);

  async function counts(shop: Shop): Promise<{ offers: number; events: number }> {
    return runAsTenant(migrator, shop.tenantId, async () => {
      const res = await migrator.query<{ offers: number; events: number }>(
        `select (select count(*)::int from offers) as offers,
                (select count(*)::int from order_events where type = 'menu_offer.created') as events`,
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('Testaufbau');
      return row;
    });
  }

  const listOf = (shop: Shop): CreateOfferInput['selection'] => ({
    mode: 'items',
    items: [
      { item_id: shop.margherita, size_id: shop.s32 },
      { item_id: shop.penne, size_id: null },
    ],
  });

  it('moving a category and creating a list offer over two categories at once ends without a deadlock', async () => {
    const shop = await seedShop();
    const held = gate();
    const go = gate();
    // Wie mitten im Verschieben einer Kategorie: Karte gesperrt, die hintere Kategorie schon umnummeriert.
    const reorder = withTenant(shop.tenantId, async (tx) => {
      await tx.execute(sql`select id from menus where id = ${shop.menuId} for update`);
      await tx.execute(
        sql`update menu_categories set sort_order = sort_order where id = ${shop.pasta}`,
      );
      held.open();
      await go.wait;
      return moveMenuCategory(tx, { ...owner, category_id: shop.pizza, position: 1 }, deps);
    });
    await held.wait;
    const creating = started(shop.tenantId, create(offer(listOf(shop))));
    try {
      await untilWaitingOnLock(await creating.pid);
    } finally {
      go.open();
    }
    expect(await reorder).toEqual({ ok: true, changed: true });
    expect(await creating.result).toMatchObject({ ok: true });
  });

  describe('removing a size against a category offer in it', () => {
    const inSize = (shop: Shop): CreateOfferInput['selection'] => ({
      mode: 'category',
      category_id: shop.pizza,
      size_id: shop.s32,
      excluded_item_ids: [],
    });
    const removeSize = (shop: Shop) => (tx: Tx) =>
      removeCategorySize(tx, { ...owner, size_id: shop.s32 }, deps);

    it('size removed first: the offer finds it no more', async () => {
      const shop = await seedShop();
      const [removed, created] = await race(shop, removeSize(shop), create(offer(inSize(shop))));
      expect(removed).toEqual({ ok: true, changed: true });
      expect(await created).toEqual({ ok: false, error: 'not_found' });
      expect((await counts(shop)).offers).toBe(0);
    });

    it('offer first: removing waits and the offer stands', async () => {
      const shop = await seedShop();
      const [created, removed] = await race(shop, create(offer(inSize(shop))), removeSize(shop));
      expect(created).toMatchObject({ ok: true });
      expect(await removed).toEqual({ ok: true, changed: true });
      expect((await counts(shop)).offers).toBe(1);
    });
  });

  describe('removing the price of a size against a list offer with it', () => {
    const removePrice = (shop: Shop) => (tx: Tx) =>
      removeMenuItemSizePrice(tx, { ...owner, item_id: shop.margherita, size_id: shop.s32 }, deps);

    it('price removed first: the offer names a size without price', async () => {
      const shop = await seedShop();
      const [removed, created] = await race(shop, removePrice(shop), create(offer(listOf(shop))));
      expect(removed).toEqual({ ok: true, changed: true });
      expect(await created).toEqual({
        ok: false,
        error: 'size_not_priced',
        item_ids: [shop.margherita],
      });
    });

    it('offer first: removing the price waits and the offer stands', async () => {
      const shop = await seedShop();
      const [created, removed] = await race(shop, create(offer(listOf(shop))), removePrice(shop));
      expect(created).toMatchObject({ ok: true });
      expect(await removed).toEqual({ ok: true, changed: true });
    });
  });

  describe('moving a dish to another category', () => {
    const movePenne = (shop: Shop) => (tx: Tx) =>
      changeMenuItemDetails(
        tx,
        { ...owner, item_id: shop.penne, category_id: shop.salads, dropped_variant_ids: [] },
        deps,
      );

    it('against a list offer: the category changed between reading and locking, the dish counts as unknown', async () => {
      const shop = await seedShop();
      const [moved, created] = await race(
        shop,
        movePenne(shop),
        create(offer({ mode: 'items', items: [{ item_id: shop.penne, size_id: null }] })),
      );
      expect(moved).toEqual({ ok: true, changed: true });
      expect(await created).toEqual({ ok: false, error: 'not_found' });
    });

    it('against a category offer with the dish as exception: the exception lies outside', async () => {
      const shop = await seedShop();
      const [moved, created] = await race(
        shop,
        movePenne(shop),
        create(
          offer({
            mode: 'category',
            category_id: shop.pasta,
            size_id: null,
            excluded_item_ids: [shop.penne],
          }),
        ),
      );
      expect(moved).toEqual({ ok: true, changed: true });
      expect(await created).toEqual({
        ok: false,
        error: 'exclude_outside_category',
        item_ids: [shop.penne],
      });
    });
  });

  describe('taking a dish off the menu against a list offer with it', () => {
    const archive = (shop: Shop) => (tx: Tx) =>
      archiveMenuItem(tx, { ...owner, item_id: shop.margherita }, deps);

    it('taken off first: the offer finds the dish no more', async () => {
      const shop = await seedShop();
      const [archived, created] = await race(shop, archive(shop), create(offer(listOf(shop))));
      expect(archived).toEqual({ ok: true, changed: true });
      expect(await created).toEqual({ ok: false, error: 'not_found' });
    });

    it('offer first: taking off waits and the offer stands', async () => {
      const shop = await seedShop();
      const [created, archived] = await race(shop, create(offer(listOf(shop))), archive(shop));
      expect(created).toMatchObject({ ok: true });
      expect(await archived).toEqual({ ok: true, changed: true });
    });
  });

  it('two creations with the same key at once leave one offer and one event; the second throws', async () => {
    const shop = await seedShop();
    const input = offer(listOf(shop), `offer-${randomUUID()}`);
    const [first, second] = await race(shop, create(input), create(input));
    expect(first).toMatchObject({ ok: true });
    // Wie bei `createMenuItem`: Der Spaetere trifft den Unique-Index des Schluessels, und nur der Wurf rollt sein schon
    // geschriebenes Angebot zurueck. Die Route behandelt den Wurf als wiederholbar; die Wiederholung liefert das erste.
    await expect(second).rejects.toThrow(/createOffer/);
    expect(await counts(shop)).toEqual({ offers: 1, events: 1 });
    expect(await withTenant(shop.tenantId, create(input))).toEqual(first);
  });
});
