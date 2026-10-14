import { advanceOrder, beginShift, cancelOrder, createOrder, recordCollection } from '@fluvo/core';
import type { BeginShiftResult, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant } from '../../db/test/helpers/seed.js';

// AP-022, Plan B4: Kern-Befehl `cancelOrder(tx, input, deps)` — eigener, protokollierter Storno-Pfad
// (K3-T6/T13/T14). Recht am Merkmal „Zahlung erfasst" (received) bzw. „nur Inhaber" (Endzustand);
// Storno aus Endzustand nur bis zum Tagesabschluss (`business_day_closings` wird nur gelesen). Echte
// Bestellung aus `createOrder`, Uhr hereingereicht.
//
// JEDER Test seedet seinen EIGENEN Tenant: Die Uhr ist fest (gleicher Geschaeftstag), und ein
// Tagesabschluss gilt fuer den ganzen Tag — ein geteilter Tenant wuerde die Tests ueber den Abschluss
// hinweg koppeln. Eigene Tenants halten sie unabhaengig (und pruefen nebenbei die Mandantentrennung).

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000020';
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000021';

interface EventRow {
  readonly type: string;
  readonly payload: Record<string, unknown> | null;
}

interface Ctx {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('cancelOrder — rights, day-close boundary and reklamation', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function freshContext(label: string): Promise<Ctx> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);
    return { tenantId: tenant.id, itemId, variantId };
  }

  async function makeReceivedOrder(ctx: Ctx): Promise<string> {
    const result = await withTenant<CreateOrderResult>(ctx.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `can-${randomUUID()}`,
          items: [{ item_id: ctx.itemId, variant_id: ctx.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function makeDeliveredOrder(ctx: Ctx): Promise<string> {
    const orderId = await makeReceivedOrder(ctx);
    await withTenant(ctx.tenantId, (tx) =>
      advanceOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: ANNAHME, to: 'delivered' },
        deps,
      ),
    );
    return orderId;
  }

  // Kassiert die Bestellung (→ handed_over + append-only order_collections). Seit B3 ist „bezahlt" =
  // „kassiert"; der Zahlungsstand wird daraus abgeleitet (ADR 0023 Punkt 2/8).
  async function makeCollectedOrder(ctx: Ctx): Promise<string> {
    const orderId = await makeReceivedOrder(ctx);
    const userId = randomUUID();
    const shift = await withTenant<BeginShiftResult>(ctx.tenantId, (tx) =>
      beginShift(tx, { user_id: userId, device_id: null, actor: ANNAHME }, deps),
    );
    if (!shift.ok) throw new Error(`setup beginShift failed: ${shift.error}`);
    const collected = await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: shift.shift_id,
          collected_by: userId,
          cash_cents: 795,
          voucher_cents: 0,
          actor: ANNAHME,
        },
        deps,
      ),
    );
    if (!collected.ok) throw new Error(`setup recordCollection failed: ${collected.error}`);
    return orderId;
  }

  // business_date als TEXT lesen (ein pg-`date` wuerde als JS-Date in der lokalen Zeitzone beim
  // toISOString um einen Tag verrutschen). `::text` liefert exakt 'YYYY-MM-DD'.
  async function businessDateOf(tenantId: string, orderId: string): Promise<string> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ business_date: string }>(
        `select business_date::text as business_date from orders where id = $1`,
        [orderId],
      );
      const value = res.rows[0]?.business_date;
      if (value === undefined) throw new Error('order missing');
      return value;
    });
  }

  async function seedClosing(tenantId: string, businessDate: string): Promise<void> {
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
         values ($1, $2, $3::date, $4, now())`,
        [randomUUID(), tenantId, businessDate, randomUUID()],
      );
    });
  }

  async function statusOf(tenantId: string, orderId: string): Promise<string> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ status: string }>(
        `select status from orders where id = $1`,
        [orderId],
      );
      return res.rows[0]?.status ?? 'missing';
    });
  }

  async function eventsOf(tenantId: string, orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  it('T6: annahme cancels received without recorded payment -> ok, order.cancelled with reason', async () => {
    const ctx = await freshContext('T6a');
    const orderId = await makeReceivedOrder(ctx);
    const result = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          reason: 'kunde_abgesagt',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, status: 'cancelled', changed: true });
    expect(await statusOf(ctx.tenantId, orderId)).toBe('cancelled');
    const cancelled = (await eventsOf(ctx.tenantId, orderId)).find(
      (e) => e.type === 'order.cancelled',
    );
    expect(cancelled?.payload).toMatchObject({ from: 'received', reason_code: 'kunde_abgesagt' });
  });

  // REFORMULIERT (B3, ADR 0023 Punkt 8): „received mit erfasster Zahlung" ist nicht mehr darstellbar —
  // eine Kassierung fuehrt die Bestellung nach `handed_over` (der Zahlungsstand wird aus
  // `order_collections` abgeleitet, nicht als Flag geglaubt). Das Storno-Recht „nach Zahlung" wird
  // daher an der kassierten, also `handed_over`-Bestellung geprueft.
  it('T6: annahme cancelling a collected (handed_over) order -> forbidden, no change', async () => {
    const ctx = await freshContext('T6b');
    const orderId = await makeCollectedOrder(ctx);
    const result = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: ANNAHME, reason: 'reklamation' },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
    expect(await statusOf(ctx.tenantId, orderId)).toBe('handed_over');
    expect((await eventsOf(ctx.tenantId, orderId)).some((e) => e.type === 'order.cancelled')).toBe(
      false,
    );
  });

  it('T6: owner cancelling a collected (handed_over) order -> ok', async () => {
    const ctx = await freshContext('T6c');
    const orderId = await makeCollectedOrder(ctx);
    const result = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        { order_id: orderId, role: 'owner', actor: OWNER, reason: 'reklamation' },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, status: 'cancelled', changed: true });
  });

  it('T13: owner cancelling a delivered order after the day is closed -> day_closed, no change', async () => {
    const ctx = await freshContext('T13a');
    const orderId = await makeDeliveredOrder(ctx);
    await seedClosing(ctx.tenantId, await businessDateOf(ctx.tenantId, orderId));
    const before = await eventsOf(ctx.tenantId, orderId);
    const result = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'owner',
          actor: OWNER,
          reason: 'reklamation',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'day_closed' });
    expect(await statusOf(ctx.tenantId, orderId)).toBe('delivered');
    expect(await eventsOf(ctx.tenantId, orderId)).toHaveLength(before.length);
  });

  it('T13: a closing of ANOTHER tenant for the same date does not block (two-tenant)', async () => {
    const ctx = await freshContext('T13b');
    const other = await freshContext('T13b-other');
    const orderId = await makeDeliveredOrder(ctx);
    // Abschluss NUR beim anderen Tenant fuer denselben Geschaeftstag — darf ctx nicht sperren.
    await seedClosing(other.tenantId, await businessDateOf(ctx.tenantId, orderId));
    const result = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'owner',
          actor: OWNER,
          reason: 'reklamation',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, status: 'cancelled', changed: true });
  });

  it('T14: owner cancels a delivered order while the day is open -> ok, order.cancelled from delivered', async () => {
    const ctx = await freshContext('T14a');
    const orderId = await makeDeliveredOrder(ctx);
    const result = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'owner',
          actor: OWNER,
          reason: 'reklamation',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, status: 'cancelled', changed: true });
    const cancelled = (await eventsOf(ctx.tenantId, orderId)).find(
      (e) => e.type === 'order.cancelled',
    );
    expect(cancelled?.payload).toMatchObject({ from: 'delivered', reason_code: 'reklamation' });
  });

  it('T14: annahme cancelling out of an end state -> forbidden', async () => {
    const ctx = await freshContext('T14b');
    const orderId = await makeDeliveredOrder(ctx);
    const result = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          reason: 'reklamation',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
    expect(await statusOf(ctx.tenantId, orderId)).toBe('delivered');
  });

  it('double cancel: a second cancel on an already cancelled order is a no-op (changed:false, no 2nd event)', async () => {
    const ctx = await freshContext('dup');
    const orderId = await makeReceivedOrder(ctx);
    const first = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          reason: 'kunde_abgesagt',
        },
        deps,
      ),
    );
    expect(first).toEqual({ ok: true, status: 'cancelled', changed: true });
    const second = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'owner',
          actor: OWNER,
          reason: 'reklamation',
        },
        deps,
      ),
    );
    // Wirkungslos, KEIN invalid_transition und KEIN Fehler (K3 „Doppelklick wirkungslos").
    expect(second).toEqual({ ok: true, status: 'cancelled', changed: false });
    expect(
      (await eventsOf(ctx.tenantId, orderId)).filter((e) => e.type === 'order.cancelled'),
    ).toHaveLength(1);
  });

  it('idempotency: the same idempotency_key twice writes no second cancel event', async () => {
    const ctx = await freshContext('idem');
    const orderId = await makeReceivedOrder(ctx);
    const key = `cancel-idem-${randomUUID()}`;
    await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          reason: 'kunde_abgesagt',
          idempotency_key: key,
        },
        deps,
      ),
    );
    const again = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          reason: 'kunde_abgesagt',
          idempotency_key: key,
        },
        deps,
      ),
    );
    expect(again).toEqual({ ok: true, status: 'cancelled', changed: false });
    expect(
      (await eventsOf(ctx.tenantId, orderId)).filter((e) => e.type === 'order.cancelled'),
    ).toHaveLength(1);
  });

  it('T14: reklamation out of received -> invalid_reason', async () => {
    const ctx = await freshContext('T14c');
    const orderId = await makeReceivedOrder(ctx);
    const result = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'owner',
          actor: OWNER,
          reason: 'reklamation',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'invalid_reason' });
    expect(await statusOf(ctx.tenantId, orderId)).toBe('received');
  });
});
