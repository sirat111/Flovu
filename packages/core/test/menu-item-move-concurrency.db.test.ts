// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLUVO_PG_POOL_MAX'] = '4';

import {
  changeMenuItemDetails,
  moveMenuCategory,
  removeCategorySize,
  type CategorySizeCommandResult,
  type ChangeMenuItemDetailsResult,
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
  type SeededTenant,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Umhaengen nebenlaeufig (ADR 0054 Nachtrag, Sperrreihenfolge Karte → Kategorien nach ID → Gericht → Varianten) gegen
// echtes PostgreSQL mit zwei Verbindungen: Wer zuerst sperrt, gewinnt; der Spaetere sieht dessen Stand. Ein Preis
// faellt nie ohne passende Bestaetigung weg, keiner bleibt an einer Groesse einer fremden Kategorie, ein Umbenennen
// setzt das Gericht nicht zurueck, und mit dem Verschieben einer Kategorie entsteht kein Deadlock. Die Reihenfolge wird
// ohne feste Wartezeit erzwungen: Gewartet wird, bis genau die zweite Verbindung an einer Sperre haengt (`pg_locks`).

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const owner = { role: 'owner', actor: 'user:0a11ce00-0000-4000-8000-000000000801' } as const;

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

describe('moving a dish while its categories change', () => {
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

  // Quelle mit klein und groß (beide mit Preis), Ziel nur mit klein.
  async function setup(sortOrder: number, tenantId = tenant.id, menu = menuId) {
    const source = await seedCategory(migrator, tenantId, menu, { sortOrder });
    await seedCategorySize(migrator, tenantId, source, { name: 'klein', sortOrder: 0 });
    const large = await seedCategorySize(migrator, tenantId, source, {
      name: 'groß',
      sortOrder: 1,
    });
    const target = await seedCategory(migrator, tenantId, menu, { sortOrder: sortOrder + 50 });
    const targetSmall = await seedCategorySize(migrator, tenantId, target, { name: 'KLEIN' });
    const itemId = await seedItem(migrator, tenantId, source);
    const smallVariant = await seedVariant(migrator, tenantId, itemId, {
      name: 'klein',
      priceCents: 750,
    });
    const largeVariant = await seedVariant(migrator, tenantId, itemId, {
      name: 'groß',
      priceCents: 1050,
    });
    return { source, large, target, targetSmall, itemId, smallVariant, largeVariant };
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

  // Erst die erste Transaktion bis zum Halten, dann die zweite bis an die Sperre, dann beide abschliessen.
  async function race<A, B>(
    first: (tx: Tx) => Promise<A>,
    second: (tx: Tx) => Promise<B>,
  ): Promise<[A, B]> {
    const done = gate();
    const release = gate();
    const running = withTenant(tenant.id, async (tx) => {
      const result = await first(tx);
      done.open();
      await release.wait;
      return result;
    });
    // Wirft der erste Befehl, wird der Lauf sofort rot, statt auf sein Halten zu warten.
    await Promise.race([done.wait, running.then(() => undefined)]);
    const waiting = started(tenant.id, second);
    try {
      await untilWaitingOnLock(await waiting.pid);
    } finally {
      release.open();
    }
    return [await running, await waiting.result];
  }

  const move = (itemId: string, categoryId: string, dropped: readonly string[]) => (tx: Tx) =>
    changeMenuItemDetails(
      tx,
      { ...owner, item_id: itemId, category_id: categoryId, dropped_variant_ids: [...dropped] },
      deps,
    );
  const rename = (itemId: string, name: string) => (tx: Tx) =>
    changeMenuItemDetails(tx, { ...owner, item_id: itemId, name }, deps);
  const removeSize = (sizeId: string) => (tx: Tx) =>
    removeCategorySize(tx, { ...owner, size_id: sizeId }, deps);

  async function state(itemId: string, tenantId = tenant.id) {
    return runAsTenant(migrator, tenantId, async () => {
      const item = await migrator.query<{ category_id: string }>(
        `select category_id from menu_items where id = $1`,
        [itemId],
      );
      const variants = await migrator.query<{ id: string; size_id: string; archived: boolean }>(
        `select id, size_id, archived_at is not null as archived
           from menu_item_variants where item_id = $1 order by id`,
        [itemId],
      );
      return { category: item.rows[0]?.category_id, variants: variants.rows };
    });
  }

  it('moving first: removing the old size afterwards finds no price of the dish left in it', async () => {
    const d = await setup(1);
    const [moved, removed] = await race<ChangeMenuItemDetailsResult, CategorySizeCommandResult>(
      move(d.itemId, d.target, [d.largeVariant]),
      removeSize(d.large),
    );
    expect(moved).toEqual({ ok: true, changed: true });
    expect(removed).toEqual({ ok: true, changed: true });
    const after = await state(d.itemId);
    expect(after.category).toBe(d.target);
    expect(after.variants.filter((v) => !v.archived)).toEqual([
      { id: d.smallVariant, size_id: d.targetSmall, archived: false },
    ]);
  });

  it('removing the old size first: the confirmation no longer fits and the dish stays', async () => {
    const d = await setup(2);
    const [removed, moved] = await race<CategorySizeCommandResult, ChangeMenuItemDetailsResult>(
      removeSize(d.large),
      move(d.itemId, d.target, [d.largeVariant]),
    );
    expect(removed).toEqual({ ok: true, changed: true });
    expect(moved).toEqual({ ok: false, error: 'confirmation_stale', dropped_variant_ids: [] });
    const after = await state(d.itemId);
    expect(after.category).toBe(d.source);
    expect(after.variants.filter((v) => !v.archived).map((v) => v.id)).toEqual([d.smallVariant]);
  });

  it('moving first: removing the new size the price went into is refused', async () => {
    const d = await setup(3);
    const [moved, removed] = await race<ChangeMenuItemDetailsResult, CategorySizeCommandResult>(
      move(d.itemId, d.target, [d.largeVariant]),
      removeSize(d.targetSmall),
    );
    expect(moved).toEqual({ ok: true, changed: true });
    expect(removed).toEqual({
      ok: false,
      error: 'would_leave_item_without_price',
      item_ids: [d.itemId],
    });
    expect((await state(d.itemId)).variants.filter((v) => !v.archived)).toEqual([
      { id: d.smallVariant, size_id: d.targetSmall, archived: false },
    ]);
  });

  // Ohne die geteilte Sperre der Zielkategorie plante das Umhaengen gegen die noch aktive Groesse und schriebe den Preis
  // danach an die entfernte (der Fremdschluessel haelt nur die Zeile, nicht ihren Stand).
  it('removing the new size first: the move finds no size left there and the dish stays', async () => {
    const d = await setup(5);
    const [removed, moved] = await race<CategorySizeCommandResult, ChangeMenuItemDetailsResult>(
      removeSize(d.targetSmall),
      move(d.itemId, d.target, [d.largeVariant]),
    );
    expect(removed).toEqual({ ok: true, changed: true });
    expect(moved).toEqual({ ok: false, error: 'sizes_differ' });
    const after = await state(d.itemId);
    expect(after.category).toBe(d.source);
    expect(
      after.variants
        .filter((v) => !v.archived)
        .map((v) => v.id)
        .sort(),
    ).toEqual([d.smallVariant, d.largeVariant].sort());
  });

  it('a rename waiting behind a move keeps the dish in its new category', async () => {
    const d = await setup(4);
    const [moved, renamed] = await race<ChangeMenuItemDetailsResult, ChangeMenuItemDetailsResult>(
      move(d.itemId, d.target, [d.largeVariant]),
      rename(d.itemId, `Pizza Neu ${randomUUID().slice(0, 6)} (erfunden)`),
    );
    expect(moved).toEqual({ ok: true, changed: true });
    expect(renamed).toEqual({ ok: true, changed: true });
    const after = await state(d.itemId);
    expect(after.category).toBe(d.target);
    expect(after.variants.filter((v) => !v.archived)).toEqual([
      { id: d.smallVariant, size_id: d.targetSmall, archived: false },
    ]);
  });

  it('moving a category and a dish between two categories at once ends without a deadlock', async () => {
    const own = await seedTenant(migrator);
    const ownMenu = await seedMenu(migrator, own.id);
    // Die Kategorie mit der kleineren ID steht vorn: Das Verschieben nummeriert erst die andere, dann sie.
    const [low, high] = [randomUUID(), randomUUID()].sort();
    if (low === undefined || high === undefined) throw new Error('Testaufbau');
    await seedCategory(migrator, own.id, ownMenu, { id: low, sortOrder: 0 });
    await seedCategory(migrator, own.id, ownMenu, { id: high, sortOrder: 1 });
    await seedCategorySize(migrator, own.id, low, { name: 'klein' });
    const highSmall = await seedCategorySize(migrator, own.id, high, { name: 'klein' });
    const itemId = await seedItem(migrator, own.id, low);
    const variant = await seedVariant(migrator, own.id, itemId, { name: 'klein', priceCents: 750 });

    const held = gate();
    const go = gate();
    // Wie mitten im Verschieben einer Kategorie: Karte gesperrt, die hintere Kategorie schon umnummeriert.
    const reorder = withTenant(own.id, async (tx) => {
      await tx.execute(sql`select id from menus where id = ${ownMenu} for update`);
      await tx.execute(sql`update menu_categories set sort_order = sort_order where id = ${high}`);
      held.open();
      await go.wait;
      return moveMenuCategory(tx, { ...owner, category_id: low, position: 1 }, deps);
    });
    await held.wait;
    const moving = started(own.id, move(itemId, high, []));
    try {
      await untilWaitingOnLock(await moving.pid);
    } finally {
      go.open();
    }
    expect(await reorder).toEqual({ ok: true, changed: true });
    expect(await moving.result).toEqual({ ok: true, changed: true });
    expect((await state(itemId, own.id)).variants).toEqual([
      { id: variant, size_id: highSmall, archived: false },
    ]);
  });
});
