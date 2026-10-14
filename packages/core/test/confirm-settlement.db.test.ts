import {
  beginShift,
  confirmSettlement,
  createOrder,
  recordCollection,
  settleShift,
} from '@fluvo/core';
import type { BeginShiftResult, CreateOrderResult, SettleShiftResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant } from '../../db/test/helpers/seed.js';

// AP-024, Plan B4: Kern-Befehl `confirmSettlement(tx, input, deps)` — die Inhaber-Bestaetigung eines
// Mitarbeiter-Abschlusses (FA-16-T9/T10/T11/T12, ADR 0023 Punkt 3/7). GETRENNTER append-only Fakt:
// Zeile in `cash_settlement_confirmations` UND Ereignis `counter.settlement_confirmed` (order_id null),
// Payload personenfrei (settlement_id, shift_id, self_confirmed, closed_with_discrepancy, Betraege —
// NIE `comment`/`discrepancy_reason`/Namen). Nur der Inhaber darf (sonst `forbidden`); kassierte der
// Inhaber selbst → Selbstbestaetigung; Abweichung ohne Begruendung → `discrepancy_reason_required`.
//
// ROT AUS DEM RICHTIGEN GRUND: `confirmSettlement` und die vorgelagerten Befehle sind Phase-2-Stubs
// (werfen); die Kassendaten-Tabellen und die Ereignisart `counter.settlement_confirmed` entstehen erst
// mit der AP-024-Migration/Phase 3.

