import { advanceOrder, beginShift, cancelOrder, createOrder, recordCollection } from '@fluvo/core';
import type { BeginShiftResult, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant } from '../../db/test/helpers/seed.js';

// AP-023, Plan B6 — BESTANDSWAECHTER (Regression). Der Storno-Teil von FA-11 ist bereits durch den
// AP-022-Befehl `cancelOrder` abgedeckt; AP-023 baut NICHTS Neues fuer Storno, sondern bildet die
// FA-11-Faelle NUR auf den bestehenden Befehl ab. Diese Tests sichern, dass das so bleibt — sie duerfen
// GRUEN sein (kein TDD-Rot). Abgedeckt: FA-11-T6/T7 (Recht vor/nach Zahlung), FA-11-T24/T25 & K3-T13/T14
// (Storno aus Endzustand, Tagesabschluss-Grenze), FA-11-T32 (Storno nach Tagesabschluss abgelehnt).
//
// Jeder Test seedet seinen EIGENEN Tenant (fixe Uhr; ein Tagesabschluss gilt fuer den ganzen Tag —
// geteilte Tenants wuerden die Tests koppeln). Muster: cancel-order.db.test.ts.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const OWNER = 'user:0a11ce00-0000-4000-8000-00000000002d';
const ANNAHME = 'user:0a11ce00-0000-4000-8000-00000000002e';

interface Ctx {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('FA-11 cancellation cases map onto the existing cancelOrder (regression guard)', () => {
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

  async function makeReceived(ctx: Ctx): Promise<string> {
    const result = await withTenant<CreateOrderResult>(ctx.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `fa11-${randomUUID()}`,
          items: [{ item_id: ctx.itemId, variant_id: ctx.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function makeDelivered(ctx: Ctx): Promise<string> {
    const orderId = await makeReceived(ctx);
    await withTenant(ctx.tenantId, (tx) =>
      advanceOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: ANNAHME, to: 'delivered' },
        deps,
      ),
    );
    return orderId;
  }

  // Kassiert eine Bestellung (→ handed_over + append-only order_collections). Seit B3 (ADR 0023 Punkt 8)
  // ist „bezahlt" gleichbedeutend mit „kassiert" — eine erfasste Zahlung in `received` gibt es nicht mehr.
  async function makeCollected(ctx: Ctx): Promise<string> {
    const orderId = await makeReceived(ctx);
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

  async function businessDateOf(ctx: Ctx, orderId: string): Promise<string> {
    return runAsTenant(migrator, ctx.tenantId, async () => {
      const res = await migrator.query<{ business_date: string }>(
        `select business_date::text as business_date from orders where id = $1`,
        [orderId],
      );
      const value = res.rows[0]?.business_date;
      if (value === undefined) throw new Error('order missing');
      return value;
    });
  }

  async function seedClosing(ctx: Ctx, businessDate: string): Promise<void> {
    await runAsTenant(migrator, ctx.tenantId, async () => {
      await migrator.query(
        `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
         values ($1, $2, $3::date, $4, now())`,
        [randomUUID(), ctx.tenantId, businessDate, randomUUID()],
      );
    });
  }

  // REFORMULIERT (B3, ADR 0023 Punkt 8): „nach erfasster Zahlung" = „nach einer Kassierung". Eine
  // Kassierung fuehrt die Bestellung nach `handed_over` (ein bezahltes `received` ist nicht mehr
  // darstellbar — kommt mit der Zahlart-Scheibe). FA-11-T6/T7 pruefen das Storno-Recht an der kassierten,
  // also `handed_over`-Bestellung: die Annahme darf aus dem Endzustand nicht stornieren, der Inhaber schon.
  it('FA-11-T6: annahme cannot cancel a collected (handed_over) order (forbidden), owner can', async () => {
    const ctx = await freshContext('T6');
    const orderId = await makeCollected(ctx);
    const asAnnahme = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: ANNAHME, reason: 'reklamation' },
        deps,
      ),
    );
    expect(asAnnahme).toEqual({ ok: false, error: 'forbidden' });

    const asOwner = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        { order_id: orderId, role: 'owner', actor: OWNER, reason: 'reklamation' },
        deps,
      ),
    );
    expect(asOwner).toEqual({ ok: true, status: 'cancelled', changed: true });
  });

  it('FA-11-T7: owner cancels a collected (handed_over) order with a reason -> ok', async () => {
    const ctx = await freshContext('T7');
    const orderId = await makeCollected(ctx);
    const result = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        { order_id: orderId, role: 'owner', actor: OWNER, reason: 'reklamation' },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, status: 'cancelled', changed: true });
  });

  it('FA-11-T25/K3-T14: owner cancels a delivered order while the day is open (reklamation) -> ok', async () => {
    const ctx = await freshContext('T25');
    const orderId = await makeDelivered(ctx);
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

  it('FA-11-T24/T32/K3-T13: cancelling a delivered order after the day is closed -> day_closed', async () => {
    const ctx = await freshContext('T24');
    const orderId = await makeDelivered(ctx);
    await seedClosing(ctx, await businessDateOf(ctx, orderId));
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
    const status = await runAsTenant(migrator, ctx.tenantId, async () => {
      const res = await migrator.query<{ status: string }>(
        `select status from orders where id = $1`,
        [orderId],
      );
      return res.rows[0]?.status;
    });
    expect(status).toBe('delivered');
  });
});
