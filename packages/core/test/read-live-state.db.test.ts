import { readLiveState } from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { LIVE_STATE_CALLBACK_LIMIT, LiveStateSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Leseweg der Live-Meldung (ADR 0076): eine Anweisung fuer alles, damit Kennungen und Zahlen aus demselben Stand
// kommen, und ein Weg ueber die Indizes, weil jedes Tablet ihn alle paar Sekunden geht. Das Verhalten an echten
// Bestellungen und Zetteln prueft der Test der Route. Laufzeitrolle, erfundene Daten.

const NOW = TUESDAY_NOON_BERLIN;

// Zaehlt die Anweisungen und haelt auf Wunsch den Plan jeder Anweisung fest.
function watched(tx: Tx, plans?: string[]): { readonly tx: Tx; readonly count: () => number } {
  let count = 0;
  const proxy = new Proxy(tx, {
    get(target, property, receiver): unknown {
      if (property !== 'execute') return Reflect.get(target, property, receiver);
      return async (query: Parameters<Tx['execute']>[0]) => {
        count += 1;
        if (plans !== undefined) {
          const plan = await target.execute<{ 'QUERY PLAN': string }>(sql`explain ${query}`);
          plans.push(plan.rows.map((row) => row['QUERY PLAN']).join('\n'));
        }
        return target.execute(query);
      };
    },
  });
  return { tx: proxy, count: () => count };
}

describe('readLiveState', () => {
  let migrator: DbClient;
  let tenantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  beforeEach(async () => {
    tenantId = (await seedTenant(migrator)).id;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Viele Bestellungen mit je `events` Ereignissen, ohne den Kern-Befehl: Hier zaehlt nur die Menge.
  async function seedOrders(of: string, status: string, orders: number, events: number) {
    await runAsTenant(migrator, of, async () => {
      await migrator.query(
        `with placed as (
           insert into orders (tenant_id, order_number, order_type, status, business_date, channel, subtotal_cents,
                               total_cents)
           select $1::uuid, $2::text || '-' || n, 'pickup', $2::text, '2026-10-06', 'voice', 1000, 1000
             from generate_series(1, $3::int) as n
           returning tenant_id, id)
         insert into order_events (tenant_id, order_id, seq, type, actor)
         select tenant_id, id, seq, 'order.note_changed', 'system' from placed, generate_series(1, $4::int) as seq`,
        [of, status, orders, events],
      );
    });
  }

  async function seedTickets(of: string, count: number): Promise<readonly string[]> {
    return runAsTenant(migrator, of, async () => {
      const res = await migrator.query<{ id: string }>(
        `insert into callback_tickets (tenant_id, id, conversation_ref, reason, incomplete, created_at)
         select $1::uuid, gen_random_uuid(), gen_random_uuid(), 'other', false, $2::timestamptz + n * interval '1 second'
           from generate_series(1, $3::int) as n
         returning id, created_at`,
        [of, NOW, count],
      );
      return res.rows.map((row) => row.id);
    });
  }

  it('reads everything in one statement', async () => {
    await withTenant(tenantId, async (tx) => {
      const watch = watched(tx);
      LiveStateSchema.parse(await readLiveState(watch.tx, NOW));
      expect(watch.count()).toBe(1);
    });
  });

  it('names the newest tickets first, caps the ids and counts all of them', async () => {
    const oldestFirst = await seedTickets(tenantId, LIVE_STATE_CALLBACK_LIMIT + 3);
    const state = await withTenant(tenantId, (tx) => readLiveState(tx, NOW));
    expect(LiveStateSchema.parse(state)).toEqual(state);
    expect(state.open_callback_count).toBe(LIVE_STATE_CALLBACK_LIMIT + 3);
    expect(state.open_callback_ids).toEqual([...oldestFirst].reverse().slice(0, -3));
  });

  it('a ticket beyond the cap still changes the revision', async () => {
    const [oldest] = await seedTickets(tenantId, LIVE_STATE_CALLBACK_LIMIT + 3);
    const before = await withTenant(tenantId, (tx) => readLiveState(tx, NOW));
    await withTenant(tenantId, (tx) =>
      tx.execute(sql`delete from callback_tickets where id = ${oldest}`),
    );
    const after = await withTenant(tenantId, (tx) => readLiveState(tx, NOW));
    expect(after.open_callback_ids).toEqual(before.open_callback_ids);
    expect(after.callbacks_revision).not.toBe(before.callbacks_revision);
  });

  it('orders and tickets of another restaurant count for that one only', async () => {
    const other = (await seedTenant(migrator)).id;
    const empty = await withTenant(tenantId, (tx) => readLiveState(tx, NOW));
    await seedOrders(other, 'received', 2, 1);
    await seedTickets(other, 2);
    expect(await withTenant(tenantId, (tx) => readLiveState(tx, NOW))).toEqual(empty);
    expect(empty).toMatchObject({
      ringing_count: 0,
      open_callback_ids: [],
      open_callback_count: 0,
    });
    expect(await withTenant(other, (tx) => readLiveState(tx, NOW))).toMatchObject({
      ringing_count: 2,
      open_callback_count: 2,
    });
  });

  it('reads only the events of the open orders, through the indexes', async () => {
    // Ein Restaurant mit langer Geschichte und wenigen offenen Bestellungen.
    await seedOrders(tenantId, 'delivered', 3_000, 4);
    await seedOrders(tenantId, 'received', 5, 4);
    // Mit Statistik haengt die Wahl des Planers an den Zeilen, nicht an der Reihenfolge der Testdateien.
    await migrator.query('analyze orders');
    await migrator.query('analyze order_events');

    const plans: string[] = [];
    await withTenant(tenantId, async (tx) => {
      const state = await readLiveState(watched(tx, plans).tx, NOW);
      expect(state.ringing_count).toBe(5);
    });

    const plan = plans.join('\n');
    expect(plan).toContain('orders_tenant_status_idx');
    expect(plan).toContain('order_events_tenant_order_seq_uq');
    expect(plan).not.toMatch(/Seq Scan on (orders|order_events)/);
    // Je offener Bestellung nur ihre Ereignisse, nie alle des Restaurants: keine Bedingung nur am Restaurant.
    const lines = plan.split('\n');
    const tenantOnly = lines.filter(
      (line, i) =>
        /Scan .*order_events/.test(lines[i - 1] ?? '') &&
        /Cond: \(tenant_id = [^)]*\)+$/.test(line),
    );
    expect(tenantOnly, plan).toEqual([]);
  });
});
