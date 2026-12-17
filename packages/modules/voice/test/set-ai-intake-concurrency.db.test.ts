// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt: So laufen zwei Transaktionen wirklich
// nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { sql, withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedAlwaysOpen,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import { setAiIntake, type SetAiIntakeResult } from '@fluvo/module-voice';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiIntakeEvents, aiIntakeRows } from './helpers/ai-intake.js';

// Zwei Schalter gleichzeitig (FA-13): Die erste Transaktion haelt nach ihrem Befehl offen, die zweite laeuft los.
// Freigegeben wird die erste, sobald die zweite nachweislich an einer Sperre wartet (`pg_locks`) oder schon fertig ist
// (dann hat sie nicht gewartet, und das Ergebnis zeigt es). Keine feste Wartezeit. Erfundene Restaurants und Personen.

const LOCK_WAIT_LIMIT_MS = 10_000;

let migrator: DbClient;

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

interface Restaurant {
  readonly tenantId: string;
  readonly owner: string;
  readonly annahme: string;
}

async function restaurant(label: string): Promise<Restaurant> {
  const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
  await seedAlwaysOpen(migrator, tenant.id);
  const ownerId = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
  const annahmeId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
  return { tenantId: tenant.id, owner: `user:${ownerId}`, annahme: `user:${annahmeId}` };
}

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

// Kehrt zurueck, sobald die Verbindung `pid` an einer Sperre haengt oder `settled` erfuellt ist.
async function untilWaitingOrSettled(pid: number, settled: () => boolean): Promise<void> {
  const deadline = Date.now() + LOCK_WAIT_LIMIT_MS;
  while (Date.now() < deadline) {
    if (settled()) return;
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n from pg_locks where not granted and pid = $1`,
      [pid],
    );
    if (Number(res.rows[0]?.n ?? '0') > 0) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(
    `Testaufbau: Die zweite Transaktion (Verbindung ${pid}) wartet nach ${LOCK_WAIT_LIMIT_MS} ms weder an einer Sperre noch ist sie fertig.`,
  );
}

type Command = (tx: Tx) => Promise<SetAiIntakeResult>;

// Scheitert eine der beiden Transaktionen, kommt ihr Fehler an, statt dass `race` auf sie wartet. Die erste wird auf
// jedem Weg freigegeben, und erst wenn beide zu Ende sind, geht es weiter: Keine Verbindung bleibt mit Sperre offen.
async function race(
  tenantId: string,
  first: Command,
  second: Command,
  secondTenantId: string = tenantId,
): Promise<[SetAiIntakeResult, SetAiIntakeResult]> {
  const done = gate();
  const release = gate();
  const started: Promise<SetAiIntakeResult>[] = [];
  try {
    const running = withTenant(tenantId, async (tx) => {
      const result = await first(tx);
      done.open();
      await release.wait;
      return result;
    });
    started.push(running);
    await Promise.race([done.wait, running]);

    let markPid = (_pid: number): void => {};
    const pidKnown = new Promise<number>((resolve) => {
      markPid = resolve;
    });
    let secondSettled = false;
    const waiting = withTenant(secondTenantId, async (tx) => {
      const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      markPid(Number(res.rows[0]?.pid));
      return second(tx);
    }).finally(() => {
      secondSettled = true;
    });
    started.push(waiting);
    // Endet die zweite ohne Verbindungsnummer, kann das nur ein Fehler vor ihrem Befehl sein; der kommt hier an.
    const pid = await Promise.race([pidKnown, waiting.then(() => pidKnown)]);
    await untilWaitingOrSettled(pid, () => secondSettled);
    release.open();
    return [await running, await waiting];
  } catch (error) {
    release.open();
    await Promise.allSettled(started);
    throw error;
  }
}

function switchTo(enabled: boolean, role: 'owner' | 'annahme', actor: string): Command {
  return (tx) => setAiIntake(tx, { enabled, role, actor });
}

describe('setAiIntake under concurrency', () => {
  it('two simultaneous switches on for a restaurant without a setting leave one row and one event', async () => {
    const r = await restaurant('Gleichzeitig an');
    const [a, b] = await race(
      r.tenantId,
      switchTo(true, 'owner', r.owner),
      switchTo(true, 'annahme', r.annahme),
    );
    expect(a).toEqual({ ok: true, changed: true });
    expect(b).toEqual({ ok: true, changed: false });
    expect(await aiIntakeRows(migrator, r.tenantId)).toEqual([{ enabled: true }]);
    expect(await aiIntakeEvents(migrator, r.tenantId)).toEqual([
      { actor: r.owner, order_id: null, payload: { from: false, to: true } },
    ]);
  });

  it('a switch off waits for a running first switch on and then takes effect', async () => {
    const r = await restaurant('Gleichzeitig aus');
    const [on, off] = await race(
      r.tenantId,
      switchTo(true, 'owner', r.owner),
      switchTo(false, 'annahme', r.annahme),
    );
    expect(on).toEqual({ ok: true, changed: true });
    expect(off).toEqual({ ok: true, changed: true });
    expect(await aiIntakeRows(migrator, r.tenantId)).toEqual([{ enabled: false }]);
    expect(await aiIntakeEvents(migrator, r.tenantId)).toEqual([
      { actor: r.owner, order_id: null, payload: { from: false, to: true } },
      { actor: r.annahme, order_id: null, payload: { from: true, to: false } },
    ]);
  });
});

describe('race of two transactions', () => {
  it('reports a first transaction that fails instead of waiting for it forever', async () => {
    const r = await restaurant('Erste scheitert');
    const failing: Command = async () => {
      throw new Error('erfundener Fehler der ersten Transaktion');
    };
    await expect(race(r.tenantId, failing, switchTo(true, 'owner', r.owner))).rejects.toThrow(
      'erfundener Fehler der ersten Transaktion',
    );
    expect(await aiIntakeEvents(migrator, r.tenantId)).toEqual([]);
  });

  it('reports a second transaction that fails before it starts and leaves no lock open', async () => {
    const r = await restaurant('Zweite scheitert');
    await expect(
      race(
        r.tenantId,
        switchTo(true, 'owner', r.owner),
        switchTo(false, 'annahme', r.annahme),
        'keine-tenant-id',
      ),
    ).rejects.toThrow();
    // Die erste Transaktion ist freigegeben und durch: Ein weiterer Schalter wartet an keiner Sperre.
    expect(await withTenant(r.tenantId, switchTo(false, 'annahme', r.annahme))).toEqual({
      ok: true,
      changed: true,
    });
    expect(await aiIntakeRows(migrator, r.tenantId)).toEqual([{ enabled: false }]);
  });
});
