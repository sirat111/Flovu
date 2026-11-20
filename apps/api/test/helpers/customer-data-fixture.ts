import { randomUUID } from 'node:crypto';
import { advanceOrder, createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { RememberCustomerAnswer } from '@fluvo/schemas';
import {
  type DbClient,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import type { ApiDeps } from '../../src/deps.js';

// Lieferungen mit Kundendaten fuer die Routen-Tests von Auskunft und Loeschung: in einem schon angelegten Restaurant
// (das der Sitzung), ueber die echten Kern-Befehle. Erfundene, erkennbar unechte Testdaten.

export const CUSTOMER_DATA_POSTAL = '99A88';
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000401';

export interface CustomerDataShop {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

export async function seedCustomerDataShop(
  migrator: DbClient,
  tenantId: string,
): Promise<CustomerDataShop> {
  const tree = await seedMenuTree(migrator, tenantId);
  const { itemId, variantId } = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
    priceCents: 1500,
  });
  const zoneId = await seedDeliveryZone(migrator, tenantId, {
    name: 'Zone Auskunft (erfunden)',
    deliveryFeeCents: 250,
    minOrderCents: 1000,
  });
  await seedDeliveryZonePostalCode(migrator, tenantId, zoneId, CUSTOMER_DATA_POSTAL);
  return { tenantId, itemId, variantId };
}

export interface CustomerDataDelivery {
  readonly phone: string;
  readonly name: string;
  readonly remember?: RememberCustomerAnswer;
  readonly positionNote?: string;
  // Offen lassen: nicht als geliefert abschliessen.
  readonly open?: boolean;
}

export async function createCustomerDataDelivery(
  shop: CustomerDataShop,
  deps: ApiDeps,
  spec: CustomerDataDelivery,
): Promise<{ readonly orderId: string; readonly orderNumber: string }> {
  const result = await withTenant(shop.tenantId, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'delivery',
        channel: 'manual',
        actor: STAFF,
        idempotency_key: `privacy-${randomUUID()}`,
        items: [
          {
            item_id: shop.itemId,
            variant_id: shop.variantId,
            quantity: 1,
            ...(spec.positionNote === undefined ? {} : { note: spec.positionNote }),
          },
        ],
        contact_name: spec.name,
        contact_phone: spec.phone,
        note: 'Hinterhof (erfunden)',
        delivery_address: {
          street: 'Auskunftsweg (erfunden)',
          house_number: '4A',
          postal_code: CUSTOMER_DATA_POSTAL,
          city_district: 'Auskunftsviertel (erfunden)',
          floor: '1. OG (erfunden)',
        },
        remember_customer: spec.remember ?? 'no',
      },
      deps,
    ),
  );
  if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
  if (spec.open !== true) {
    const advanced = await withTenant(shop.tenantId, (tx) =>
      advanceOrder(
        tx,
        { order_id: result.order_id, role: 'annahme', actor: STAFF, to: 'delivered' },
        deps,
      ),
    );
    if (!advanced.ok) throw new Error(`Bestellung nicht geliefert: ${advanced.error}`);
  }
  return { orderId: result.order_id, orderNumber: result.order_number };
}
