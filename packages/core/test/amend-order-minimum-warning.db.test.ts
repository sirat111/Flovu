import { amendOrder, createOrder, type CreateOrderResult } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import {
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedOpeningHours,
} from '../../db/test/helpers/seed-delivery.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// AP-023, Plan B5 (FA-11-T17/T18): Faellt der WARENWERT durch eine Aenderung unter den Mindestbestellwert
// der Zone, wird die Aenderung TROTZDEM gespeichert — MIT Warnung `below_minimum_order` im Ergebnis
// (anders als createOrder, das ablehnt). Der Mindestbestellwert zaehlt NUR den Warenwert, die
// Liefergebuehr NICHT (FA-11-T18): die Aenderung bleibt unter dem Mindestwert, obwohl Warenwert + Gebuehr
// ihn uebersteigt.
//
// ROT AUS DEM RICHTIGEN GRUND, solange `amendOrder` ein Stub ist (wirft „not implemented").
// 2026-10-06 Dienstag (weekday 2), 12:00 Europe/Berlin im Fenster 11:00–22:00.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000029';
const PRICE = 700;
const FEE = 250;
const MIN_ORDER = 1500;
const IN_ZONE = '99901';
const ADDRESS = {
  street: 'Teststraße',
  house_number: '7a',
  postal_code: IN_ZONE,
  city_district: 'Testviertel-Nord (erfunden)',
} as const;

interface OrderRow {
  readonly current_revision: number;
  readonly subtotal_cents: string | number;
  readonly total_cents: string | number;
}

describe('amendOrder — below minimum order warns but still saves (FA-11-T17/T18)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;
  let zoneId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    }));
    zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Testviertel-Nord (erfunden)',
      deliveryFeeCents: FEE,
      minOrderCents: MIN_ORDER,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: IN_ZONE });
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function makeDeliveryOrder(quantity: number): Promise<string> {
    const r = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `min-del-${randomUUID()}`,
          contact_name: 'Testkunde (erfunden)',
          items: [{ item_id: itemId, variant_id: variantId, quantity }],
          delivery_address: ADDRESS,
        },
        deps,
      ),
    );
    if (!r.ok) throw new Error(`setup delivery failed: ${r.error}`);
    return r.order_id;
  }

  function amendQuantity(orderId: string, quantity: number) {
    return withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `min-op-${randomUUID()}`,
          payment_recorded: false,
          items: [{ item_id: itemId, variant_id: variantId, quantity }],
        },
        deps,
      ),
    );
  }

  async function orderRow(orderId: string): Promise<OrderRow> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<OrderRow>(
        `select current_revision, subtotal_cents, total_cents from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('order missing');
      return row;
    });
  }

  it('T17/T18: dropping goods value below the minimum saves WITH warning; fee is not counted', async () => {
    // Start 3 × 700 = 2100 (>= 1500). Aendern auf 2 × 700 = 1400 Warenwert.
    const orderId = await makeDeliveryOrder(3);
    const result = await amendQuantity(orderId, 2);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.changed).toBe(true);
    expect(result.revision).toBe(2);
    // Gespeichert MIT Warnung — nicht abgelehnt.
    expect(result.warnings).toContain('below_minimum_order');

    const order = await orderRow(orderId);
    expect(order.current_revision).toBe(2);
    // Warenwert 1400 < 1500 (Mindestwert), obwohl Warenwert + Gebuehr = 1650 >= 1500 (FA-11-T18:
    // die Gebuehr zaehlt NICHT zum Vergleich).
    expect(Number(order.subtotal_cents)).toBe(2 * PRICE);
    expect(Number(order.total_cents)).toBe(2 * PRICE + FEE);
  });

  // Pruefrunde 1 SOLLTE 3: Der idempotente Replay (gleicher Schluessel) liefert `changed:false`, MUSS
  // aber die `below_minimum_order`-Warnung wieder tragen — sie wird aus dem gespeicherten Stand neu
  // abgeleitet (gueltige order_revisions-Fassung: Lieferung, Warenwert < Mindestwert der Zone).
  it('idempotent replay keeps the below_minimum_order warning (changed:false)', async () => {
    const orderId = await makeDeliveryOrder(3);
    const key = `min-replay-${randomUUID()}`;
    const input = {
      order_id: orderId,
      role: 'annahme' as const,
      actor: ANNAHME,
      idempotency_key: key,
      payment_recorded: false,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
    };
    const first = await withTenant(tenant.id, (tx) => amendOrder(tx, input, deps));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.changed).toBe(true);
    expect(first.warnings).toContain('below_minimum_order');

    const second = await withTenant(tenant.id, (tx) => amendOrder(tx, input, deps));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.changed).toBe(false);
    expect(second.warnings).toContain('below_minimum_order');
  });

  it('staying at or above the minimum saves without the warning', async () => {
    const orderId = await makeDeliveryOrder(3);
    const result = await amendQuantity(orderId, 4); // 2800 >= 1500

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).not.toContain('below_minimum_order');
    expect(result.warnings).toEqual([]);
  });

  // Pruefrunde 2 Punkt 1: Die Warnungs-Ableitung beim Replay darf einen Invariantenbruch NICHT still
  // schlucken (frueher `[]`), sondern muss — wie der Live-Pfad `resolveDeliveryForAmend` — LAUT werfen.
  // Hier: eine gueltige Liefer-Fassung existiert, aber die Zone hat keinen Mindestbestellwert mehr
  // (`min_order_cents = null`). Der Replay (gleicher Key) muss eine Exception liefern, nicht
  // `changed:false` ohne Warnung. MUSS der LETZTE Test sein: er macht die geteilte Zone unvollstaendig
  // (danach wuerde `createOrder` fuer Lieferungen `delivery_unavailable` liefern); am Ende wird der
  // Mindestwert wieder gesetzt.
  it('idempotent replay throws loudly when the revision zone lost its minimum (invariant)', async () => {
    const orderId = await makeDeliveryOrder(3);
    const key = `min-inv-${randomUUID()}`;
    const input = {
      order_id: orderId,
      role: 'annahme' as const,
      actor: ANNAHME,
      idempotency_key: key,
      payment_recorded: false,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
    };
    const first = await withTenant(tenant.id, (tx) => amendOrder(tx, input, deps));
    expect(first.ok).toBe(true);

    // Zone kuenstlich unvollstaendig machen (Eigentuemer-Rolle unter Tenant-Kontext).
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(`update delivery_zones set min_order_cents = null where id = $1`, [
        zoneId,
      ]);
    });
    try {
      await expect(withTenant(tenant.id, (tx) => amendOrder(tx, input, deps))).rejects.toThrow();
    } finally {
      await runAsTenant(migrator, tenant.id, async () => {
        await migrator.query(`update delivery_zones set min_order_cents = $2 where id = $1`, [
          zoneId,
          MIN_ORDER,
        ]);
      });
    }
  });
});
