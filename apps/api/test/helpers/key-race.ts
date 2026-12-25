import { sql, withTenant, type Tx } from '@fluvo/db';
import type { DbClient } from '@fluvo/db/testing';
import type { LightMyRequestResponse } from 'fastify';

// Derselbe Idempotenz-Schluessel im selben Augenblick in zwei Anfragen, ohne feste Wartezeit: Die erste laeuft im Test
// und haelt ihre Transaktion nach dem Befehl offen, bis die zweite (ueber die Route) nachweislich an deren Sperre wartet
// (`pg_blocking_pids`). Endet die zweite vorher, bricht der Helfer sofort mit ihrem Status und Body ab, statt bis zur
// Frist auf eine Sperre zu warten, die nie kommt. Braucht einen Pool mit mehr als einer Verbindung
// (`FLOVU_PG_POOL_MAX`, vor dem ersten `withTenant` gesetzt).

const LOCK_WAIT_LIMIT_MS = 10_000;

export interface Gate {
  readonly wait: Promise<void>;
  readonly open: () => void;
}

export function gate(): Gate {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

async function pidOf(tx: Tx): Promise<number> {
  const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  const pid = res.rows[0]?.pid;
  if (pid === undefined) throw new Error('test: no backend pid');
  return Number(pid);
}

// Wartet, bis irgendeine Verbindung an einer Sperre der Verbindung `holder` haengt, oder bis `stopped()` sagt, dass
// niemand mehr darauf wartet.
export async function untilBlockedBy(
  migrator: DbClient,
  holder: number,
  stopped: () => boolean,
): Promise<void> {
  const deadline = Date.now() + LOCK_WAIT_LIMIT_MS;
  while (Date.now() < deadline && !stopped()) {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`,
      [holder],
    );
    if (Number(res.rows[0]?.n ?? '0') > 0) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  if (!stopped()) {
    throw new Error(
      `test: no request waits on connection ${holder} after ${LOCK_WAIT_LIMIT_MS} ms`,
    );
  }
}

export async function raceSameKey<T>(
  migrator: DbClient,
  tenantId: string,
  first: (tx: Tx) => Promise<T>,
  second: () => Promise<LightMyRequestResponse>,
): Promise<{ readonly first: T; readonly response: LightMyRequestResponse }> {
  const holding = gate();
  const release = gate();
  let holder = 0;
  const running = withTenant(tenantId, async (tx) => {
    holder = await pidOf(tx);
    const result = await first(tx);
    holding.open();
    await release.wait;
    return result;
  });
  await Promise.race([holding.wait, running.then(() => undefined)]);
  const response = second();
  let answered = false;
  try {
    const early = await Promise.race([
      untilBlockedBy(migrator, holder, () => answered).then(() => undefined),
      response.then((res) => {
        answered = true;
        return res;
      }),
    ]);
    if (early !== undefined) {
      throw new Error(
        `test: the request ended before it waited on the lock (${early.statusCode}: ${early.body})`,
      );
    }
  } catch (error) {
    // Der Test bricht hier ab; ein spaeterer Fehler der beiden Anfragen soll die Ursache nicht als unbehandelte
    // Ablehnung verdecken.
    void running.catch(() => undefined);
    void response.catch(() => undefined);
    throw error;
  } finally {
    answered = true;
    release.open();
  }
  return { first: await running, response: await response };
}
