import { createOrder, recordReprintDecision } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// AP-023, Plan B6 (FA-11-T29, ADR 0022 Punkt 9): `recordReprintDecision` protokolliert die Wahl aus dem
// nicht wegklickbaren Hinweis nach Betragsaenderung eines gedruckten Liefer-Bons — genau ein Ereignis
// `order.reprint_decision` (decision `printed`|`driver_informed`, actor-ID, von/nach-Summe), PERSONENFREI.
// KEIN Statuswechsel, KEINE Kopfaenderung. Idempotenz ueber den (Pflicht-)Schluessel.
//
// Pruefrunde 1: `idempotency_key` ist Pflicht; `to_total_cents` liest der SERVER aus dem Bestellkopf
// (`orders.total_cents`), nur `from_total_cents` (Stand des gedruckten Bons) kommt von aussen (SOLLTE
// 4/5). Zwei-Tenant-Fall ergaenzt (BLOCKER 1).
//
// FA-11-T30 (Befund, NICHT in dieser Scheibe implementiert): OB der Pflicht-Hinweis ueberhaupt erscheint
// (nur Lieferung mit bereits gedrucktem Bon UND Betragsaenderung) ist eine Entscheidung der Oberflaeche
// bzw. der Druck-Stufe — `recordReprintDecision` protokolliert nur die getroffene Wahl.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const ANNAHME = 'user:0a11ce00-0000-4000-8000-00000000002c';
const PRICE = 2500;

interface EventRow {
  readonly type: string;
  readonly actor: string;
  readonly payload: Record<string, unknown> | null;
}

describe('recordReprintDecision — logs the choice, personenfrei, no status/head change (FA-11-T29)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    }));
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function makeReceivedOrder(): Promise<string> {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `reprint-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          note: 'bitte klingeln (erfunden)',
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function headOf(orderId: string): Promise<{
    status: string;
    current_revision: number;
    total_cents: number;
  }> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{
        status: string;
        current_revision: number;
        total_cents: string | number;
      }>(`select status, current_revision, total_cents from orders where id = $1`, [orderId]);
      const row = res.rows[0];
      if (row === undefined) throw new Error('order missing');
      return {
        status: row.status,
        current_revision: Number(row.current_revision),
        total_cents: Number(row.total_cents),
      };
    });
  }
  async function reprintEvents(orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<EventRow>(
        `select type, actor, payload from order_events
          where order_id = $1 and type = 'order.reprint_decision' order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  it("records a 'printed' decision with actor + from/to totals (to from the head), personenfrei; no head change", async () => {
    const orderId = await makeReceivedOrder();
    const before = await headOf(orderId);

    const result = await withTenant(tenant.id, (tx) =>
      recordReprintDecision(
        tx,
        {
          order_id: orderId,
          actor: ANNAHME,
          decision: 'printed',
          // Stand des bereits gedruckten Bons (kommt spaeter aus der Druck-Stufe).
          from_total_cents: 2000,
          idempotency_key: `reprint-op-${randomUUID()}`,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, changed: true });

    const events = await reprintEvents(orderId);
    expect(events).toHaveLength(1);
    expect(events[0]?.actor).toBe(ANNAHME);
    const payload = events[0]?.payload ?? {};
    // to_total_cents = aktuelle Kopf-Summe (PRICE), NICHT aus der Eingabe.
    expect(payload).toMatchObject({
      decision: 'printed',
      from_total_cents: 2000,
      to_total_cents: PRICE,
    });
    for (const forbidden of ['note', 'contact_name', 'contact_phone', 'delivery_street']) {
      expect(Object.prototype.hasOwnProperty.call(payload, forbidden)).toBe(false);
    }

    // Kein Statuswechsel, keine Kopfaenderung (Summen/Fassung bleiben).
    expect(await headOf(orderId)).toEqual(before);
  });

  it("records a 'driver_informed' decision", async () => {
    const orderId = await makeReceivedOrder();
    const result = await withTenant(tenant.id, (tx) =>
      recordReprintDecision(
        tx,
        {
          order_id: orderId,
          actor: ANNAHME,
          decision: 'driver_informed',
          from_total_cents: 2500,
          idempotency_key: `reprint-op-${randomUUID()}`,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, changed: true });
    const events = await reprintEvents(orderId);
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      decision: 'driver_informed',
      to_total_cents: PRICE,
    });
  });

  it('is idempotent over the key: the same decision twice writes one event (changed:false on replay)', async () => {
    const orderId = await makeReceivedOrder();
    const key = `reprint-op-${randomUUID()}`;
    const input = {
      order_id: orderId,
      actor: ANNAHME,
      decision: 'printed' as const,
      from_total_cents: 2000,
      idempotency_key: key,
    };
    const first = await withTenant(tenant.id, (tx) => recordReprintDecision(tx, input, deps));
    expect(first).toEqual({ ok: true, changed: true });
    const second = await withTenant(tenant.id, (tx) => recordReprintDecision(tx, input, deps));
    expect(second).toEqual({ ok: true, changed: false });
    expect(await reprintEvents(orderId)).toHaveLength(1);
  });

  it('returns not_found for an unknown order (never silent)', async () => {
    const result = await withTenant(tenant.id, (tx) =>
      recordReprintDecision(
        tx,
        {
          order_id: randomUUID(),
          actor: ANNAHME,
          decision: 'printed',
          from_total_cents: 2000,
          idempotency_key: `reprint-op-${randomUUID()}`,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });
});

// BLOCKER 1 (Pruefrunde 1): Zwei-Tenant-Test — B darf keine Nachdruck-Wahl auf A's Bestellung schreiben.
// Unter B's Kontext ist A's Bestellung unsichtbar (RLS) → `not_found`; A bekommt KEIN Ereignis.
describe('recordReprintDecision honours tenant isolation (B cannot act on A)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let orderA: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    const tree = await seedMenuTree(migrator, tenantA.id);
    const item = await seedOrderableItem(migrator, tenantA.id, tree.categoryId, {
      priceCents: PRICE,
    });
    const created = await withTenant<CreateOrderResult>(tenantA.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `reprint-iso-${randomUUID()}`,
          items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);
    orderA = created.order_id;
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it("B's recordReprintDecision on A's order returns not_found and writes no event at A", async () => {
    const result = await withTenant(tenantB.id, (tx) =>
      recordReprintDecision(
        tx,
        {
          order_id: orderA,
          actor: 'user:0a11ce00-0000-4000-8000-00000000002f',
          decision: 'printed',
          from_total_cents: 2000,
          idempotency_key: `reprint-iso-op-${randomUUID()}`,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });

    const countAtA = await runAsTenant(migrator, tenantA.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events
          where order_id = $1 and type = 'order.reprint_decision'`,
        [orderA],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
    expect(countAtA).toBe(0);
  });
});
