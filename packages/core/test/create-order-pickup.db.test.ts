import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Dünnster Durchstich: `createOrder` legt eine Abholbestellung an (FA-01-T9 Anruf/voice, FA-05-T4 von
// Hand/manual). Kanalneutral (Regel 3): voice und manual verzweigen NICHT in der Logik — nur `channel`
// im Datensatz unterscheidet. Status `received`, Positionen mit eingefrorenem Text/Preis, keine
// Liefergebuehr. Uhr/ID hereingereicht (ADR 0020), `withTenant` ruft der Aufrufer. Lesen zur
// Verifikation als Eigentuemer unter Tenant-Kontext. Rot aus dem richtigen Grund, solange
// `createOrder`/die Bestell-Tabellen fehlen (Phase 3).

type CreateOrderResult =
  | {
      readonly ok: true;
      readonly order_id: string;
      readonly order_number: string;
      readonly status: 'received';
    }
  | {
      readonly ok: false;
      readonly error: 'invalid_input' | 'not_found' | 'item_unavailable' | 'name_required';
    };

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

interface OrderRow {
  readonly order_type: string;
  readonly status: string;
  readonly channel: string;
  readonly subtotal_cents: string | number;
  readonly total_cents: string | number;
}
interface ItemRow {
  readonly item_name_snapshot: string;
  readonly quantity: string | number;
  readonly unit_price_cents: string | number;
  readonly tax_rate: string;
  readonly line_total_cents: string | number;
}

describe('createOrder — pickup (FA-01-T9 voice, FA-05-T4 manual)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, { priceCents: 795 });
    itemId = item.itemId;
    variantId = item.variantId;
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function orderRow(orderId: string): Promise<OrderRow | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<OrderRow>(
        `select order_type, status, channel, subtotal_cents, total_cents from orders where id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }
  async function itemRows(orderId: string): Promise<readonly ItemRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<ItemRow>(
        `select item_name_snapshot, quantity, unit_price_cents, tax_rate, line_total_cents
           from order_items where order_id = $1 order by position_no`,
        [orderId],
      );
      return res.rows;
    });
  }

  it('FA-01-T9: creates a received pickup order from a call (voice), frozen price, no delivery fee', async () => {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `call-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          contact_name: 'Testkunde',
          contact_phone: '+49 30 23125 111',
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe('received');
    expect(result.order_number).toMatch(/^\d+$/);

    const order = await orderRow(result.order_id);
    expect(order).toBeDefined();
    expect(order?.order_type).toBe('pickup');
    expect(order?.status).toBe('received');
    expect(order?.channel).toBe('voice');
    expect(Number(order?.subtotal_cents)).toBe(795);
    // Abholung: keine Liefergebuehr → Gesamt == Warenwert.
    expect(Number(order?.total_cents)).toBe(795);

    const items = await itemRows(result.order_id);
    expect(items).toHaveLength(1);
    expect(items[0]?.item_name_snapshot).toBe('Pizza Margherita (erfunden)');
    expect(Number(items[0]?.quantity)).toBe(1);
    expect(Number(items[0]?.unit_price_cents)).toBe(795);
    expect(items[0]?.tax_rate).toBe('standard');
    expect(Number(items[0]?.line_total_cents)).toBe(795);
  });

  it('FA-05-T4: creates the same pickup order taken by hand (manual) — identical behaviour', async () => {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: USER,
          idempotency_key: `manual-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const order = await orderRow(result.order_id);
    expect(order?.order_type).toBe('pickup');
    expect(order?.channel).toBe('manual');
    expect(order?.status).toBe('received');
    expect(Number(order?.subtotal_cents)).toBe(1590);
    expect(Number(order?.total_cents)).toBe(1590);
    const items = await itemRows(result.order_id);
    expect(items).toHaveLength(1);
    expect(Number(items[0]?.quantity)).toBe(2);
    expect(Number(items[0]?.line_total_cents)).toBe(1590);
  });
});
