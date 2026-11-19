// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import {
  createComboOffer,
  moveMenuCategory,
  removeCategorySize,
  updateComboOffer,
  type CreateComboOfferResult,
  type UpdateComboOfferResult,
} from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import type { CreateComboOfferInput, UpdateComboOfferInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import { createdCombo, oneDish, pizzaEveningInput, twoPizzas } from './helpers/combo-shop.js';
import { untilWaitingOnLock } from './helpers/lock-wait.js';
import {
  OFFER_CHANGED_AT,
  offerOwner,
  seedOfferShop,
  type OfferShop,
} from './helpers/offer-shop.js';

// Kombi-Pflege nebenlaeufig (ADR 0065, Nachtrag 2026-11-19; Sperrreihenfolge Karte → Kategorien nach ID → Gerichte
// nach ID → Kombi → Bestandteile) gegen echtes PostgreSQL mit zwei Verbindungen: Wer zuerst sperrt, gewinnt; der
// Spaetere sieht dessen Stand. Derselbe Schluessel ergibt eine Kombi und ein Ereignis, zwei Ersetzungen lassen genau
// einen Satz aktiver Bestandteile stehen, und gegen die Karten-Befehle entsteht kein Deadlock. Die Reihenfolge wird ohne
// feste Wartezeit erzwungen: Gewartet wird, bis die zweite Verbindung an einer Sperre haengt (`pg_locks`). Erfunden.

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

describe('maintaining a combo while others change it or the menu', () => {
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
    return seedOfferShop(migrator, 'Kombi Wettlauf', { pizza, pasta });
  }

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

  const create =
    (input: CreateComboOfferInput) =>
    (tx: Tx): Promise<CreateComboOfferResult> =>
      createComboOffer(tx, input, deps);

  const update =
    (input: UpdateComboOfferInput) =>
    (tx: Tx): Promise<UpdateComboOfferResult> =>
      updateComboOffer(tx, input, deps);

  async function counts(
    shop: OfferShop,
  ): Promise<{ combos: number; components: number; created: number; updated: number }> {
    return runAsTenant(migrator, shop.tenantId, async () => {
      const res = await migrator.query<{
        combos: number;
        components: number;
        created: number;
        updated: number;
      }>(
        `select (select count(*)::int from offers where kind = 'combo') as combos,
                (select count(*)::int from offer_combo_components where archived_at is null) as components,
                (select count(*)::int from order_events where type = 'menu_offer.created') as created,
                (select count(*)::int from order_events where type = 'menu_offer.updated') as updated`,
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('Testaufbau');
      return row;
    });
  }

  async function activeParts(
    shop: OfferShop,
    offerId: string,
  ): Promise<{ sort_order: number; quantity: number }[]> {
    return runAsTenant(migrator, shop.tenantId, async () => {
      const res = await migrator.query<{ sort_order: number; quantity: number }>(
        `select sort_order, quantity from offer_combo_components
          where offer_id = $1 and archived_at is null order by sort_order`,
        [offerId],
      );
      return res.rows;
    });
  }

  it('two creations with the same key at once leave one combo and one event; the second throws', async () => {
    const shop = await seedShop();
    const input = pizzaEveningInput(shop);
    const [first, second] = await race(shop, create(input), create(input));
    expect(first).toMatchObject({ ok: true });
    // Wie bei `createOffer`: Der Spaetere trifft den Unique-Index des Schluessels, und nur der Wurf rollt seine schon
    // geschriebene Kombi zurueck. Die Wiederholung liefert danach die erste.
    await expect(second).rejects.toThrow(/createComboOffer/);
    expect(await counts(shop)).toMatchObject({ combos: 1, components: 3, created: 1 });
    expect(await withTenant(shop.tenantId, create(input))).toEqual(first);
  });

  it('two changes with the same key at once answer alike with one event', async () => {
    const shop = await seedShop();
    const offerId = await createdCombo(shop, pizzaEveningInput(shop));
    const input: UpdateComboOfferInput = {
      ...offerOwner,
      offer_id: offerId,
      price_cents: 2500,
      components: [oneDish(shop.cola, shop.sDrink)],
      idempotency_key: `combo-change-${randomUUID()}`,
    };
    const [first, second] = await race(shop, update(input), update(input));
    expect(first).toEqual({ ok: true, changed: true });
    expect(await second).toEqual({ ok: true, changed: true });
    expect(await counts(shop)).toMatchObject({ components: 1, updated: 1 });
  });

  it('two replacements at once leave the components of the later one, each once', async () => {
    const shop = await seedShop();
    const offerId = await createdCombo(shop, pizzaEveningInput(shop));
    const replace = (components: UpdateComboOfferInput['components']) =>
      update({
        ...offerOwner,
        offer_id: offerId,
        ...(components === undefined ? {} : { components }),
        idempotency_key: `combo-change-${randomUUID()}`,
      });
    const [first, second] = await race(
      shop,
      replace([oneDish(shop.cola, null, { quantity: 2 }), oneDish(shop.penne)]),
      replace([oneDish(shop.penne, null, { quantity: 3 })]),
    );
    expect(first).toEqual({ ok: true, changed: true });
    expect(await second).toEqual({ ok: true, changed: true });
    expect(await activeParts(shop, offerId)).toEqual([{ sort_order: 0, quantity: 3 }]);
    expect(await counts(shop)).toMatchObject({ components: 1, updated: 2 });
  });

  it('moving a category and creating a combo over two categories at once ends without a deadlock', async () => {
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
      return moveMenuCategory(tx, { ...offerOwner, category_id: shop.pizza, position: 1 }, deps);
    });
    await held.wait;
    const creating = started(
      shop.tenantId,
      create(pizzaEveningInput(shop, { components: [oneDish(shop.penne), twoPizzas(shop)] })),
    );
    try {
      await untilWaitingOnLock(migrator, await creating.pid, 'das Anlegen');
    } finally {
      go.open();
    }
    expect(await reorder).toEqual({ ok: true, changed: true });
    expect(await creating.result).toMatchObject({ ok: true });
  });

  describe('removing a size against a combo that names it', () => {
    const removeSize = (shop: OfferShop) => (tx: Tx) =>
      removeCategorySize(tx, { ...offerOwner, size_id: shop.s32 }, deps);

    it('size removed first: creating the combo finds it no more', async () => {
      const shop = await seedShop();
      const [removed, created] = await race(
        shop,
        removeSize(shop),
        create(pizzaEveningInput(shop)),
      );
      expect(removed).toEqual({ ok: true, changed: true });
      expect(await created).toEqual({ ok: false, error: 'not_found' });
      expect((await counts(shop)).combos).toBe(0);
    });

    it('combo first: removing waits and the combo stands', async () => {
      const shop = await seedShop();
      const [created, removed] = await race(
        shop,
        create(pizzaEveningInput(shop)),
        removeSize(shop),
      );
      expect(created).toMatchObject({ ok: true });
      expect(await removed).toEqual({ ok: true, changed: true });
      expect((await counts(shop)).combos).toBe(1);
    });

    it('changing the combo first: removing waits; removed first: the change finds the size no more', async () => {
      const shop = await seedShop();
      const offerId = await createdCombo(
        shop,
        pizzaEveningInput(shop, { components: [oneDish(shop.cola)] }),
      );
      const toPizzas = (key: string) =>
        update({
          ...offerOwner,
          offer_id: offerId,
          components: [twoPizzas(shop)],
          idempotency_key: key,
        });
      const [changed, removed] = await race(
        shop,
        toPizzas(`combo-change-${randomUUID()}`),
        removeSize(shop),
      );
      expect(changed).toEqual({ ok: true, changed: true });
      expect(await removed).toEqual({ ok: true, changed: true });

      const other = await seedShop();
      const otherId = await createdCombo(
        other,
        pizzaEveningInput(other, { components: [oneDish(other.cola)] }),
      );
      const [removedFirst, changedLater] = await race(
        other,
        removeSize(other),
        update({
          ...offerOwner,
          offer_id: otherId,
          components: [twoPizzas(other)],
          idempotency_key: `combo-change-${randomUUID()}`,
        }),
      );
      expect(removedFirst).toEqual({ ok: true, changed: true });
      expect(await changedLater).toEqual({ ok: false, error: 'not_found' });
    });
  });
});
