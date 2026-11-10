// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLUVO_PG_POOL_MAX'] = '4';

import {
  createMenuCategory,
  createMenuItem,
  removeMenuCategory,
  type CreateMenuCategoryResult,
  type CreateMenuItemResult,
  type MenuCategoryCommandResult,
} from '@fluvo/core';
import { withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedMenu,
  seedTenant,
  type DbClient,
  type SeededTenant,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Nebenlaeufigkeit der Kategorien gegen echtes PostgreSQL: Ein Gericht landet nie in einer entfernten Kategorie, und
// eine Anlage mit demselben Schluessel ergibt eine Kategorie. Die Reihenfolge wird ohne feste Wartezeit erzwungen: Die
// erste Transaktion haelt nach ihrem Befehl offen, bis die zweite nachweislich an einer Sperre wartet
// (`pg_locks`, nicht gewaehrt), erst dann wird die erste abgeschlossen. Das Ergebnis haengt nicht am Zeitpunkt: Kaeme
// die zweite erst nach dem Abschluss an, saehe sie denselben Stand.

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

interface Barrier {
  arrive(): Promise<void>;
}

function makeBarrier(parties: number): Barrier {
  let count = 0;
  const all = gate();
  return {
    arrive() {
      count += 1;
      if (count >= parties) all.open();
      return all.wait;
    },
  };
}

// Haengt eine Barriere an die ERSTE `execute`-Abfrage des Befehls (die Sperre der Karte). Alles andere wird
// unveraendert durchgereicht.
function barrieredTx(tx: Tx, barrier: Barrier): Tx {
  let first = true;
  return new Proxy(tx, {
    get(target, prop, receiver) {
      if (prop === 'execute') {
        return async (...args: unknown[]) => {
          if (first) {
            first = false;
            await barrier.arrive();
          }
          // @ts-expect-error — Spread auf die Overload-Signatur ist fuer den Proxy nicht ausdrueckbar.
          return target.execute(...args);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

describe('category commands under concurrency', () => {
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

  // Wartet, bis eine Verbindung dieser Datenbank an einer Sperre haengt. `pg_stat_activity` zeigte fremde Rollen nicht,
  // `pg_locks` schon. Die Grenze haelt einen Fehler im Befehl davon ab, den Lauf endlos zu blockieren.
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
    throw new Error('Testaufbau: Die zweite Transaktion wartet nicht an der Sperre der Kategorie.');
  }

  function addDish(categoryId: string): Promise<CreateMenuItemResult> {
    return withTenant(tenant.id, (tx) =>
      createMenuItem(
        tx,
        {
          ...owner,
          category_id: categoryId,
          name: `Tiramisu ${randomUUID().slice(0, 8)} (erfunden)`,
          tax_rate: 'reduced',
          variants: [],
          default_price_cents: 450,
        },
        deps,
      ),
    );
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

  async function dishesIn(categoryId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from menu_items where category_id = $1`,
        [categoryId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function archived(categoryId: string): Promise<boolean> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ archived_at: Date | null }>(
        `select archived_at from menu_categories where id = $1`,
        [categoryId],
      );
      return res.rows[0]?.archived_at !== null;
    });
  }

  it('removing first: the dish created meanwhile is refused with not_found', async () => {
    const categoryId = await seedCategory(migrator, tenant.id, menuId, { sortOrder: 1 });
    const removed = gate();
    const release = gate();
    const removing = held<MenuCategoryCommandResult>(
      (tx) => removeMenuCategory(tx, { ...owner, category_id: categoryId }, deps),
      removed,
      release,
    );
    await removed.wait;
    const adding = addDish(categoryId);
    try {
      await untilWaitingOnLock();
    } finally {
      release.open();
    }

    expect(await removing).toEqual({ ok: true, changed: true });
    expect(await adding).toEqual({ ok: false, error: 'not_found' });
    expect(await archived(categoryId)).toBe(true);
    expect(await dishesIn(categoryId)).toBe(0);
  });

  it('adding first: removing afterwards sees the dish and refuses with category_not_empty', async () => {
    const categoryId = await seedCategory(migrator, tenant.id, menuId, { sortOrder: 2 });
    const added = gate();
    const release = gate();
    const adding = held<CreateMenuItemResult>(
      (tx) =>
        createMenuItem(
          tx,
          {
            ...owner,
            category_id: categoryId,
            name: `Panna cotta ${randomUUID().slice(0, 8)} (erfunden)`,
            tax_rate: 'reduced',
            variants: [],
            default_price_cents: 500,
          },
          deps,
        ),
      added,
      release,
    );
    await added.wait;
    const removing = withTenant(tenant.id, (tx) =>
      removeMenuCategory(tx, { ...owner, category_id: categoryId }, deps),
    );
    try {
      await untilWaitingOnLock();
    } finally {
      release.open();
    }

    expect((await adding).ok).toBe(true);
    expect(await removing).toEqual({ ok: false, error: 'category_not_empty' });
    expect(await archived(categoryId)).toBe(false);
    expect(await dishesIn(categoryId)).toBe(1);
  });

  it('two creations with the same key at once give one category', async () => {
    const key = `device-1:${randomUUID()}`;
    const name = `Gleichzeitig ${randomUUID().slice(0, 8)}`;
    const barrier = makeBarrier(2);
    const create = () =>
      withTenant<CreateMenuCategoryResult>(tenant.id, (tx) =>
        createMenuCategory(
          barrieredTx(tx, barrier),
          { ...owner, name, idempotency_key: key },
          deps,
        ),
      );
    const [first, second] = await Promise.all([create(), create()]);

    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    const count = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from menu_categories where name = $1`,
        [name],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
    expect(count).toBe(1);
  });
});
