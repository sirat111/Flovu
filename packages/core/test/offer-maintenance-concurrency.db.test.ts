// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import {
  archiveMenuItem,
  archiveOffer,
  changeMenuItemDetails,
  createOrder,
  moveMenuCategory,
  removeCategorySize,
  setOfferActive,
  updateOffer,
  type UpdateOfferResult,
} from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  type DbClient,
} from '@fluvo/db/testing';
import type { UpdateOfferInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOCK_WAIT_LIMIT_MS, untilWaitingOnLock } from './helpers/lock-wait.js';
import { fixedDeps } from './helpers/clock.js';
import {
  createdOffer,
  favouritesInput,
  OFFER_CHANGED_AT,
  offerOwner,
  pizzaDayInput,
  seedOfferShop,
  type OfferShop,
} from './helpers/offer-shop.js';

// Angebotspflege nebenlaeufig (ADR 0065 Punkt 2, Sperrreihenfolge Karte → Kategorien nach ID → Gerichte nach ID →
// Angebot → Eintraege; Ein-/Ausschalten und Entfernen sperren nur das Angebot) gegen echtes PostgreSQL mit zwei
// Verbindungen: Wer zuerst sperrt, gewinnt; der Spaetere sieht dessen Stand, es entsteht kein doppelter oder
// ueberlappender Eintrag und kein Deadlock. Die Reihenfolge wird ohne feste Wartezeit erzwungen: Gewartet wird, bis die
// zweite Verbindung an einer Sperre haengt (`pg_locks`), bei der Bestellung an genau der der Pflege
// (`pg_blocking_pids`). Erfundene Daten.

const deps = fixedDeps(OFFER_CHANGED_AT);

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

