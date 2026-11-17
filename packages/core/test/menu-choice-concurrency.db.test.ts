// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import {
  archiveMenuChoice,
  copyMenuChoiceGroups,
  createMenuChoiceGroup,
  readOrderingMenu,
  type ArchiveMenuChoiceResult,
  type CopyMenuChoiceGroupsResult,
  type CreateMenuChoiceGroupResult,
} from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedCategory,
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

// Nebenlaeufigkeit der Pflicht-Auswahl gegen echtes PostgreSQL (ADR 0055): Von zwei gleichzeitigen Entfernungen der
// letzten beiden Optionen geht genau eine durch (`last_choice`), und zwei gleichzeitige Anlagen oder eine Anlage und ein
// Übernehmen kommen nie ueber 5 Gruppen je Gericht. Die Reihenfolge wird ohne feste Wartezeit erzwungen: Die erste
// Transaktion haelt nach ihrem Befehl offen, bis die zweite nachweislich an einer Sperre wartet (`pg_locks` ihrer PID).

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000155';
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

describe('choice group commands under concurrency', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let categoryId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Test-Trattoria Gleichzeitig (erfunden)' });
    const menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId, { name: 'Pasta' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function dish(): Promise<string> {
    const itemId = await seedItem(migrator, tenant.id, categoryId, {
      name: `Pasta ${randomUUID().slice(0, 8)} (erfunden)`,
    });
    await seedVariant(migrator, tenant.id, itemId, { name: 'Standard', priceCents: 990 });
    return itemId;
  }

  // Wartet, bis genau diese Verbindung (PID) an einer Sperre haengt; eine fremde wartende Verbindung zaehlt nicht. Die
  // Grenze haelt einen Fehler im Befehl davon ab, den Lauf endlos zu blockieren.
  async function untilWaitingOnLock(pid: number): Promise<void> {
    for (let attempt = 0; attempt < 500; attempt += 1) {
      const res = await migrator.query('select 1 from pg_locks where pid = $1 and not granted', [
        pid,
      ]);
      if (res.rows.length > 0) return;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error('Testaufbau: Die zweite Transaktion wartet nicht an einer Sperre.');
  }

  function held<T>(command: (tx: Tx) => Promise<T>, done: Gate, release: Gate): Promise<T> {
    return withTenant(tenant.id, async (tx) => {
      const result = await command(tx);
      done.open();
      await release.wait;
      return result;
    });
  }

  async function race<A, B>(
    first: (tx: Tx) => Promise<A>,
    second: (tx: Tx) => Promise<B>,
  ): Promise<[A, B]> {
    const done = gate();
    const release = gate();
    const running = held(first, done, release);
    await done.wait;
    let markPid = (_pid: number): void => {};
    const pidKnown = new Promise<number>((resolve) => {
      markPid = resolve;
    });
    const waiting = withTenant(tenant.id, async (tx) => {
      const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      markPid(Number(res.rows[0]?.pid));
      return second(tx);
    });
    try {
      await untilWaitingOnLock(await pidKnown);
    } finally {
      release.open();
    }
    return [await running, await waiting];
  }

  const createGroup =
    (itemId: string, name: string) =>
    (tx: Tx): Promise<CreateMenuChoiceGroupResult> =>
      createMenuChoiceGroup(
        tx,
        { ...owner, item_id: itemId, name, choices: [{ name: 'Spaghetti', surcharge_cents: 0 }] },
        deps,
      );
  const copyGroups =
    (itemId: string, fromItemId: string) =>
    (tx: Tx): Promise<CopyMenuChoiceGroupsResult> =>
      copyMenuChoiceGroups(
        tx,
        {
          ...owner,
          item_id: itemId,
          from_item_id: fromItemId,
          idempotency_key: `copy-${randomUUID()}`,
        },
        deps,
      );
  const archiveChoice =
    (choiceId: string) =>
    (tx: Tx): Promise<ArchiveMenuChoiceResult> =>
      archiveMenuChoice(tx, { ...owner, choice_id: choiceId }, deps);

  async function groupsOf(itemId: string) {
    const menu = await withTenant(tenant.id, (tx) => readOrderingMenu(tx));
    return menu.categories.flatMap((c) => c.items).find((i) => i.id === itemId)?.choice_groups;
  }

  // Ein Gericht mit `count` Gruppen, je mit einer Option.
  async function dishWithGroups(count: number, prefix = 'Gruppe'): Promise<string> {
    const itemId = await dish();
    for (let n = 1; n <= count; n += 1) {
      const result = await withTenant(tenant.id, createGroup(itemId, `${prefix} ${n}`));
      if (!result.ok) throw new Error(`Testaufbau: ${result.error}`);
    }
    return itemId;
  }

  it('lets only one of two simultaneous removals of the last two options through', async () => {
    const itemId = await dish();
    const created = await withTenant(tenant.id, (tx) =>
      createMenuChoiceGroup(
        tx,
        {
          ...owner,
          item_id: itemId,
          name: 'Nudelsorte',
          choices: [
            { name: 'Spaghetti', surcharge_cents: 0 },
            { name: 'Rigatoni', surcharge_cents: 50 },
          ],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error('Testaufbau');
    const [spaghetti, rigatoni] = (await groupsOf(itemId))?.[0]?.choices.map((c) => c.id) ?? [];
    if (spaghetti === undefined || rigatoni === undefined) throw new Error('Testaufbau');

    const [first, second] = await race(archiveChoice(spaghetti), archiveChoice(rigatoni));
    expect(first).toEqual({ ok: true, changed: true });
    expect(second).toEqual({ ok: false, error: 'last_choice' });
    expect((await groupsOf(itemId))?.[0]?.choices.map((c) => c.id)).toEqual([rigatoni]);
  });

  it('lets only one of two simultaneous new groups through at four of five', async () => {
    const itemId = await dishWithGroups(4);
    const [first, second] = await race(
      createGroup(itemId, 'Sauce'),
      createGroup(itemId, 'Beilage'),
    );
    expect(first.ok).toBe(true);
    expect(second).toEqual({ ok: false, error: 'too_many_groups' });
    expect(await groupsOf(itemId)).toHaveLength(5);
  });

  it('keeps the limit when a copy runs while a group is being created', async () => {
    const source = await dishWithGroups(1, 'Nudelsorte');
    const target = await dishWithGroups(4);
    const [created, copied] = await race(createGroup(target, 'Sauce'), copyGroups(target, source));
    expect(created.ok).toBe(true);
    expect(copied).toEqual({ ok: false, error: 'too_many_groups' });
    expect(await groupsOf(target)).toHaveLength(5);
  });

  it('keeps the limit when a group is created while a copy runs', async () => {
    const source = await dishWithGroups(1, 'Nudelsorte');
    const target = await dishWithGroups(4);
    const [copied, created] = await race(copyGroups(target, source), createGroup(target, 'Sauce'));
    expect(copied.ok).toBe(true);
    expect(created).toEqual({ ok: false, error: 'too_many_groups' });
    expect(await groupsOf(target)).toHaveLength(5);
  });
});
