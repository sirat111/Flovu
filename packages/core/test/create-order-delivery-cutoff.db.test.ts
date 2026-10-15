import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedOpeningHours,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Kurz nach Mitternacht (FA-18-T10 + Geschaeftstag): Ein Fenster „Fr 17:00–02:00" geht ueber
// Mitternacht und gehoert zum Beginntag Freitag. Eine Lieferbestellung um Sa 01:30 Ortszeit ist offen
// (Teil des Freitag-Betriebs) UND faellt wegen der Tagesgrenze 04:00 auf den GESCHAEFTSTAG Freitag
// (Vortag). 2026-10-09 ist ein Freitag (weekday 5). Uhr hereingereicht.

// Sa 2026-10-10 01:30 Europe/Berlin (CEST, UTC+2) == 2026-10-09T23:30:00Z.
const AFTER_MIDNIGHT = new Date('2026-10-09T23:30:00.000Z');
const deps = fixedDeps(AFTER_MIDNIGHT);

interface OrderRow {
  readonly status: string;
  readonly business_date: string | Date;
  readonly delivery_zone_id: string | null;
}

describe('createOrder — delivery just after midnight (window over midnight, business_date = previous day)', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;
  let zoneId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 1500,
    }));
    zoneId = await seedDeliveryZone(migrator, tenant.id, {
      deliveryFeeCents: 250,
      minOrderCents: 1500,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: '99901' });
    // Freitag-Fenster über Mitternacht.
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 5,
      openTime: '17:00',
      closeTime: '02:00',
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('accepts the order and stamps the business_date to the Friday (begin day)', async () => {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `call-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          contact_name: 'Testkunde',
          delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: '99901' },
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const order = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<OrderRow>(
        `select status, business_date::text as business_date, delivery_zone_id from orders where id = $1`,
        [result.order_id],
      );
      return res.rows[0];
    });
    expect(order?.status).toBe('received');
    expect(order?.delivery_zone_id).toBe(zoneId);
    // Tagesgrenze 04:00: 01:30 zählt zum Vortag → Freitag 2026-10-09.
    expect(String(order?.business_date).slice(0, 10)).toBe('2026-10-09');
  });
});
