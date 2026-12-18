// Zwei Verbindungen ERZWINGEN, bevor das erste withTenant den (lazy) Pool erzeugt: Mit einer liefen die Transaktionen
// seriell, und die Zeilensperre wuerde nie belastet. Jede db.test-Datei hat einen eigenen Worker-Prozess.
process.env['FLOVU_PG_POOL_MAX'] = '2';

import { acknowledgeOrder, cancelOrder, recordUnacknowledgedPrint } from '@fluvo/core';
import { sql, type Tx, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  seedOrderableTenant,
  type DbClient,
  type OrderableTenant,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  afterPlaced,
  eventTypesOf,
  headOf,
  placeOrder,
  PRINT_STAFF,
} from './helpers/unacknowledged-print.js';

// Der Takt trifft auf einen zweiten Takt, auf das Quittieren und auf den Storno derselben Bestellung. Die erste
// Transaktion haelt ihre Sperre offen; freigegeben wird sie erst, wenn `pg_locks` zeigt, dass die zweite wartet. Ohne
// die Sperre der Bestellzeile saehe die zweite den alten Stand: zwei Ereignisse oder ein Druck nach dem Storno.

const PRINTED = 'order.printed_unacknowledged';
const deps = fixedDeps(afterPlaced(120_000));
const BLOCK_DEADLINE_MS = 4_000;

type Command = (tx: Tx) => Promise<unknown>;

function record(orderId: string): Command {
  return (tx) => recordUnacknowledgedPrint(tx, { order_id: orderId }, deps);
}

function acknowledge(orderId: string): Command {
  return (tx) =>
    acknowledgeOrder(tx, { order_id: orderId, role: 'annahme', actor: PRINT_STAFF }, deps);
}

function cancel(orderId: string): Command {
  return (tx) =>
    cancelOrder(
      tx,
      { order_id: orderId, role: 'annahme', actor: PRINT_STAFF, reason: 'kunde_abgesagt' },
      deps,
    );
}

interface Signal<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

function signal<T>(): Signal<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('recordUnacknowledgedPrint when two transactions really meet', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let shop: OrderableTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    shop = await seedOrderableTenant(migrator, 'Frist gleichzeitig');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function isWaiting(pid: number): Promise<boolean> {
    const res = await migrator.query(`select 1 from pg_locks where pid = $1 and not granted`, [
      pid,
    ]);
    return res.rows.length > 0;
  }

  // Die erste Transaktion haelt ihr Ergebnis offen, bis die zweite nachweislich auf eine Sperre wartet. Scheitert eine
  // vorher, endet das Treffen mit ihrem Fehler statt mit einer abgelaufenen Frist.
  async function meet(
    first: Command,
    second: Command,
  ): Promise<{ readonly first: unknown; readonly second: unknown }> {
    const gate = signal<void>();
    const held = signal<void>();
    const pidKnown = signal<number>();
    const firstDone = withTenant(shop.tenantId, async (tx) => {
      const result = await first(tx);
      held.resolve();
      await gate.promise;
      return result;
    });
    try {
      await Promise.race([held.promise, firstDone]);
      let settled = false;
      const secondDone = withTenant(shop.tenantId, async (tx) => {
        const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        pidKnown.resolve(Number(res.rows[0]?.pid));
        return second(tx);
      });
      const settle = (): void => {
        settled = true;
      };
      secondDone.then(settle, settle);
      const pid = await pidKnown.promise;
      const deadline = Date.now() + BLOCK_DEADLINE_MS;
      while (!(await isWaiting(pid))) {
        if (settled) {
          await secondDone;
          throw new Error('the second transaction finished without waiting for the first');
        }
        if (Date.now() > deadline) throw new Error('the second transaction never waited');
        await new Promise((resolve) => setImmediate(resolve));
      }
      gate.resolve();
      return { first: await firstDone, second: await secondDone };
    } finally {
      gate.resolve();
    }
  }

  it('two runs at the same time record one print', async () => {
    const orderId = await placeOrder(shop);

    const met = await meet(record(orderId), record(orderId));

    expect(met).toEqual({
      first: { ok: true, changed: true },
      second: { ok: true, changed: false },
    });
    expect(await eventTypesOf(reader, shop.tenantId, orderId)).toEqual(['order.created', PRINTED]);
  });

  it('the acknowledgement comes first: nothing is recorded', async () => {
    const orderId = await placeOrder(shop);

    const met = await meet(acknowledge(orderId), record(orderId));

    expect(met.first).toEqual({ ok: true, acknowledged: true, changed: true });
    expect(met.second).toEqual({ ok: false, error: 'acknowledged' });
    expect(await eventTypesOf(reader, shop.tenantId, orderId)).toEqual([
      'order.created',
      'order.acknowledged',
    ]);
  });

  it('the print comes first: the acknowledgement still goes through, one event each', async () => {
    const orderId = await placeOrder(shop);

    const met = await meet(record(orderId), acknowledge(orderId));

    expect(met.first).toEqual({ ok: true, changed: true });
    expect(met.second).toEqual({ ok: true, acknowledged: true, changed: true });
    expect(await eventTypesOf(reader, shop.tenantId, orderId)).toEqual([
      'order.created',
      PRINTED,
      'order.acknowledged',
    ]);
  });

  it('the cancellation comes first: nothing is recorded', async () => {
    const orderId = await placeOrder(shop);

    const met = await meet(cancel(orderId), record(orderId));

    expect(met.first).toMatchObject({ ok: true });
    expect(met.second).toEqual({ ok: false, error: 'not_open' });
    expect(await eventTypesOf(reader, shop.tenantId, orderId)).toEqual([
      'order.created',
      'order.cancelled',
    ]);
  });

  it('the print comes first: the cancellation still goes through and ends the order', async () => {
    const orderId = await placeOrder(shop);

    const met = await meet(record(orderId), cancel(orderId));

    expect(met.first).toEqual({ ok: true, changed: true });
    expect(met.second).toMatchObject({ ok: true });
    expect((await headOf(reader, shop.tenantId, orderId)).status).toBe('cancelled');
    expect(await eventTypesOf(reader, shop.tenantId, orderId)).toEqual([
      'order.created',
      PRINTED,
      'order.cancelled',
    ]);
  });
});
