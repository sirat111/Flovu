import { amendOrder, beginShift, cancelOrder, createOrder, recordCollection } from '@fluvo/core';
import type { BeginShiftResult, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant } from '../../db/test/helpers/seed.js';

// AP-024, Plan B3, ADR 0023 Punkt 2/8: Der Zahlungsstand wird SERVERSEITIG aus den persistierten
// `order_collections` abgeleitet (unter der `FOR UPDATE`-Sperre), nicht als Parameter geglaubt. In
// DIESER Scheibe fuehrt eine Kassierung die Bestellung immer nach `handed_over` — ein „bezahltes
// Mitnehmen in `received`" (FA-11-T6, FA-15-1a) ist bis zur Zahlart-Scheibe NICHT darstellbar (Punkt 8).
// Hier wird geprueft: (1) die Kassierung ist als append-only Fakt in `order_collections` persistiert
// (die EINZIGE Quelle, aus der der Guard ableitet) und die Bestellung ist `handed_over`; (2) eine
// kassierte Bestellung storniert die Annahme NICHT (Endzustand), der Inhaber schon (Tag offen); (3) eine
// Aenderung nach der Kassierung ist `not_amendable`.
//
// REFORMULIERUNG IN PHASE 3 (B3): Die Aufrufe von `cancelOrder`/`amendOrder` tragen in Phase 2 noch
// `payment_recorded` mit, DAMIT ES KOMPILIERT (das aktuelle Schema verlangt es). Phase 3 ENTFERNT das
// Feld aus den Schemas (siehe schemas/test/payment-recorded-removed.test.ts) UND aus diesen Aufrufen —
// dann leitet der Guard den Zahlungsstand aus `order_collections` ab. Der Wert `false` ist hier bewusst
// bedeutungslos fuer das Ergebnis: aus `handed_over` haengt das Storno-/Aenderungs-Recht am Zustand.
//
// ROT AUS DEM RICHTIGEN GRUND: `recordCollection`/`beginShift` sind in Phase 2 Stubs (werfen), und
// `order_collections`/`staff_shifts` entstehen erst mit der AP-024-Migration (Phase 3).

const FIXED_NOW = new Date('2026-10-08T12:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000301';
const M1 = 'user:0a11ce00-0000-4000-8000-000000000302';

interface Ctx {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('B3: payment is derived from order_collections, not a client flag', () => {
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
          actor: M1,
          idempotency_key: `b3-${randomUUID()}`,
          items: [{ item_id: ctx.itemId, variant_id: ctx.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  // Kassiert die Bestellung (→ handed_over) und schreibt den append-only order_collections-Fakt.
  async function collect(ctx: Ctx, orderId: string): Promise<void> {
    const userId = randomUUID();
    const shift = await withTenant<BeginShiftResult>(ctx.tenantId, (tx) =>
      beginShift(tx, { user_id: userId, device_id: null, actor: M1 }, deps),
    );
    if (!shift.ok) throw new Error(`setup beginShift failed: ${shift.error}`);
    const res = await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: shift.shift_id,
          collected_by: userId,
          cash_cents: 2200,
          voucher_cents: 0,
          actor: M1,
        },
        deps,
      ),
    );
    if (!res.ok) throw new Error(`setup recordCollection failed: ${res.error}`);
  }

  async function collectionCount(tenantId: string, orderId: string): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_collections where order_id = $1`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('the collection is persisted append-only and the order is handed_over (the derivation source)', async () => {
    const ctx = await freshContext('fact');
    const orderId = await makeReceived(ctx);
    await collect(ctx, orderId);
    expect(await collectionCount(ctx.tenantId, orderId)).toBe(1);
    const status = await runAsTenant(migrator, ctx.tenantId, async () => {
      const res = await migrator.query<{ status: string }>(
        `select status from orders where id = $1`,
        [orderId],
      );
      return res.rows[0]?.status;
    });
    expect(status).toBe('handed_over');
  });

  it('annahme cannot cancel a collected order (end state), the owner can (day open)', async () => {
    const ctx = await freshContext('cancel');
    const orderId = await makeReceived(ctx);
    await collect(ctx, orderId);
    // Phase 3 (B3) entfernt `payment_recorded` aus diesen Aufrufen (Guard leitet ab).
    const asAnnahme = await withTenant(ctx.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: M1,
          reason: 'reklamation',
        },
        deps,
      ),
    );
    expect(asAnnahme).toEqual({ ok: false, error: 'forbidden' });
    const asOwner = await withTenant(ctx.tenantId, (tx) =>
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
    expect(asOwner).toEqual({ ok: true, status: 'cancelled', changed: true });
  });

  it('an amend after the collection is not_amendable', async () => {
    const ctx = await freshContext('amend');
    const orderId = await makeReceived(ctx);
    await collect(ctx, orderId);
    const result = await withTenant(ctx.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: M1,
          idempotency_key: `b3-amend-${randomUUID()}`,
          items: [{ item_id: ctx.itemId, variant_id: ctx.variantId, quantity: 2 }],
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_amendable' });
  });
});