describe('maintaining an offer while others change it or the menu', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // `pizza` mit der kleineren ID: Das Verschieben einer Kategorie nummeriert erst `pasta`, dann sie.
  async function seedShop(): Promise<OfferShop> {
    const [pizza, pasta] = [randomUUID(), randomUUID()].sort();
    if (pizza === undefined || pasta === undefined) throw new Error('Testaufbau');
    return seedOfferShop(migrator, 'Wettlauf', { pizza, pasta });
  }

  function started<T>(tenantId: string, command: (tx: Tx) => Promise<T>) {
    const pid = gate<number>();
    const result = withTenant(tenantId, async (tx) => {
      pid.open(await pidOf(tx));
      return command(tx);
    });
    return { pid: pid.wait, result };
  }

  // Erst die erste Transaktion bis zum Halten, dann die zweite bis an die Sperre, dann beide abschliessen.
  async function race<A, B>(
    shop: OfferShop,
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
    await Promise.race([done.wait, running.then(() => undefined)]);
    const waiting = started(shop.tenantId, second);
    try {
      await untilWaitingOnLock(migrator, await waiting.pid, 'der zweite Befehl');
    } finally {
      release.open();
    }
    waiting.result.catch(() => undefined);
    return [await running, waiting.result];
  }

  type Patch = Omit<UpdateOfferInput, 'role' | 'actor' | 'offer_id' | 'idempotency_key'>;

  const update =
    (offerId: string, patch: Patch) =>
    (tx: Tx): Promise<UpdateOfferResult> =>
      updateOffer(
        tx,
        {
          ...offerOwner,
          offer_id: offerId,
          ...patch,
          idempotency_key: `offer-update-${randomUUID()}`,
        },
        deps,
      );

  const archive = (offerId: string) => (tx: Tx) =>
    archiveOffer(tx, { ...offerOwner, offer_id: offerId }, deps);

  async function activeEntries(
    shop: OfferShop,
    offerId: string,
  ): Promise<{ item_id: string; size_id: string | null }[]> {
    return runAsTenant(migrator, shop.tenantId, async () => {
      const res = await migrator.query<{ item_id: string; size_id: string | null }>(
        `select item_id, size_id from offer_items
          where offer_id = $1 and archived_at is null order by item_id, size_id nulls first`,
        [offerId],
      );
      return res.rows;
    });
  }

  async function updateEvents(shop: OfferShop): Promise<number> {
    return runAsTenant(migrator, shop.tenantId, async () => {
      const res = await migrator.query<{ n: number }>(
        `select count(*)::int as n from order_events where type = 'menu_offer.updated'`,
      );
      return res.rows[0]?.n ?? 0;
    });
  }

  describe('two changes of the same offer at once', () => {
    it('with the same addition leave one active entry; the later one finds it there', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, favouritesInput(shop));
      const patch: Patch = { add_items: [{ item_id: shop.funghi, size_id: shop.s28 }] };
      const [first, second] = await race(shop, update(offerId, patch), update(offerId, patch));
      expect(first).toEqual({ ok: true, changed: true });
      expect(await second).toEqual({
        ok: false,
        error: 'item_duplicate',
        item_ids: [shop.funghi],
      });
      expect((await activeEntries(shop, offerId)).filter((e) => e.item_id === shop.funghi)).toEqual(
        [{ item_id: shop.funghi, size_id: shop.s28 }],
      );
      expect(await updateEvents(shop)).toBe(1);
    });

    it('with every size and one size of a dish leave no overlap', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, favouritesInput(shop));
      const [first, second] = await race(
        shop,
        update(offerId, { add_items: [{ item_id: shop.funghi, size_id: null }] }),
        update(offerId, { add_items: [{ item_id: shop.funghi, size_id: shop.s28 }] }),
      );
      expect(first).toEqual({ ok: true, changed: true });
      expect(await second).toEqual({
        ok: false,
        error: 'overlapping_sizes',
        item_ids: [shop.funghi],
      });
      expect((await activeEntries(shop, offerId)).filter((e) => e.item_id === shop.funghi)).toEqual(
        [{ item_id: shop.funghi, size_id: null }],
      );
    });

    it('taking back the last two dishes one each leaves the list with one', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, favouritesInput(shop));
      const [first, second] = await race(
        shop,
        update(offerId, { remove_items: [{ item_id: shop.cola, size_id: null }] }),
        update(offerId, {
          remove_items: [{ item_id: shop.margherita, size_id: shop.s28 }],
        }),
      );
      expect(first).toEqual({ ok: true, changed: true });
      expect(await second).toEqual({ ok: false, error: 'no_items' });
      expect(await activeEntries(shop, offerId)).toEqual([
        { item_id: shop.margherita, size_id: shop.s28 },
      ]);
    });
  });

  describe('changing against removing the offer', () => {
    it('removed first: the change finds the offer no more', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const [archived, changed] = await race(
        shop,
        archive(offerId),
        update(offerId, { price_cents: 650, add_excluded_item_ids: [shop.funghi] }),
      );
      expect(archived).toEqual({ ok: true, changed: true });
      expect(await changed).toEqual({ ok: false, error: 'not_found' });
      expect(await updateEvents(shop)).toBe(0);
    });

    it('change first: removing waits and removes the changed offer', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const [changed, archived] = await race(
        shop,
        update(offerId, { price_cents: 650, add_excluded_item_ids: [shop.funghi] }),
        archive(offerId),
      );
      expect(changed).toEqual({ ok: true, changed: true });
      expect(await archived).toEqual({ ok: true, changed: true });
    });

    it('switching off first: the change waits and changes the switched-off offer', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const [switched, changed] = await race(
        shop,
        (tx) => setOfferActive(tx, { ...offerOwner, offer_id: offerId, active: false }, deps),
        update(offerId, { add_excluded_item_ids: [shop.funghi] }),
      );
      expect(switched).toEqual({ ok: true, changed: true });
      expect(await changed).toEqual({ ok: true, changed: true });
      expect(await activeEntries(shop, offerId)).toEqual(
        [
          { item_id: shop.salami, size_id: null },
          { item_id: shop.funghi, size_id: null },
        ].sort((x, y) => (x.item_id < y.item_id ? -1 : 1)),
      );
    });

    it('removed first: switching off waits and finds the offer no more', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const [archived, switched] = await race(shop, archive(offerId), (tx) =>
        setOfferActive(tx, { ...offerOwner, offer_id: offerId, active: false }, deps),
      );
      expect(archived).toEqual({ ok: true, changed: true });
      expect(await switched).toEqual({ ok: false, error: 'not_found' });
    });

    it('change first: switching off waits for it', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const [changed, switched] = await race(
        shop,
        update(offerId, { add_excluded_item_ids: [shop.funghi] }),
        (tx) => setOfferActive(tx, { ...offerOwner, offer_id: offerId, active: false }, deps),
      );
      expect(changed).toEqual({ ok: true, changed: true });
      expect(await switched).toEqual({ ok: true, changed: true });
    });
  });

  describe('adding a dish against taking it off the menu', () => {
    const takeOff = (shop: OfferShop) => (tx: Tx) =>
      archiveMenuItem(tx, { ...offerOwner, item_id: shop.funghi }, deps);

    it('taken off first: the change finds the dish no more', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, favouritesInput(shop));
      const [takenOff, changed] = await race(
        shop,
        takeOff(shop),
        update(offerId, { add_items: [{ item_id: shop.funghi, size_id: shop.s28 }] }),
      );
      expect(takenOff).toEqual({ ok: true, changed: true });
      expect(await changed).toEqual({ ok: false, error: 'not_found' });
      expect((await activeEntries(shop, offerId)).filter((e) => e.item_id === shop.funghi)).toEqual(
        [],
      );
    });

    it('change first: taking off waits and the entry stands', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const [changed, takenOff] = await race(
        shop,
        update(offerId, { add_excluded_item_ids: [shop.funghi] }),
        takeOff(shop),
      );
      expect(changed).toEqual({ ok: true, changed: true });
      expect(await takenOff).toEqual({ ok: true, changed: true });
      expect((await activeEntries(shop, offerId)).filter((e) => e.item_id === shop.funghi)).toEqual(
        [{ item_id: shop.funghi, size_id: null }],
      );
    });
  });

  // Montag 2026-11-16, 12:00 in Europe/Berlin: der Angebotstag des „Pizzatags“.
  const order = (shop: OfferShop) => (tx: Tx) =>
    createOrder(
      tx,
      {
        order_type: 'pickup',
        channel: 'manual',
        actor: offerOwner.actor,
        idempotency_key: `order-${randomUUID()}`,
        items: [{ item_id: shop.margherita, variant_id: shop.margherita28, quantity: 1 }],
      },
      fixedDeps(new Date('2026-11-16T11:00:00.000Z')),
    );

  async function orderLines(
    shop: OfferShop,
    result: Awaited<ReturnType<ReturnType<typeof order>>>,
  ): Promise<{ unit_price_cents: number; offer_id: string | null }[]> {
    if (!result.ok) throw new Error(`test: order not created (${result.error})`);
    return runAsTenant(migrator, shop.tenantId, async () => {
      const res = await migrator.query<{ unit_price_cents: number; offer_id: string | null }>(
        `select unit_price_cents::int as unit_price_cents, offer_id from order_items where order_id = $1`,
        [result.order_id],
      );
      return res.rows;
    });
  }

  // Haelt die Pflege offen (geschrieben, nicht committet) und bestellt waehrenddessen. Geliefert wird, ob die Bestellung
  // an einer Sperre wartete, das Ergebnis der Pflege und die Zeilen der Bestellung.
  async function orderWhileHeld<T>(shop: OfferShop, maintain: (tx: Tx) => Promise<T>) {
    const held = gate();
    const release = gate();
    const maintainer = gate<number>();
    const maintaining = withTenant(shop.tenantId, async (tx) => {
      maintainer.open(await pidOf(tx));
      const result = await maintain(tx);
      held.open();
      await release.wait;
      return result;
    });
    await Promise.race([held.wait, maintaining.then(() => undefined)]);
    const ordering = started(shop.tenantId, order(shop));
    // Bis die Bestellung fertig ist oder an einer Sperre haengt; haengt sie, gibt die Freigabe sie wieder frei.
    let finished = false;
    const finish = () => {
      finished = true;
    };
    ordering.result.then(finish, finish);
    // Nur ein Warten auf die Pflege zaehlt. Kurz warten kann die Bestellung auch auf andere Testdateien, etwa wenn
    // beide dieselbe Tabelle erweitern.
    const pids = [await ordering.pid, await maintainer.wait];
    let waited = false;
    const deadline = Date.now() + LOCK_WAIT_LIMIT_MS;
    try {
      while (!finished && !waited) {
        if (Date.now() >= deadline) {
          throw new Error(
            `Testaufbau: Die Bestellung (Verbindung ${pids[0]}) wartet nach ${LOCK_WAIT_LIMIT_MS} ms weder auf die Pflege noch ist sie fertig.`,
          );
        }
        const res = await migrator.query<{ waits: boolean }>(
          `select $2::int = any(pg_blocking_pids($1::int)) as waits`,
          pids,
        );
        waited = res.rows[0]?.waits === true;
        await new Promise((resolve) => setImmediate(resolve));
      }
    } finally {
      release.open();
    }
    return {
      waited,
      maintained: await maintaining,
      lines: await orderLines(shop, await ordering.result),
    };
  }

  describe('an order while the offer is maintained', () => {
    const switchOff = (offerId: string) => (tx: Tx) =>
      setOfferActive(tx, { ...offerOwner, offer_id: offerId, active: false }, deps);

    it('does not wait for a change and keeps the old price', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(await orderWhileHeld(shop, update(offerId, { price_cents: 650 }))).toEqual({
        waited: false,
        maintained: { ok: true, changed: true },
        lines: [{ unit_price_cents: 700, offer_id: offerId }],
      });
    });

    it('does not wait for removing; removed after the order read the offers, the order keeps the offer', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(await orderWhileHeld(shop, archive(offerId))).toEqual({
        waited: false,
        maintained: { ok: true, changed: true },
        lines: [{ unit_price_cents: 700, offer_id: offerId }],
      });
    });

    it('does not wait for switching off; switched off after the order read the offers, the order keeps the offer', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(await orderWhileHeld(shop, switchOff(offerId))).toEqual({
        waited: false,
        maintained: { ok: true, changed: true },
        lines: [{ unit_price_cents: 700, offer_id: offerId }],
      });
    });

    it('removed or switched off before the order read the offers, the order pays the menu price', async () => {
      const removedShop = await seedShop();
      const removed = await createdOffer(removedShop, pizzaDayInput(removedShop));
      expect(await withTenant(removedShop.tenantId, archive(removed))).toMatchObject({ ok: true });
      expect(
        await orderLines(removedShop, await withTenant(removedShop.tenantId, order(removedShop))),
      ).toEqual([{ unit_price_cents: 950, offer_id: null }]);

      const offShop = await seedShop();
      const off = await createdOffer(offShop, pizzaDayInput(offShop));
      expect(await withTenant(offShop.tenantId, switchOff(off))).toMatchObject({ ok: true });
      expect(await orderLines(offShop, await withTenant(offShop.tenantId, order(offShop)))).toEqual(
        [{ unit_price_cents: 950, offer_id: null }],
      );
    });
  });

  describe('a repeat with the same key while the first is still running', () => {
    const withKey = (offerId: string, patch: Patch, key: string) => (tx: Tx) =>
      updateOffer(tx, { ...offerOwner, offer_id: offerId, ...patch, idempotency_key: key }, deps);

    it('of an addition answers like the first, with one event and one active entry', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, favouritesInput(shop));
      const patch: Patch = { add_items: [{ item_id: shop.funghi, size_id: shop.s28 }] };
      const key = `offer-update-${randomUUID()}`;
      const [first, second] = await race(
        shop,
        withKey(offerId, patch, key),
        withKey(offerId, patch, key),
      );
      expect(first).toEqual({ ok: true, changed: true });
      expect(await second).toEqual({ ok: true, changed: true });
      expect(await updateEvents(shop)).toBe(1);
      expect((await activeEntries(shop, offerId)).filter((e) => e.item_id === shop.funghi)).toEqual(
        [{ item_id: shop.funghi, size_id: shop.s28 }],
      );
    });

    it('of a removal answers like the first, with one event', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, favouritesInput(shop));
      const patch: Patch = { remove_items: [{ item_id: shop.cola, size_id: null }] };
      const key = `offer-update-${randomUUID()}`;
      const [first, second] = await race(
        shop,
        withKey(offerId, patch, key),
        withKey(offerId, patch, key),
      );
      expect(first).toEqual({ ok: true, changed: true });
      expect(await second).toEqual({ ok: true, changed: true });
      expect(await updateEvents(shop)).toBe(1);
      expect(await activeEntries(shop, offerId)).toEqual([
        { item_id: shop.margherita, size_id: shop.s28 },
      ]);
    });

    it('of a new price answers like the first, with one event', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const key = `offer-update-${randomUUID()}`;
      const [first, second] = await race(
        shop,
        withKey(offerId, { price_cents: 650 }, key),
        withKey(offerId, { price_cents: 650 }, key),
      );
      expect(first).toEqual({ ok: true, changed: true });
      expect(await second).toEqual({ ok: true, changed: true });
      expect(await updateEvents(shop)).toBe(1);
    });

    it('with another change under the same key is rejected as another command', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const key = `offer-update-${randomUUID()}`;
      const [first, second] = await race(
        shop,
        withKey(offerId, { price_cents: 650 }, key),
        withKey(offerId, { price_cents: 600 }, key),
      );
      expect(first).toEqual({ ok: true, changed: true });
      expect(await second).toEqual({ ok: false, error: 'idempotency_key_reused' });
      expect(await updateEvents(shop)).toBe(1);
    });
  });

  describe('adding an exception against moving that dish to another category', () => {
    async function pastaDay(shop: OfferShop) {
      const salads = await seedCategory(migrator, shop.tenantId, shop.menuId, {
        name: 'Salate',
        sortOrder: 3,
      });
      const offerId = await createdOffer(
        shop,
        pizzaDayInput(shop, {
          name: 'Pastatag (erfunden)',
          selection: {
            mode: 'category',
            category_id: shop.pasta,
            size_id: null,
            excluded_item_ids: [],
          },
        }),
      );
      const move = (tx: Tx) =>
        changeMenuItemDetails(
          tx,
          { ...offerOwner, item_id: shop.penne, category_id: salads, dropped_variant_ids: [] },
          deps,
        );
      return { offerId, move };
    }

    it('moved first: the exception lies outside the category', async () => {
      const shop = await seedShop();
      const { offerId, move } = await pastaDay(shop);
      const [moved, changed] = await race(
        shop,
        move,
        update(offerId, { add_excluded_item_ids: [shop.penne] }),
      );
      expect(moved).toEqual({ ok: true, changed: true });
      expect(await changed).toEqual({
        ok: false,
        error: 'exclude_outside_category',
        item_ids: [shop.penne],
      });
      expect(await activeEntries(shop, offerId)).toEqual([]);
    });

    it('exception first: moving waits and the exception stands', async () => {
      const shop = await seedShop();
      const { offerId, move } = await pastaDay(shop);
      const [changed, moved] = await race(
        shop,
        update(offerId, { add_excluded_item_ids: [shop.penne] }),
        move,
      );
      expect(changed).toEqual({ ok: true, changed: true });
      expect(await moved).toEqual({ ok: true, changed: true });
      expect(await activeEntries(shop, offerId)).toEqual([{ item_id: shop.penne, size_id: null }]);
    });
  });

  describe('adding a dish in a size against removing that size', () => {
    const removeSize = (shop: OfferShop) => (tx: Tx) =>
      removeCategorySize(tx, { ...offerOwner, size_id: shop.s32 }, deps);
    const addInSize = (shop: OfferShop, offerId: string) =>
      update(offerId, { add_items: [{ item_id: shop.margherita, size_id: shop.s32 }] });

    it('size removed first: the change finds it no more', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, favouritesInput(shop));
      const [removed, changed] = await race(shop, removeSize(shop), addInSize(shop, offerId));
      expect(removed).toEqual({ ok: true, changed: true });
      expect(await changed).toEqual({ ok: false, error: 'not_found' });
      expect(await updateEvents(shop)).toBe(0);
    });

    it('addition first: removing waits and the entry stands', async () => {
      const shop = await seedShop();
      const offerId = await createdOffer(shop, favouritesInput(shop));
      const [changed, removed] = await race(shop, addInSize(shop, offerId), removeSize(shop));
      expect(changed).toEqual({ ok: true, changed: true });
      expect(await removed).toEqual({ ok: true, changed: true });
      expect(
        (await activeEntries(shop, offerId)).filter((e) => e.item_id === shop.margherita),
      ).toEqual(
        [
          { item_id: shop.margherita, size_id: shop.s28 },
          { item_id: shop.margherita, size_id: shop.s32 },
        ].sort((x, y) => (x.size_id < y.size_id ? -1 : 1)),
      );
    });
  });

  it('moving a category and adding dishes of two categories at once ends without a deadlock', async () => {
    const shop = await seedShop();
    const offerId = await createdOffer(shop, favouritesInput(shop));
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
      return moveMenuCategory(tx, { ...offerOwner, category_id: shop.pizza, position: 1 }, deps);
    });
    await held.wait;
    const changing = started(
      shop.tenantId,
      update(offerId, {
        add_items: [
          { item_id: shop.funghi, size_id: shop.s28 },
          { item_id: shop.penne, size_id: null },
        ],
      }),
    );
    try {
      await untilWaitingOnLock(migrator, await changing.pid, 'die Aenderung');
    } finally {
      go.open();
    }
    expect(await reorder).toEqual({ ok: true, changed: true });
    expect(await changing.result).toEqual({ ok: true, changed: true });
  });
});