const FIXED_NOW = new Date('2026-10-08T19:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const OWNER_UUID = '0a11ce00-0000-4000-8000-000000000501';
const OWNER = `user:${OWNER_UUID}`;
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000502';

interface Ctx {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

interface EventRow {
  readonly type: string;
  readonly payload: Record<string, unknown> | null;
  readonly order_id: string | null;
}

describe('confirmSettlement — owner confirmation as a separate append-only fact', () => {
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

  // Eroeffnet eine Schicht fuer `userId`, kassiert eine Bar-Bestellung und meldet den Abschluss.
  // `reported` weicht bei Abweichungs-Tests vom Soll (2200) ab; dann ist ein Kommentar Pflicht.
  async function settledShift(
    ctx: Ctx,
    userId: string,
    reported: number,
    comment?: string,
  ): Promise<string> {
    const shift = await withTenant<BeginShiftResult>(ctx.tenantId, (tx) =>
      beginShift(tx, { user_id: userId, device_id: null, actor: ANNAHME }, deps),
    );
    if (!shift.ok) throw new Error(`setup beginShift failed: ${shift.error}`);
    const created = await withTenant<CreateOrderResult>(ctx.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `conf-${randomUUID()}`,
          items: [{ item_id: ctx.itemId, variant_id: ctx.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);
    const coll = await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: created.order_id,
          shift_id: shift.shift_id,
          collected_by: userId,
          cash_cents: 2200,
          voucher_cents: 0,
          actor: ANNAHME,
        },
        deps,
      ),
    );
    if (!coll.ok) throw new Error(`setup recordCollection failed: ${coll.error}`);
    const settled = await withTenant<SettleShiftResult>(ctx.tenantId, (tx) =>
      settleShift(
        tx,
        {
          shift_id: shift.shift_id,
          reported_cash_cents: reported,
          ...(comment !== undefined ? { comment } : {}),
          reported_by: userId,
          actor: ANNAHME,
        },
        deps,
      ),
    );
    if (!settled.ok) throw new Error(`setup settleShift failed: ${settled.error}`);
    return settled.settlement_id;
  }

  async function confirmationEvent(tenantId: string): Promise<EventRow | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, payload, order_id from order_events where type = 'counter.settlement_confirmed'`,
      );
      return res.rows[0];
    });
  }

  it('FA-16-T11: the annahme cannot confirm (forbidden) — only the owner', async () => {
    const ctx = await freshContext('T11');
    const settlementId = await settledShift(ctx, randomUUID(), 2200);
    const result = await withTenant(ctx.tenantId, (tx) =>
      confirmSettlement(
        tx,
        {
          settlement_id: settlementId,
          role: 'annahme',
          actor: ANNAHME,
          confirmed_by: randomUUID(),
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
  });

  it('owner confirms a matching settlement -> ok, not self, no discrepancy; personenfrei event (no comment)', async () => {
    const ctx = await freshContext('ok');
    const employee = randomUUID();
    const settlementId = await settledShift(ctx, employee, 2200);
    const result = await withTenant(ctx.tenantId, (tx) =>
      confirmSettlement(
        tx,
        { settlement_id: settlementId, role: 'owner', actor: OWNER, confirmed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(result).toMatchObject({
      ok: true,
      self_confirmed: false,
      closed_with_discrepancy: false,
      changed: true,
    });
    const event = await confirmationEvent(ctx.tenantId);
    expect(event?.order_id).toBeNull();
    expect(event?.payload).toMatchObject({ settlement_id: settlementId, self_confirmed: false });
    // Personenfrei: KEIN Belegfreitext im Ereignis.
    expect(event?.payload).not.toHaveProperty('comment');
    expect(event?.payload).not.toHaveProperty('discrepancy_reason');
  });

  it('FA-16-T12: the owner collected himself -> self_confirmed', async () => {
    const ctx = await freshContext('T12');
    // Der Inhaber (OWNER_UUID) ist selbst die kassierende Person der Schicht.
    const settlementId = await settledShift(ctx, OWNER_UUID, 2200);
    const result = await withTenant(ctx.tenantId, (tx) =>
      confirmSettlement(
        tx,
        { settlement_id: settlementId, role: 'owner', actor: OWNER, confirmed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, self_confirmed: true });
  });

  it('FA-16-T9: close with a discrepancy and a reason -> ok, closed_with_discrepancy', async () => {
    const ctx = await freshContext('T9');
    const employee = randomUUID();
    const settlementId = await settledShift(
      ctx,
      employee,
      2000,
      '2,00 EUR Fehlbetrag (erfundener Beleg)',
    );
    const result = await withTenant(ctx.tenantId, (tx) =>
      confirmSettlement(
        tx,
        {
          settlement_id: settlementId,
          role: 'owner',
          actor: OWNER,
          confirmed_by: OWNER_UUID,
          discrepancy_reason: 'Fehlbetrag akzeptiert (erfundener Beleg)',
        },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, closed_with_discrepancy: true });
  });

  it('FA-16-T10: a discrepancy without a reason is rejected (discrepancy_reason_required)', async () => {
    const ctx = await freshContext('T10');
    const employee = randomUUID();
    const settlementId = await settledShift(
      ctx,
      employee,
      2000,
      '2,00 EUR Fehlbetrag (erfundener Beleg)',
    );
    const result = await withTenant(ctx.tenantId, (tx) =>
      confirmSettlement(
        tx,
        { settlement_id: settlementId, role: 'owner', actor: OWNER, confirmed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'discrepancy_reason_required' });
  });

  it('a second confirmation of the same settlement is a no-op (changed:false, one per settlement)', async () => {
    const ctx = await freshContext('dup');
    const employee = randomUUID();
    const settlementId = await settledShift(ctx, employee, 2200);
    const first = await withTenant(ctx.tenantId, (tx) =>
      confirmSettlement(
        tx,
        { settlement_id: settlementId, role: 'owner', actor: OWNER, confirmed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(first).toMatchObject({ ok: true, changed: true });
    const second = await withTenant(ctx.tenantId, (tx) =>
      confirmSettlement(
        tx,
        { settlement_id: settlementId, role: 'owner', actor: OWNER, confirmed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(second).toMatchObject({ ok: true, changed: false });
  });

  it('Review 3: a second confirmation by a DIFFERENT owner-id -> already_confirmed (stored state)', async () => {
    const ctx = await freshContext('diff');
    const settlementId = await settledShift(ctx, randomUUID(), 2200);
    const first = await withTenant(ctx.tenantId, (tx) =>
      confirmSettlement(
        tx,
        { settlement_id: settlementId, role: 'owner', actor: OWNER, confirmed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(first).toMatchObject({ ok: true, changed: true });
    const second = await withTenant(ctx.tenantId, (tx) =>
      confirmSettlement(
        tx,
        { settlement_id: settlementId, role: 'owner', actor: OWNER, confirmed_by: randomUUID() },
        deps,
      ),
    );
    expect(second).toEqual({
      ok: false,
      error: 'already_confirmed',
      settlement_id: settlementId,
      self_confirmed: false,
      closed_with_discrepancy: false,
    });
  });

  it('two-tenant: B cannot confirm A settlement (not_found); nothing confirmed for A', async () => {
    const ctxA = await freshContext('A');
    const ctxB = await freshContext('B');
    const settlementA = await settledShift(ctxA, randomUUID(), 2200);
    // B (eigener Inhaber) versucht, A's Abschluss zu bestaetigen → not_found (RLS).
    const asB = await withTenant(ctxB.tenantId, (tx) =>
      confirmSettlement(
        tx,
        { settlement_id: settlementA, role: 'owner', actor: OWNER, confirmed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(asB).toEqual({ ok: false, error: 'not_found' });
    // A bestaetigt danach regulaer (B hat nichts geschrieben) → changed:true.
    const asA = await withTenant(ctxA.tenantId, (tx) =>
      confirmSettlement(
        tx,
        { settlement_id: settlementA, role: 'owner', actor: OWNER, confirmed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(asA).toMatchObject({ ok: true, changed: true });
  });
});
