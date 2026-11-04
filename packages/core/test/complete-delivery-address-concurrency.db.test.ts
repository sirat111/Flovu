// Zwei Verbindungen ERZWINGEN, bevor das erste withTenant den (lazy) Pool erzeugt: Mit einer liefen die
// Transaktionen seriell, und die Zeilensperre wuerde nie belastet. Jede db.test-Datei hat einen eigenen
// Worker-Prozess.
process.env['FLUVO_PG_POOL_MAX'] = '2';

import {
  advanceOrder,
  amendOrder,
  cancelOrder,
  completeDeliveryAddress,
  createOrder,
} from '@fluvo/core';
import { sql, type Tx, withTenant } from '@fluvo/db';
import type { CancelOrderInput, CompleteDeliveryAddressInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Zwei Geraete treffen wirklich aufeinander: Die erste Transaktion haelt ihre Sperre offen, die zweite
// laeuft los und wird erst freigegeben, wenn `pg_locks` zeigt, dass sie wartet. So haengt das Ergebnis
// nicht am Zufall der Reihenfolge. Dazu ein frei laufender Durchgang ohne Schranke.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF_ONE = 'user:0a11ce00-0000-4000-8000-000000000381';
const STAFF_TWO = 'user:0a11ce00-0000-4000-8000-000000000382';
const POSTAL = '99Q51';
const FIRST = { street: 'Erstgeraet-Gasse (erfunden)', house_number: '11Q' } as const;
const SECOND = { street: 'Zweitgeraet-Gasse (erfunden)', house_number: '22Q' } as const;
const END_NOTE = 'Grund beim Storno (erfunden)';
const FREE_RUNS = 12;
const BLOCK_DEADLINE_MS = 4000;
const POLL_MS = 5;

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

// Die erste Transaktion: `run` ist durch, sie haelt aber bis `release` offen.
interface Holder<T> {
  readonly done: Promise<T>;
  readonly held: Promise<void>;
  readonly release: () => void;
}

describe('completeDeliveryAddress when two transactions really meet', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let f: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Parallel (erfunden)' });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Zone Parallel (erfunden)',
      deliveryFeeCents: 300,
      minOrderCents: 0,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: POSTAL });
    f = { tenantId: tenant.id, itemId, variantId };
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function gapOrder(): Promise<string> {
    const result = await withTenant(f.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'manual',
          actor: STAFF_ONE,
          idempotency_key: `complete-conc-${randomUUID()}`,
          items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
          delivery_address: { postal_code: POSTAL },
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function command(
    orderId: string,
    values: { readonly street: string; readonly house_number: string },
    extra: Partial<CompleteDeliveryAddressInput> = {},
  ): CompleteDeliveryAddressInput {
    return {
      order_id: orderId,
      role: 'annahme',
      actor: STAFF_ONE,
      idempotency_key: `complete-conc-${randomUUID()}`,
      ...values,
      ...extra,
    };
  }

  function holdOpen<T>(run: (tx: Tx) => Promise<T>): Holder<T> {
    let release = (): void => {};
    let markHeld = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = new Promise<void>((resolve) => {
      markHeld = resolve;
    });
    const done = withTenant(f.tenantId, async (tx) => {
      const result = await run(tx);
      markHeld();
      await gate;
      return result;
    });
    return { done, held, release };
  }

  // Startet die zweite Transaktion und kehrt zurueck, sobald sie nachweislich auf eine Sperre wartet.
  async function startBlocked<T>(
    run: (tx: Tx) => Promise<T>,
  ): Promise<{ readonly done: Promise<T> }> {
    let markPid = (_pid: number): void => {};
    const pidKnown = new Promise<number>((resolve) => {
      markPid = resolve;
    });
    const done = withTenant(f.tenantId, async (tx) => {
      const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      markPid(Number(res.rows[0]?.pid));
      return run(tx);
    });
    // Scheitert die Transaktion vor der ersten Abfrage, kaeme die Nummer nie.
    const pid = await Promise.race([
      pidKnown,
      done.then(() => {
        throw new Error('Die zweite Transaktion endete, bevor sie ihre Nummer nannte');
      }),
    ]);
    const deadline = Date.now() + BLOCK_DEADLINE_MS;
    for (;;) {
      const waiting = await migrator.query(
        `select 1 from pg_locks where pid = $1 and not granted`,
        [pid],
      );
      // Im Objekt, weil `async` ein zurueckgegebenes Promise abwarten wuerde: Die zweite Transaktion wartet
      // aber auf die erste, und die wird erst danach freigegeben.
      if (waiting.rows.length > 0) return { done };
      if (Date.now() > deadline) {
        // Damit ein Durchlaufen ohne Warten als Befund scheitert, nicht als Zeitueberschreitung. Ein
        // `await done` waere selbst ein Haenger, wenn sie unbemerkt doch auf die erste wartet: `meet`
        // gibt die erste erst danach frei. Den Rest raeumt dessen `finally`-Zweig auf.
        done.catch(() => {});
        throw new Error('Die zweite Transaktion hat nie auf eine Sperre gewartet');
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  async function meet<A, B>(
    first: (tx: Tx) => Promise<A>,
    second: (tx: Tx) => Promise<B>,
  ): Promise<{ readonly first: A; readonly second: PromiseSettledResult<B> }> {
    const holder = holdOpen(first);
    try {
      await Promise.race([holder.held, holder.done]);
      const waiting = await startBlocked(second);
      holder.release();
      const [settled] = await Promise.allSettled([waiting.done]);
      return { first: await holder.done, second: settled };
    } finally {
      holder.release();
    }
  }

  function cancelCommand(orderId: string): CancelOrderInput {
    return {
      order_id: orderId,
      role: 'annahme',
      actor: STAFF_TWO,
      reason: 'sonstiges',
      note: END_NOTE,
    };
  }

  async function endNoteOf(orderId: string): Promise<string | null | undefined> {
    return runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<{ note: string | null }>(
        `select end_reason_note as note from order_customer_details where order_id = $1`,
        [orderId],
      );
      return res.rows[0]?.note;
    });
  }

  async function stateOf(orderId: string) {
    return runAsTenant(reader, f.tenantId, async () => {
      const details = await reader.query<{ street: string | null; house: string | null }>(
        `select delivery_street as street, delivery_house_number as house
           from order_customer_details where order_id = $1`,
        [orderId],
      );
      const events = await reader.query<{ type: string }>(
        `select type from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      const head = await reader.query<{ revision: string; status: string }>(
        `select current_revision::text as revision, status from orders where id = $1`,
        [orderId],
      );
      return {
        street: details.rows[0]?.street,
        house: details.rows[0]?.house,
        events: events.rows.map((e) => e.type),
        revision: Number(head.rows[0]?.revision),
        status: head.rows[0]?.status,
      };
    });
  }

  const COMPLETED = ['order.created', 'order.delivery_address_completed'];

  it('two devices with different keys and values: the one holding the lock wins, the other gets not_pending', async () => {
    const id = await gapOrder();

    const met = await meet(
      (tx) => completeDeliveryAddress(tx, command(id, FIRST), deps),
      (tx) => completeDeliveryAddress(tx, command(id, SECOND, { actor: STAFF_TWO }), deps),
    );

    expect(met.first).toEqual({ ok: true, changed: true });
    expect(met.second).toEqual({
      status: 'fulfilled',
      value: { ok: false, error: 'not_pending' },
    });
    expect(await stateOf(id)).toMatchObject({
      street: FIRST.street,
      house: FIRST.house_number,
      events: COMPLETED,
    });
  });

  it('a double tap with the same key in parallel: one change, one event, no error', async () => {
    const id = await gapOrder();
    const key = `complete-conc-tap-${randomUUID()}`;

    const met = await meet(
      (tx) => completeDeliveryAddress(tx, command(id, FIRST, { idempotency_key: key }), deps),
      (tx) => completeDeliveryAddress(tx, command(id, FIRST, { idempotency_key: key }), deps),
    );

    expect(met.first).toEqual({ ok: true, changed: true });
    expect(met.second).toEqual({ status: 'fulfilled', value: { ok: true, changed: false } });
    expect((await stateOf(id)).events).toEqual(COMPLETED);
  });

  it('the same key on two orders in parallel: the second fails and leaves its order untouched', async () => {
    const one = await gapOrder();
    const two = await gapOrder();
    const key = `complete-conc-cross-${randomUUID()}`;

    const met = await meet(
      (tx) => completeDeliveryAddress(tx, command(one, FIRST, { idempotency_key: key }), deps),
      (tx) => completeDeliveryAddress(tx, command(two, SECOND, { idempotency_key: key }), deps),
    );

    expect(met.first).toEqual({ ok: true, changed: true });
    expect(met.second).toEqual({
      status: 'rejected',
      reason: expect.objectContaining({ message: expect.stringMatching(/idempotency_key/) }),
    });
    expect(await stateOf(two)).toMatchObject({
      street: null,
      house: null,
      events: ['order.created'],
    });
  });

  it('an order ended while waiting gives not_open and keeps the gap', async () => {
    const id = await gapOrder();

    const met = await meet(
      (tx) =>
        advanceOrder(
          tx,
          { order_id: id, role: 'annahme', actor: STAFF_ONE, to: 'delivered' },
          deps,
        ),
      (tx) => completeDeliveryAddress(tx, command(id, SECOND), deps),
    );

    expect(met.first).toMatchObject({ ok: true, status: 'delivered' });
    expect(met.second).toEqual({ status: 'fulfilled', value: { ok: false, error: 'not_open' } });
    expect(await stateOf(id)).toMatchObject({ street: null, house: null, status: 'delivered' });
  });

  it('an order cancelled with a note while waiting gives not_open, the note stays', async () => {
    const id = await gapOrder();

    const met = await meet(
      (tx) => cancelOrder(tx, cancelCommand(id), deps),
      (tx) => completeDeliveryAddress(tx, command(id, SECOND), deps),
    );

    expect(met.first).toMatchObject({ ok: true, status: 'cancelled' });
    expect(met.second).toEqual({ status: 'fulfilled', value: { ok: false, error: 'not_open' } });
    expect(await stateOf(id)).toMatchObject({ street: null, house: null, status: 'cancelled' });
    expect(await endNoteOf(id)).toBe(END_NOTE);
  });

  it('a cancellation with a note waiting for the completion goes through and keeps both', async () => {
    const id = await gapOrder();

    const met = await meet(
      (tx) => completeDeliveryAddress(tx, command(id, FIRST), deps),
      (tx) => cancelOrder(tx, cancelCommand(id), deps),
    );

    expect(met.first).toEqual({ ok: true, changed: true });
    expect(met.second).toMatchObject({ status: 'fulfilled', value: { ok: true } });
    expect(await stateOf(id)).toMatchObject({
      street: FIRST.street,
      house: FIRST.house_number,
      status: 'cancelled',
    });
    expect(await endNoteOf(id)).toBe(END_NOTE);
  });

  it('delivering while the completion holds the lock goes through and keeps the address', async () => {
    const id = await gapOrder();

    const met = await meet(
      (tx) => completeDeliveryAddress(tx, command(id, FIRST), deps),
      (tx) =>
        advanceOrder(
          tx,
          { order_id: id, role: 'annahme', actor: STAFF_TWO, to: 'delivered' },
          deps,
        ),
    );

    expect(met.first).toEqual({ ok: true, changed: true });
    expect(met.second).toMatchObject({
      status: 'fulfilled',
      value: { ok: true, status: 'delivered' },
    });
    expect(await stateOf(id)).toMatchObject({
      street: FIRST.street,
      house: FIRST.house_number,
      status: 'delivered',
      events: [...COMPLETED, 'order.delivered'],
    });
  });

  it('an address set by amendOrder while waiting gives not_pending and is not overwritten', async () => {
    const id = await gapOrder();

    const met = await meet(
      (tx) =>
        amendOrder(
          tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF_ONE,
            idempotency_key: `amend-conc-${randomUUID()}`,
            order_type: 'delivery',
            delivery_address: { ...FIRST, postal_code: POSTAL },
          },
          deps,
        ),
      (tx) => completeDeliveryAddress(tx, command(id, SECOND), deps),
    );

    expect(met.first).toMatchObject({ ok: true, revision: 2 });
    expect(met.second).toEqual({ status: 'fulfilled', value: { ok: false, error: 'not_pending' } });
    expect(await stateOf(id)).toMatchObject({
      street: FIRST.street,
      house: FIRST.house_number,
      revision: 2,
    });
  });

  it('an amendment waiting for the completion goes through and keeps the completed address', async () => {
    const id = await gapOrder();

    const met = await meet(
      (tx) => completeDeliveryAddress(tx, command(id, FIRST), deps),
      (tx) =>
        amendOrder(
          tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF_TWO,
            idempotency_key: `amend-conc-${randomUUID()}`,
            items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 2 }],
          },
          deps,
        ),
    );

    expect(met.first).toEqual({ ok: true, changed: true });
    expect(met.second).toMatchObject({
      status: 'fulfilled',
      value: { ok: true, revision: 2, changed: true },
    });
    expect(await stateOf(id)).toMatchObject({
      street: FIRST.street,
      house: FIRST.house_number,
      revision: 2,
      events: [...COMPLETED, 'order.amended'],
    });
  });

  it('free running without a gate: on every order exactly one wins and its values stay together', async () => {
    for (let run = 0; run < FREE_RUNS; run += 1) {
      const id = await gapOrder();

      const results = await Promise.all([
        withTenant(f.tenantId, (tx) => completeDeliveryAddress(tx, command(id, FIRST), deps)),
        withTenant(f.tenantId, (tx) => completeDeliveryAddress(tx, command(id, SECOND), deps)),
      ]);

      const winners = results.filter((result) => result.ok && result.changed);
      expect(winners).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, error: 'not_pending' }]);
      const state = await stateOf(id);
      expect(state.events).toEqual(COMPLETED);
      expect([
        [FIRST.street, FIRST.house_number],
        [SECOND.street, SECOND.house_number],
      ]).toContainEqual([state.street, state.house]);
    }
  });
});
