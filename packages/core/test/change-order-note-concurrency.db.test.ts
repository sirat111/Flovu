// Zwei Verbindungen ERZWINGEN, bevor das erste withTenant den (lazy) Pool erzeugt: Mit einer liefen die
// Transaktionen seriell, und die Zeilensperre wuerde nie belastet. Jede db.test-Datei hat einen eigenen
// Worker-Prozess.
process.env['FLOVU_PG_POOL_MAX'] = '2';

import { advanceOrder, changeOrderNote, createOrder } from '@fluvo/core';
import { sql, type Tx, withTenant } from '@fluvo/db';
import type { ChangeOrderNoteInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Zwei Geraete treffen wirklich aufeinander: Die erste Transaktion haelt ihre Sperre offen, die zweite
// laeuft los. Der Test gibt die erste erst frei, wenn `pg_locks` zeigt, dass die zweite wartet. Ohne die
// Sperre der Bestellzeile saehe die zweite den alten Stand und schriebe doppelt.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000726';
const FIRST = 'Erstes Geraet (erfunden)';
const SECOND = 'Zweites Geraet (erfunden)';
const BLOCK_DEADLINE_MS = 4000;
const POLL_MS = 5;

describe('changeOrderNote when two transactions really meet', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let tenantId: string;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Notiz parallel (erfunden)' });
    tenantId = tenant.id;
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId));
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function order(): Promise<string> {
    const result = await withTenant(tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `note-conc-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function command(
    orderId: string,
    note: string,
    extra: Partial<ChangeOrderNoteInput> = {},
  ): ChangeOrderNoteInput {
    return {
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: `note-conc-${randomUUID()}`,
      note,
      ...extra,
    };
  }

  // Erste Transaktion haelt ihr Ergebnis offen, bis die zweite nachweislich auf eine Sperre wartet.
  async function meet<A, B>(first: (tx: Tx) => Promise<A>, second: (tx: Tx) => Promise<B>) {
    let release = (): void => {};
    let markHeld = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = new Promise<void>((resolve) => {
      markHeld = resolve;
    });
    const firstDone = withTenant(tenantId, async (tx) => {
      const result = await first(tx);
      markHeld();
      await gate;
      return result;
    });
    try {
      await held;
      let markPid = (_pid: number): void => {};
      const pidKnown = new Promise<number>((resolve) => {
        markPid = resolve;
      });
      const secondDone = withTenant(tenantId, async (tx) => {
        const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        markPid(Number(res.rows[0]?.pid));
        return second(tx);
      });
      const pid = await pidKnown;
      const deadline = Date.now() + BLOCK_DEADLINE_MS;
      for (;;) {
        const waiting = await migrator.query(
          `select 1 from pg_locks where pid = $1 and not granted`,
          [pid],
        );
        if (waiting.rows.length > 0) break;
        if (Date.now() > deadline) {
          secondDone.catch(() => {});
          throw new Error('Die zweite Transaktion hat nie auf eine Sperre gewartet');
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
      release();
      return { first: await firstDone, second: await secondDone };
    } finally {
      release();
    }
  }

  async function stateOf(orderId: string) {
    return runAsTenant(reader, tenantId, async () => {
      const details = await reader.query<{ note: string | null }>(
        `select note from order_customer_details where order_id = $1`,
        [orderId],
      );
      const events = await reader.query<{ type: string }>(
        `select type from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return { note: details.rows[0]?.note, events: events.rows.map((e) => e.type) };
    });
  }

  it('two devices with different keys: both count, the later one stands, two events', async () => {
    const id = await order();

    const met = await meet(
      (tx) => changeOrderNote(tx, command(id, FIRST), deps),
      (tx) => changeOrderNote(tx, command(id, SECOND), deps),
    );

    expect(met.first).toEqual({ ok: true, changed: true });
    expect(met.second).toEqual({ ok: true, changed: true });
    expect(await stateOf(id)).toEqual({
      note: SECOND,
      events: ['order.created', 'order.note_changed', 'order.note_changed'],
    });
  });

  it('a double tap with the same key in parallel: one change, one event, no error', async () => {
    const id = await order();
    const key = `note-conc-tap-${randomUUID()}`;

    const met = await meet(
      (tx) => changeOrderNote(tx, command(id, FIRST, { idempotency_key: key }), deps),
      (tx) => changeOrderNote(tx, command(id, FIRST, { idempotency_key: key }), deps),
    );

    expect(met.first).toEqual({ ok: true, changed: true });
    expect(met.second).toEqual({ ok: true, changed: false });
    expect(await stateOf(id)).toEqual({
      note: FIRST,
      events: ['order.created', 'order.note_changed'],
    });
  });

  it('an order ended while waiting gives not_amendable and keeps the note', async () => {
    const id = await order();

    const met = await meet(
      (tx) =>
        advanceOrder(tx, { order_id: id, role: 'annahme', actor: STAFF, to: 'handed_over' }, deps),
      (tx) => changeOrderNote(tx, command(id, FIRST), deps),
    );

    expect(met.first).toMatchObject({ ok: true, status: 'handed_over' });
    expect(met.second).toEqual({ ok: false, error: 'not_amendable' });
    expect((await stateOf(id)).note).toBeUndefined();
  });
});
