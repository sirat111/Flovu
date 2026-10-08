import {
  amendOrder,
  createOrder,
  MAX_ORDER_TOTAL_CENTS,
  MAX_UNIT_PRICE_CENTS,
  type CreateOrderResult,
} from '@fluvo/core';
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

// AP-023, Pruefrunde 2 Punkt 2: Auch der Kopier-Pfad (reiner Bestellartwechsel, `items` undefiniert)
// muss die Obergrenze pruefen — beim Wechsel zu Lieferung kommt eine Gebuehr auf die Summe, die den
// gueltigen Abhol-Stand knapp ueber die Gesamtobergrenze schieben kann. `amendOrder` wendet dort
// `applyDeliveryFee` auf den kopierten Stand an und prueft `exceedsOrderLimits` → `invalid_input`,
// nichts geschrieben.
//
// 2026-10-06 Dienstag (weekday 2), 12:00 Europe/Berlin im Fenster 11:00–22:00.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const ANNAHME = 'user:0a11ce00-0000-4000-8000-00000000003f';
const IN_ZONE = '99901';
const FEE = 250;
// Einzelpreis an der Obergrenze; 10 Stueck ergeben GENAU die Gesamtobergrenze (erlaubt, da `>` prueft).
const UNIT = MAX_UNIT_PRICE_CENTS;
const QTY = MAX_ORDER_TOTAL_CENTS / MAX_UNIT_PRICE_CENTS; // 10
const ADDRESS = {
  street: 'Teststraße',
  house_number: '7a',
  postal_code: IN_ZONE,
  city_district: 'Testviertel-Nord (erfunden)',
} as const;

describe('amendOrder — order-type switch to delivery respects the total cap on the copy path', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: UNIT,
    }));
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      deliveryFeeCents: FEE,
      minOrderCents: 1500,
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

  async function head(orderId: string): Promise<{ order_type: string; current_revision: number }> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ order_type: string; current_revision: number }>(
        `select order_type, current_revision from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('order missing');
      return { order_type: row.order_type, current_revision: Number(row.current_revision) };
    });
  }
  async function amendedCount(orderId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where order_id = $1 and type = 'order.amended'`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('pickup at the total cap -> switching to delivery adds a fee and is rejected (invalid_input)', async () => {
    // Abholung an der Gesamtobergrenze (QTY × UNIT == MAX_ORDER_TOTAL_CENTS; keine Gebuehr).
    const created = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `limit-pick-${randomUUID()}`,
          contact_name: 'Testkunde (erfunden)',
          items: [{ item_id: itemId, variant_id: variantId, quantity: QTY }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup pickup failed: ${created.error}`);

    // Reiner Bestellartwechsel zu Lieferung (keine neuen Positionen) → Kopier-Pfad; Gebuehr draufgerechnet
    // (MAX + 250) ueberschreitet die Obergrenze.
    const result = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: created.order_id,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `limit-op-${randomUUID()}`,
          payment_recorded: false,
          order_type: 'delivery',
          delivery_address: ADDRESS,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'invalid_input' });

    // Nichts geschrieben: Bestellart/Fassung unveraendert, kein order.amended.
    expect(await head(created.order_id)).toEqual({ order_type: 'pickup', current_revision: 1 });
    expect(await amendedCount(created.order_id)).toBe(0);
  });
});
