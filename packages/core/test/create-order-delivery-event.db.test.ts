import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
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

// Ereignis-Log bei Lieferung (AP-020, [FEST 7/8], Risiko „Personendaten im Event"): `createOrder`
// schreibt genau ein `order.created` OHNE Personendaten — insbesondere steht die Lieferadresse nie in
// der Payload, auch nicht als Teilstring von Straße/PLZ/Ortsteil. Die Adresse lebt ausschließlich in
// `order_customer_details.delivery_*` (Klasse a). Rot aus dem richtigen Grund, solange der Liefer-Zweig
// fehlt.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Europe/Berlin, Dienstag
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

const STREET = 'Geheimstraße (erfunden)';
const POSTAL = '99901';
const DISTRICT = 'Geheimviertel (erfunden)';

interface EventRow {
  readonly type: string;
  readonly seq: string | number | null;
  readonly payload: Record<string, unknown> | null;
}

describe('createOrder — delivery writes one personal-data-free event (address never in payload)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 1500,
    }));
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      deliveryFeeCents: 250,
      minOrderCents: 1500,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: POSTAL });
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('writes a single order.created with seq 1 and no address in the payload', async () => {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `event-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          contact_name: 'Testkunde',
          delivery_address: {
            street: STREET,
            house_number: '7a',
            postal_code: POSTAL,
            city_district: DISTRICT,
          },
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const events = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<EventRow>(
        `select type, seq, payload from order_events where order_id = $1 order by seq`,
        [result.order_id],
      );
      return res.rows;
    });
    expect(events).toHaveLength(1);
    const ev = events[0];
    expect(ev?.type).toBe('order.created');
    expect(Number(ev?.seq)).toBe(1);

    const serialized = JSON.stringify(ev?.payload ?? {});
    expect(serialized).not.toContain(STREET);
    expect(serialized).not.toContain(DISTRICT);
    // Die PLZ darf ebenfalls nicht als Teilstring auftauchen.
    expect(serialized).not.toContain(POSTAL);
  });
});
