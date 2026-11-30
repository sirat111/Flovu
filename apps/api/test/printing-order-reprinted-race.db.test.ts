// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen die gehaltene Transaktion des
// Tests und der Durchlauf des Verteilers wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { runDispatchPass, type DispatchPassSummary } from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createModuleRegistry } from '../src/modules.js';
import { gate } from './helpers/key-race.js';
import {
  placePrintedOrder,
  printJobsOf,
  seedPrinter,
  seedPrintingRestaurant,
} from './helpers/printing-fixture.js';
import {
  changeNote,
  outboxOf,
  printingWarnings,
  printNextJob,
  reprintedEventIds,
  tapReprint,
} from './helpers/reprint-fixture.js';

// Ein anderer Weg legt fuer dasselbe Exemplar einen offenen Auftrag an, waehrend der Nachdruck-Handler seinen schreibt
// (ADR 0056 Punkt 6, partieller Index `print_jobs_open_copy_uq`): Die Vorab-Pruefung des Handlers sieht den noch nicht
// festgeschriebenen Auftrag nicht, sein Einfuegen wartet am Index und scheitert nach dem Commit des anderen mit einer
// Unique-Verletzung. Der Handler behandelt genau diese als „uebersprungen“: Er wirft nicht, die Transaktion des
// Verteilers bleibt benutzbar, die Zustellung ist erledigt, und das juengere Ereignis derselben Bestellung geht im
// selben Durchlauf hinaus. Die Reihenfolge erzwingt der Test ohne feste Wartezeit ueber `pg_blocking_pids`.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const LOCK_WAIT_LIMIT_MS = 10_000;

async function pidOf(tx: Tx): Promise<number> {
  const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  const pid = res.rows[0]?.pid;
  if (pid === undefined) throw new Error('test: no backend pid');
  return Number(pid);
}

// Wahr, sobald irgendeine Verbindung an einer Sperre von `holder` wartet; falsch, wenn `stopped()` vorher meldet,
// dass niemand mehr warten wird.
async function waitedOn(
  migrator: DbClient,
  holder: number,
  stopped: () => boolean,
): Promise<boolean> {
  const deadline = Date.now() + LOCK_WAIT_LIMIT_MS;
  while (Date.now() < deadline && !stopped()) {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`,
      [holder],
    );
    if (Number(res.rows[0]?.n ?? '0') > 0) return true;
    await new Promise((resolve) => setImmediate(resolve));
  }
  return false;
}

describe('a reprint job meets an open job of the same copy committed at the same moment', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  it('skips the reprint without failing, keeps the transaction usable and delivers the younger event', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Nachdruck gleichzeitig');
    const printer = await seedPrinter(migrator, restaurant.tenantId, {
      createdAt: new Date('2026-09-01T08:00:00.000Z'),
    });
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await tapReprint(restaurant.tenantId, orderId, 'single', T1);
    await changeNote(restaurant.tenantId, orderId, T1);
    const [eventId] = await reprintedEventIds(reader, restaurant.tenantId, orderId);
    const heldKey = `held:${randomUUID()}`;

    // Die gehaltene Transaktion legt den offenen Auftrag als `fluvo_app` an und schreibt ihn erst fest, wenn der
    // Verteiler nachweislich an ihr wartet.
    const holding = gate();
    const release = gate();
    let holder = 0;
    const held = withTenant(restaurant.tenantId, async (tx) => {
      holder = await pidOf(tx);
      await tx.execute(sql`
        insert into print_jobs
          (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, status, triggered_by)
        values
          (${restaurant.tenantId}, ${orderId}, ${printer}, 'single', 'reprint', 1, ${heldKey}, 'queued', 'manual')
      `);
      holding.open();
      await release.wait;
    });
    await holding.wait;

    let summary: DispatchPassSummary | undefined;
    let blocked = false;
    const warnings = await printingWarnings(async () => {
      let finished = false;
      const running = runDispatchPass(createModuleRegistry(), {
        now: () => T1,
        listTenants: () => Promise.resolve([restaurant.tenantId]),
      }).finally(() => {
        finished = true;
      });
      try {
        blocked = await waitedOn(migrator, holder, () => finished);
      } finally {
        release.open();
      }
      await held;
      summary = await running;
    });

    // Ohne die Wartestelle haette der Test den Weg ueber die Unique-Verletzung nicht erreicht.
    expect(blocked).toBe(true);
    expect(summary).toMatchObject({ dispatched: 2, errored: 0 });
    expect(await outboxOf(reader, restaurant.tenantId, orderId)).toEqual([
      { type: 'order.created', status: 'dispatched', attempts: 0 },
      { type: 'order.reprinted', status: 'dispatched', attempts: 0 },
      { type: 'order.note_changed', status: 'dispatched', attempts: 0 },
    ]);
    const open = (await printJobsOf(reader, restaurant.tenantId, orderId)).filter(
      (job) => job.status === 'queued',
    );
    expect(open.map((job) => job.idempotency_key)).toEqual([heldKey]);
    expect(warnings).toEqual([
      {
        level: 'warn',
        event: 'print_reprint_skipped',
        reason: 'open_copy_job',
        tenant_id: restaurant.tenantId,
        order_id: orderId,
        event_id: eventId,
        copy_label: 'single',
      },
    ]);
  });
});
