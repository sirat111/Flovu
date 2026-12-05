import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withTenant, type Tx } from '@fluvo/db';
import { readReprintStates } from '@fluvo/module-printing';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { amendAddress } from './helpers/changed-bon-fixture.js';
import {
  NOW,
  printedOrder,
  read,
  seedReprintRestaurant,
  send,
  type Answer,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Ein offener Pflicht-Hinweis (ADR 0022 Punkt 9) steht schon in der Liste: Die Zeile einer Bestellung trägt dann
// `reprint_notice_open: true`, in der Übersicht und auf „Heute“ — nach derselben Ableitung wie das Detail, für alle
// Zeilen in einer Abfrage. Ohne offenen Hinweis fehlt das Feld. Gelesen als `fluvo_app` unter RLS. Erfundene Testdaten.

type Row = Record<string, unknown>;

const LATER = new Date(NOW.getTime() + 5 * 60_000);

describe('GET /api/orders marks orders with an open reprint notice', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function amend(f: ReprintRestaurant, orderId: string, quantity: number): Promise<Answer> {
    return send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: `list-amend-${randomUUID()}`,
        items: [{ item_id: f.restaurant.itemId, variant_id: f.restaurant.variantId, quantity }],
      },
    });
  }

  async function decide(
    f: ReprintRestaurant,
    orderId: string,
    amended: Answer,
    decision: 'printed' | 'driver_informed',
  ): Promise<void> {
    const notice: unknown =
      typeof amended.json === 'object' && amended.json !== null
        ? Reflect.get(amended.json, 'reprint_notice')
        : null;
    const seq =
      typeof notice === 'object' && notice !== null ? Reflect.get(notice, 'notice_seq') : null;
    const answer = await send(`/api/orders/${orderId}/reprint-decision`, {
      headers: { cookie: f.session.cookie },
      payload: { decision, notice_seq: seq, idempotency_key: `list-decide-${randomUUID()}` },
    });
    expect(answer.statusCode).toBe(200);
  }

  async function rows(f: ReprintRestaurant, view: 'open' | 'day'): Promise<Row[]> {
    const answer = await read(`/api/orders?view=${view}`, f.session.cookie);
    expect(answer.statusCode).toBe(200);
    const orders: unknown =
      typeof answer.json === 'object' && answer.json !== null
        ? Reflect.get(answer.json, 'orders')
        : null;
    if (!Array.isArray(orders)) throw new Error('test: no orders');
    return orders.filter((row): row is Row => typeof row === 'object' && row !== null);
  }

  function flagOf(list: readonly Row[], id: string): unknown {
    const row = list.find((entry) => entry.id === id);
    if (row === undefined) throw new Error('test: order not in the list');
    return row.reprint_notice_open;
  }

  it('the amended printed delivery is marked in the overview and on „Heute“, the others are not', async () => {
    const f = await seedReprintRestaurant(migrator);
    const changed = await printedOrder(f, 'delivery');
    const untouched = await printedOrder(f, 'delivery');
    const pickup = await printedOrder(f, 'takeaway');
    await amend(f, changed, 2);
    await amend(f, pickup, 2);

    for (const view of ['open', 'day'] as const) {
      const list = await rows(f, view);
      expect(flagOf(list, changed)).toBe(true);
      expect(flagOf(list, untouched)).toBeUndefined();
      expect(flagOf(list, pickup)).toBeUndefined();
    }
  });

  it('once the choice is recorded the mark is gone', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    const notice: unknown = (await amend(f, orderId, 2)).json;
    const seq =
      typeof notice === 'object' && notice !== null
        ? Reflect.get(Reflect.get(notice, 'reprint_notice') ?? {}, 'notice_seq')
        : null;
    await send(`/api/orders/${orderId}/reprint-decision`, {
      headers: { cookie: f.session.cookie },
      payload: {
        decision: 'driver_informed',
        notice_seq: seq,
        idempotency_key: `list-decide-${randomUUID()}`,
      },
    });

    expect(flagOf(await rows(f, 'open'), orderId)).toBeUndefined();
  });

  it('two restaurants: the open notice of A marks nothing in the list of B', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedOrder(a, 'delivery');
    const orderB = await printedOrder(b, 'delivery');
    await amend(a, orderA, 2);

    const listB = await rows(b, 'open');

    expect(listB.some((row) => row.id === orderA)).toBe(false);
    expect(flagOf(listB, orderB)).toBeUndefined();
    expect(flagOf(await rows(a, 'open'), orderA)).toBe(true);
  });

  it('two restaurants, day view: the open notice of A marks nothing in the day list of B', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedOrder(a, 'delivery');
    const orderB = await printedOrder(b, 'delivery');
    await amend(a, orderA, 2);

    const dayB = await rows(b, 'day');

    expect(dayB.some((row) => row.id === orderA)).toBe(false);
    expect(flagOf(dayB, orderB)).toBeUndefined();
    expect(flagOf(await rows(a, 'day'), orderA)).toBe(true);
  });

  it('a recorded choice with an unreadable amount does not break the list', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await amend(f, orderId, 2);
    // Ein Ereignis, das der Kern so nie schreibt: Der Betrag ist keine Zahl.
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
         values ($1, (select coalesce(max(seq), 0) + 1 from order_events where tenant_id = $1), $2,
                 'order.reprint_decision',
                 '{"decision":"driver_informed","to_total_cents":"zwölf"}'::jsonb, 'system',
                 '2026-10-06T10:00:01.000Z'::timestamptz)`,
        [f.tenantId, orderId],
      );
    });

    for (const view of ['open', 'day'] as const) {
      expect((await rows(f, view)).some((row) => row.id === orderId)).toBe(true);
    }
  });

  it('many open address notices: the list reads them in one query, without the versions of each order', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const orderId = await printedOrder(f, 'delivery');
      await amendAddress(f.restaurant, orderId, LATER);
      orderIds.push(orderId);
    }
    let queries = 0;

    await withTenant(f.tenantId, async (tx) => {
      const counting = new Proxy(tx, {
        get(target, property, receiver): unknown {
          if (property !== 'execute') return Reflect.get(target, property, receiver);
          return (query: Parameters<Tx['execute']>[0]) => {
            queries += 1;
            return target.execute(query);
          };
        },
      });
      const states = await readReprintStates(counting, { tenantId: f.tenantId, orderIds });
      for (const orderId of orderIds) {
        expect(states.get(orderId)?.notice).toMatchObject({ reason: 'address' });
      }
    });

    expect(queries).toBe(1);
  });

  it('an order whose items cannot be read does not break the list of its open address notice', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await amendAddress(f.restaurant, orderId, LATER);
    // Die Spalte erlaubt jedes JSON; der Kern verlangt ein Array und bricht beim Lesen der Positionen laut ab.
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `update order_items set options_snapshot = '{}'::jsonb
          where tenant_id = $1 and order_id = $2`,
        [f.tenantId, orderId],
      );
    });

    for (const view of ['open', 'day'] as const) {
      expect(flagOf(await rows(f, view), orderId)).toBe(true);
    }
  });

  it('reads the notices of many orders through the indexes of jobs and events, never by scanning a table', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderIds: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const orderId = await printedOrder(f, 'delivery');
      const answer = await amend(f, orderId, 2);
      orderIds.push(orderId);
      // Eine Bestellung mit „Drucken“: Der Plan liest dann auch, ob diese Wahl verfallen ist.
      if (i === 0) await decide(f, orderId, answer, 'printed');
    }
    // Ein Restaurant mit langer Geschichte: viele Ereignisse einer anderen Bestellung. Erst dann zeigt der Plan, ob je
    // Zeile der Liste nur die Ereignisse dieser Bestellung gelesen werden oder alle des Restaurants.
    const busy = await printedOrder(f, 'delivery');
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
         select $1, base.max_seq + n, $2, 'order.note_changed', '{}'::jsonb, 'system',
                '2026-10-06T09:00:00.000Z'::timestamptz
           from generate_series(1, 2000) as n,
                (select max(seq) as max_seq from order_events where tenant_id = $1) as base`,
        [f.tenantId, busy],
      );
      // Wie jedes Ereignis mit seiner Zustellung.
      await migrator.query(
        `insert into event_dispatch (tenant_id, event_id, status, dispatched_at)
         select tenant_id, id, 'dispatched', occurred_at from order_events
          where tenant_id = $1 and order_id = $2
         on conflict do nothing`,
        [f.tenantId, busy],
      );
      // Und viele Nachdrucke derselben Bestellung: So viele Aufträge, dass alles zu lesen teurer ist als der Index.
      await migrator.query(
        `insert into print_jobs (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key,
                                 status, triggered_by, created_at, fetched_at, confirmed_at)
         select j.tenant_id, j.order_id, j.device_id, j.copy_label, 'reprint', j.revision, 'busy-reprint-' || n,
                'printed', 'manual', j.created_at, j.fetched_at, j.confirmed_at
           from (select * from print_jobs where tenant_id = $1 and order_id = $2 limit 1) as j,
                generate_series(1, 2000) as n`,
        [f.tenantId, busy],
      );
    });
    // Mit Statistik hängt die Wahl des Planers an den Zeilen, nicht an der Reihenfolge der Testdateien.
    await migrator.query('analyze print_jobs');
    await migrator.query('analyze order_events');
    await migrator.query('analyze event_dispatch');
    const plans: string[] = [];

    // Ohne Zwang: Der Planer wählt mit Statistik selbst, und er soll die Indizes wählen.
    await withTenant(f.tenantId, async (tx) => {
      const explaining = new Proxy(tx, {
        get(target, property, receiver): unknown {
          if (property !== 'execute') return Reflect.get(target, property, receiver);
          return async (query: Parameters<Tx['execute']>[0]) => {
            const plan = await target.execute<{ 'QUERY PLAN': string }>(sql`explain ${query}`);
            plans.push(plan.rows.map((row) => row['QUERY PLAN']).join('\n'));
            return target.execute(query);
          };
        },
      });
      const states = await readReprintStates(explaining, { tenantId: f.tenantId, orderIds });
      expect(states.size).toBe(orderIds.length);
    });

    const plan = plans.join('\n');
    expect(plan).toContain('print_jobs_copy_newest_idx');
    expect(plan).toContain('order_events_tenant_order_seq_uq');
    expect(plan).not.toMatch(/Seq Scan on (print_jobs|order_events|event_dispatch)/);
    // Je Zeile der Liste nur Aufträge, Ereignisse und Zustellungen dieser Bestellung, nie alle des Restaurants: keine
    // Bedingung nur am Restaurant. Geräte sind je Restaurant eine Handvoll; wie der Planer sie liest, prüft der Test
    // nicht.
    const lines = plan.split('\n');
    const tenantOnly = lines.filter(
      (line, i) =>
        /Scan .* on (print_jobs|order_events|event_dispatch) /.test(lines[i - 1] ?? '') &&
        /Cond: \(tenant_id = [^)]*\)$/.test(line),
    );
    expect(tenantOnly).toEqual([]);
  });
});
