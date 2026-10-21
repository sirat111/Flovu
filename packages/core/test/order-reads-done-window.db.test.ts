import { readTodayOrders } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Decision C (2026-10-21): „erledigt heute" = Bestellungen, deren JUENGSTES Endereignis im heutigen
// Geschaeftstag liegt (Zeitzone + Tagesgrenze). Der Geschaeftstag der Bestellung zaehlt dafuer nicht
// mehr. Hier roh ueber die Eigentuemer-Rolle, mit festgelegter `occurred_at` relativ zur
// hereingereichten Uhr (deterministisch). Europe/Berlin, Tagesgrenze 04:00 →
// heutiges Fenster [2026-10-06 02:00Z, 2026-10-07 02:00Z).

const NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Europe/Berlin → Geschaeftstag 2026-10-06
const WITHIN_TODAY = '2026-10-06T09:00:00.000Z'; // im heutigen Fenster
const YESTERDAY = '2026-10-05T09:00:00.000Z'; // im gestrigen Fenster

describe('readTodayOrders(done) — ended within today (Decision C)', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function insertOrder(businessDate: string, status: string): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', $4, $5::date, 'manual', 795, 795)`,
        [id, tenant.id, id, status, businessDate],
      );
    });
    return id;
  }

  async function insertEvent(
    orderId: string,
    seq: number,
    type: string,
    occurredAt: string,
    reasonCode?: string,
  ): Promise<void> {
    const payload =
      reasonCode === undefined
        ? { from: 'received', to: type.replace('order.', '') }
        : { from: 'handed_over', to: 'cancelled', reason_code: reasonCode };
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
         values ($1, $2, $3, $4, $5::jsonb, 'user:test', $6::timestamptz)`,
        [tenant.id, seq, orderId, type, JSON.stringify(payload), occurredAt],
      );
    });
  }

  async function doneIds(): Promise<readonly string[]> {
    const page = await withTenant(tenant.id, (tx) => readTodayOrders(tx, 'done', NOW));
    return page.orders.map((o) => o.id);
  }

  it('shows an order created yesterday but ended today; hides one ended yesterday', async () => {
    // Gestern angelegt, HEUTE übergeben → erscheint (business_date des Auftrags zählt nicht).
    const endedToday = await insertOrder('2026-10-05', 'handed_over');
    await insertEvent(endedToday, 1, 'order.handed_over', WITHIN_TODAY);
    // Gestern angelegt, GESTERN geliefert → fehlt.
    const endedYesterday = await insertOrder('2026-10-05', 'delivered');
    await insertEvent(endedYesterday, 1, 'order.delivered', YESTERDAY);
    // Heute angelegt, heute übergeben → erscheint (Kontrolle).
    const createdToday = await insertOrder('2026-10-06', 'handed_over');
    await insertEvent(createdToday, 1, 'order.handed_over', WITHIN_TODAY);

    const ids = await doneIds();
    expect(ids).toContain(endedToday);
    expect(ids).toContain(createdToday);
    expect(ids).not.toContain(endedYesterday);

    const page = await withTenant(tenant.id, (tx) => readTodayOrders(tx, 'done', NOW));
    const row = page.orders.find((o) => o.id === endedToday);
    // business_date des Auftrags bleibt der Vortag, obwohl heute erledigt.
    expect(row?.business_date).toBe('2026-10-05');
  });

  it('an owner cancellation from an end state today counts as ended today (latest event wins)', async () => {
    const order = await insertOrder('2026-10-05', 'cancelled');
    await insertEvent(order, 1, 'order.handed_over', YESTERDAY); // gestern übergeben
    await insertEvent(order, 2, 'order.cancelled', WITHIN_TODAY, 'reklamation'); // heute storniert

    const page = await withTenant(tenant.id, (tx) => readTodayOrders(tx, 'done', NOW));
    const row = page.orders.find((o) => o.id === order);
    expect(row).toBeDefined();
    expect(row?.status).toBe('cancelled');
    expect(row?.reason_code).toBe('reklamation');
  });

  it('two-tenant: A done list never contains B orders (orders nor incomplete); A own order shows', async () => {
    const other = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    // A: heute beendet (Positivkontrolle).
    const aOrder = await insertOrder('2026-10-06', 'handed_over');
    await insertEvent(aOrder, 1, 'order.handed_over', WITHIN_TODAY);
    // B: heute beendet + ein Endzustand ohne Ereignis (heute fällig).
    const bEnded = randomUUID();
    const bNoEvent = randomUUID();
    await runAsTenant(migrator, other.id, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel, subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'handed_over', '2026-10-06'::date, 'manual', 795, 795)`,
        [bEnded, other.id, bEnded],
      );
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
         values ($1, 1, $2, 'order.handed_over', '{}'::jsonb, 'user:test', $3::timestamptz)`,
        [other.id, bEnded, WITHIN_TODAY],
      );
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel, subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'cancelled', '2026-10-06'::date, 'manual', 795, 795)`,
        [bNoEvent, other.id, bNoEvent],
      );
    });

    const page = await withTenant(tenant.id, (tx) => readTodayOrders(tx, 'done', NOW));
    const orderIds = page.orders.map((o) => o.id);
    const incompleteIds = page.incomplete.map((i) => i.id);
    expect(orderIds).toContain(aOrder); // Positivkontrolle: A sieht die eigene
    expect(orderIds).not.toContain(bEnded);
    expect(orderIds).not.toContain(bNoEvent);
    expect(incompleteIds).not.toContain(bEnded);
    expect(incompleteIds).not.toContain(bNoEvent);
  });

  it('a terminal order of today WITHOUT an end event is marked incomplete; one from yesterday is not in today', async () => {
    // Heute fällig, Endzustand, aber kein Endereignis → markiert (Decision D, zweite Abfrage auf
    // business_date = heute).
    const brokenToday = await insertOrder('2026-10-06', 'cancelled');
    // Gestern fällig, kein Endereignis → nicht in der heutigen „erledigt"-Liste.
    const brokenYesterday = await insertOrder('2026-10-05', 'cancelled');

    const page = await withTenant(tenant.id, (tx) => readTodayOrders(tx, 'done', NOW));
    const marked = page.incomplete.find((i) => i.id === brokenToday);
    expect(marked?.problem).toBe('end_state_without_event');
    expect(page.incomplete.map((i) => i.id)).not.toContain(brokenYesterday);
    expect(page.orders.map((o) => o.id)).not.toContain(brokenToday);
    expect(page.orders.map((o) => o.id)).not.toContain(brokenYesterday);
  });
});
