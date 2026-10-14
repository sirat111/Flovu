import { beginShift, createOrder, recordCollection, settleShift } from '@fluvo/core';
import type { BeginShiftResult, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant } from '../../db/test/helpers/seed.js';

// AP-024, Plan B4: Kern-Befehl `settleShift(tx, input, deps)` — Abschluss je Mitarbeiter (FA-16-T1/T6/
// T7/T8/T15/T16/T17/T31/T34, ADR 0023 Punkt 3/7). Der SERVER rechnet das Soll (Bargeld-Summe +
// Gutschein-Zeile) aus den `order_collections` der Schicht ([FEST 8]); gemeldeter Betrag + Pflicht-
// Kommentar bei Abweichung als append-only `cash_settlements`-Zeile. Offene Bestellungen sperren diesen
// Schritt NIE. Wiederholung → `changed:false`. Uhr hereingereicht.
//
// ROT AUS DEM RICHTIGEN GRUND: `settleShift`/`beginShift`/`recordCollection` sind Phase-2-Stubs
// (werfen); `staff_shifts`/`order_collections`/`cash_settlements` entstehen erst mit der AP-024-Migration.

const FIXED_NOW = new Date('2026-10-08T18:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const M1 = 'user:0a11ce00-0000-4000-8000-000000000401';

interface Ctx {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('settleShift — per-employee settlement, server-computed soll', () => {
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
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 2200,
    });
    return { tenantId: tenant.id, itemId, variantId };
  }

  async function openShift(ctx: Ctx, userId: string): Promise<string> {
    const result = await withTenant<BeginShiftResult>(ctx.tenantId, (tx) =>
      beginShift(tx, { user_id: userId, device_id: null, actor: M1 }, deps),
    );
    if (!result.ok) throw new Error(`setup beginShift failed: ${result.error}`);
    return result.shift_id;
  }

  async function collectOrder(
    ctx: Ctx,
    shiftId: string,
    userId: string,
    cashCents: number,
    voucherCents: number,
  ): Promise<void> {
    const created = await withTenant<CreateOrderResult>(ctx.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: M1,
          idempotency_key: `settle-${randomUUID()}`,
          items: [{ item_id: ctx.itemId, variant_id: ctx.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);
    const res = await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: created.order_id,
          shift_id: shiftId,
          collected_by: userId,
          cash_cents: cashCents,
          voucher_cents: voucherCents,
          actor: M1,
        },
        deps,
      ),
    );
    if (!res.ok) throw new Error(`setup recordCollection failed: ${res.error}`);
  }

  it('FA-16-T1: three cash collections -> soll = sum of cash (45,50 EUR)', async () => {
    const ctx = await freshContext('T1');
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    await collectOrder(ctx, shiftId, userId, 2200, 0);
    await collectOrder(ctx, shiftId, userId, 1450, 0);
    await collectOrder(ctx, shiftId, userId, 900, 0);
    const result = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 4550, reported_by: userId, actor: M1 },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, expected_cash_cents: 4550, changed: true });
  });

  it('FA-16-T15/T34: voucher is a separate line, never folded into the Bar-Soll', async () => {
    const ctx = await freshContext('T15');
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    await collectOrder(ctx, shiftId, userId, 2000, 0);
    await collectOrder(ctx, shiftId, userId, 0, 1500);
    const result = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 2000, reported_by: userId, actor: M1 },
        deps,
      ),
    );
    expect(result).toMatchObject({
      ok: true,
      expected_cash_cents: 2000,
      expected_voucher_cents: 1500,
      voucher_count: 1,
    });
  });

  it('FA-16-T16: part voucher + part cash -> only the cash part counts', async () => {
    const ctx = await freshContext('T16');
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    await collectOrder(ctx, shiftId, userId, 1000, 2000);
    const result = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 1000, reported_by: userId, actor: M1 },
        deps,
      ),
    );
    expect(result).toMatchObject({
      ok: true,
      expected_cash_cents: 1000,
      expected_voucher_cents: 2000,
    });
  });

  it('FA-16-T17: an empty shift settles to 0 (no Wechselgeld start)', async () => {
    const ctx = await freshContext('T17');
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    const result = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 0, reported_by: userId, actor: M1 },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, expected_cash_cents: 0, changed: true });
  });

  it('FA-16-T8: a divergent report WITHOUT a comment is rejected (comment_required)', async () => {
    const ctx = await freshContext('T8');
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    await collectOrder(ctx, shiftId, userId, 2200, 0);
    const result = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 2000, reported_by: userId, actor: M1 },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'comment_required' });
  });

  it('FA-16-T6: a divergent report WITH a comment is kept; the server soll is not overwritten', async () => {
    const ctx = await freshContext('T6');
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    await collectOrder(ctx, shiftId, userId, 2200, 0);
    const result = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        {
          shift_id: shiftId,
          reported_cash_cents: 2500,
          comment: '3,00 EUR Optionen fehlten auf dem Bon (erfundener Beleg)',
          reported_by: userId,
          actor: M1,
        },
        deps,
      ),
    );
    expect(result).toMatchObject({
      ok: true,
      expected_cash_cents: 2200,
      reported_cash_cents: 2500,
    });
  });

  it('FA-16-T31: a settlement is possible even while a due order is still open (not blocked)', async () => {
    const ctx = await freshContext('T31');
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    await collectOrder(ctx, shiftId, userId, 2200, 0);
    // Eine weitere faellige Bestellung bleibt bewusst OFFEN (received) — sie darf den Abschluss nicht sperren.
    await withTenant(ctx.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: M1,
          idempotency_key: `open-${randomUUID()}`,
          items: [{ item_id: ctx.itemId, variant_id: ctx.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    const result = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 2200, reported_by: userId, actor: M1 },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true });
  });

  it('a second settlement of the same shift is a no-op (changed:false, one row per shift)', async () => {
    const ctx = await freshContext('dup');
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    await collectOrder(ctx, shiftId, userId, 2200, 0);
    const first = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 2200, reported_by: userId, actor: M1 },
        deps,
      ),
    );
    expect(first).toMatchObject({ ok: true, changed: true });
    const second = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 2200, reported_by: userId, actor: M1 },
        deps,
      ),
    );
    expect(second).toMatchObject({ ok: true, changed: false });
  });

  it('Review 2: settle closes the shift; a later collection (nachtrag) is rejected, soll unchanged', async () => {
    const ctx = await freshContext('close');
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    await collectOrder(ctx, shiftId, userId, 2200, 0);
    const settled = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 2200, reported_by: userId, actor: M1 },
        deps,
      ),
    );
    expect(settled).toMatchObject({ ok: true, expected_cash_cents: 2200, changed: true });

    // Ein spaeter „Nachtrag" auf die inzwischen GESCHLOSSENE Schicht faellt nicht still aus dem Soll,
    // sondern wird abgelehnt (no_active_shift) — kein stiller Schwund.
    const lateOrder = await withTenant<CreateOrderResult>(ctx.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: M1,
          idempotency_key: `late-${randomUUID()}`,
          items: [{ item_id: ctx.itemId, variant_id: ctx.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!lateOrder.ok) throw new Error('setup createOrder failed');
    const nachtrag = await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: lateOrder.order_id,
          shift_id: shiftId,
          collected_by: userId,
          cash_cents: 500,
          voucher_cents: 0,
          actor: M1,
          collected_late: true,
          occurred_at: '2026-10-08T17:00:00.000Z',
        },
        deps,
      ),
    );
    expect(nachtrag).toEqual({ ok: false, error: 'no_active_shift' });

    // Soll unveraendert (append-only): erneuter Abschluss gibt denselben Stand (changed:false).
    const again = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 2200, reported_by: userId, actor: M1 },
        deps,
      ),
    );
    expect(again).toMatchObject({ ok: true, changed: false, expected_cash_cents: 2200 });
  });

  it('Review 3: a second settlement with a DIFFERENT reported value -> already_settled (stored state)', async () => {
    const ctx = await freshContext('diff');
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    await collectOrder(ctx, shiftId, userId, 2200, 0);
    const first = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 2200, reported_by: userId, actor: M1 },
        deps,
      ),
    );
    if (!first.ok) throw new Error('setup settle failed');
    const second = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        {
          shift_id: shiftId,
          reported_cash_cents: 2500,
          comment: 'anderer Betrag (erfundener Beleg)',
          reported_by: userId,
          actor: M1,
        },
        deps,
      ),
    );
    expect(second).toEqual({
      ok: false,
      error: 'already_settled',
      settlement_id: first.settlement_id,
      expected_cash_cents: 2200,
      expected_voucher_cents: 0,
      voucher_count: 0,
      reported_cash_cents: 2200,
    });
  });

  it('Review P2-3: same numbers but a DIFFERENT reported_by -> already_settled (not a silent no-op)', async () => {
    const ctx = await freshContext('reporter');
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    await collectOrder(ctx, shiftId, userId, 2200, 0);
    const first = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 2200, reported_by: userId, actor: M1 },
        deps,
      ),
    );
    if (!first.ok) throw new Error('setup settle failed');
    // Gleiche Zahlen, aber eine ANDERE meldende Person → der Abschluss gehoert jemand anderem, also nicht
    // still `changed:false`, sondern typisiert `already_settled`.
    const second = await withTenant(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftId, reported_cash_cents: 2200, reported_by: randomUUID(), actor: M1 },
        deps,
      ),
    );
    expect(second).toMatchObject({
      ok: false,
      error: 'already_settled',
      settlement_id: first.settlement_id,
    });
  });

  it('two-tenant: B cannot settle A shift (not_found); A can still settle (nothing written by B)', async () => {
    const ctxA = await freshContext('A');
    const ctxB = await freshContext('B');
    const userA = randomUUID();
    const shiftA = await openShift(ctxA, userA);
    await collectOrder(ctxA, shiftA, userA, 2200, 0);
    // B (eigener Tenant) versucht, A's Schicht abzuschliessen → not_found (RLS: fremd == unbekannt).
    const asB = await withTenant(ctxB.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftA, reported_cash_cents: 2200, reported_by: randomUUID(), actor: M1 },
        deps,
      ),
    );
    expect(asB).toEqual({ ok: false, error: 'not_found' });
    // A schliesst danach regulaer ab (B hat nichts geschrieben) → changed:true.
    const asA = await withTenant(ctxA.tenantId, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftA, reported_cash_cents: 2200, reported_by: userA, actor: M1 },
        deps,
      ),
    );
    expect(asA).toMatchObject({ ok: true, changed: true });
  });
});
