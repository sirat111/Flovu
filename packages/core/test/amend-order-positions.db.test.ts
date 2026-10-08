import { amendOrder, createOrder, type CreateOrderResult } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// AP-023, Plan B4 (FA-11-T1/T11/T27, K3-T8): `amendOrder` aendert die Positionen einer offenen,
// unbezahlten Bestellung. Der Server rechnet neu und legt FASSUNG 2 an — Fassung 1 bleibt unveraendert
// erhalten (append-only), `orders.current_revision = 2`, `order_revisions` hat zwei Zeilen, Summe/Bon
// nutzen Fassung 2. Genau ein `order.amended` mit from/to-Summe und from/to-Fassung, personenfrei.
// KEIN Statuswechsel (bleibt `received`). Uhr/ID hereingereicht.
//
// ROT AUS DEM RICHTIGEN GRUND, solange `amendOrder` ein Stub ist (wirft „not implemented").

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000023';
const PRICE = 795;

interface EventRow {
  readonly type: string;
  readonly payload: Record<string, unknown> | null;
}
interface ItemRow {
  readonly revision: number;
  readonly quantity: number;
  readonly line_total_cents: number;
}

describe('amendOrder — positions create a new revision, revision 1 is kept (FA-11-T27, K3-T8)', () => {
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
          idempotency_key: `amend-pos-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
          note: 'ohne Zwiebeln (erfunden)',
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function orderHead(orderId: string): Promise<{ status: string; current_revision: number }> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ status: string; current_revision: number }>(
        `select status, current_revision from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('order missing');
      return { status: row.status, current_revision: Number(row.current_revision) };
    });
  }
  async function itemsOf(orderId: string): Promise<readonly ItemRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<ItemRow>(
        `select revision, quantity, line_total_cents from order_items
          where order_id = $1 order by revision, position_no`,
        [orderId],
      );
      return res.rows.map((r) => ({
        revision: Number(r.revision),
        quantity: Number(r.quantity),
        line_total_cents: Number(r.line_total_cents),
      }));
    });
  }
  async function revisionCount(orderId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_revisions where order_id = $1`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }
  async function eventsOf(orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<EventRow>(
        `select type, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  it('adds a 3rd pizza as revision 2, keeps revision 1, recomputes the total, one order.amended', async () => {
    const orderId = await makeReceivedOrder();

    const result = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `amend-pos-op-${randomUUID()}`,
          payment_recorded: false,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 3 }],
        },
        deps,
      ),
    );

    expect(result).toEqual({
      ok: true,
      order_id: orderId,
      revision: 2,
      status: 'received',
      changed: true,
      warnings: [],
    });

    // Kopf zeigt auf Fassung 2, Status unveraendert.
    expect(await orderHead(orderId)).toEqual({ status: 'received', current_revision: 2 });

    // Fassung 1 bleibt (append-only), Fassung 2 existiert mit der neuen Menge/Summe.
    const items = await itemsOf(orderId);
    const rev1 = items.filter((i) => i.revision === 1);
    const rev2 = items.filter((i) => i.revision === 2);
    expect(rev1).toHaveLength(1);
    expect(rev1[0]?.quantity).toBe(2);
    expect(rev1[0]?.line_total_cents).toBe(2 * PRICE);
    expect(rev2).toHaveLength(1);
    expect(rev2[0]?.quantity).toBe(3);
    expect(rev2[0]?.line_total_cents).toBe(3 * PRICE);

    // Kopf-Stand je Fassung: zwei Zeilen in order_revisions.
    expect(await revisionCount(orderId)).toBe(2);

    // Genau ein order.amended mit von/nach-Summe und von/nach-Fassung, personenfrei.
    const amended = (await eventsOf(orderId)).filter((e) => e.type === 'order.amended');
    expect(amended).toHaveLength(1);
    const payload = amended[0]?.payload ?? {};
    expect(payload).toMatchObject({
      from_revision: 1,
      to_revision: 2,
      from_total_cents: 2 * PRICE,
      to_total_cents: 3 * PRICE,
    });
    for (const forbidden of [
      'note',
      'contact_name',
      'contact_phone',
      'delivery_street',
      'address',
    ]) {
      expect(Object.prototype.hasOwnProperty.call(payload, forbidden)).toBe(false);
    }
  });
});
