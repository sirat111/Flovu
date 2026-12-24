import {
  amendOrder,
  readOrderDetail,
  readRevisionPositions,
  readTenantProfile,
  requestChangedBon,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  encodeStarPrnt,
  renderReceipt,
  type HandedOut,
  type ReceiptCopy,
} from '@fluvo/module-printing';
import { randomUUID } from 'node:crypto';
import { POSTAL, STAFF, type PrintingRestaurant } from './printing-fixture.js';

// Helfer der Tests zum geänderten Bon (FA-06 4e): Änderungen über den echten Kern-Befehl `amendOrder` und der
// erwartete Bon, gebaut aus der heutigen Fassung und einer genannten früheren. Erfundene Testdaten.

function depsAt(at: Date) {
  return { now: () => at, newId: () => randomUUID() };
}

// Neue Menge der einen Position; jede Änderung ergibt eine neue Fassung.
export async function amendQuantity(
  restaurant: PrintingRestaurant,
  orderId: string,
  quantity: number,
  at: Date,
): Promise<number> {
  const amended = await withTenant(restaurant.tenantId, (tx) =>
    amendOrder(
      tx,
      {
        order_id: orderId,
        role: 'annahme',
        actor: STAFF,
        idempotency_key: `amend-${randomUUID()}`,
        items: [{ item_id: restaurant.itemId, variant_id: restaurant.variantId, quantity }],
      },
      depsAt(at),
    ),
  );
  if (!amended.ok) throw new Error(`amendOrder failed: ${amended.error}`);
  return amended.revision;
}

// Nur die Bestellart wechselt, die Positionen bleiben (ADR 0022).
export async function amendOrderType(
  restaurant: PrintingRestaurant,
  orderId: string,
  orderType: 'delivery' | 'pickup' | 'takeaway',
  at: Date,
): Promise<number> {
  const amended = await withTenant(restaurant.tenantId, (tx) =>
    amendOrder(
      tx,
      orderType === 'delivery'
        ? {
            order_id: orderId,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `amend-type-${randomUUID()}`,
            order_type: 'delivery',
            delivery_address: {
              street: 'Probeweg (erfunden)',
              house_number: '2D',
              postal_code: POSTAL,
            },
          }
        : {
            order_id: orderId,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `amend-type-${randomUUID()}`,
            order_type: orderType,
          },
      depsAt(at),
    ),
  );
  if (!amended.ok) throw new Error(`amendOrder failed: ${amended.error}`);
  return amended.revision;
}

// Nur die Lieferadresse einer Lieferung wechselt; Positionen und Betrag bleiben.
export async function amendAddress(
  restaurant: PrintingRestaurant,
  orderId: string,
  at: Date,
): Promise<number> {
  const amended = await withTenant(restaurant.tenantId, (tx) =>
    amendOrder(
      tx,
      {
        order_id: orderId,
        role: 'annahme',
        actor: STAFF,
        idempotency_key: `amend-address-${randomUUID()}`,
        order_type: 'delivery',
        delivery_address: {
          street: 'Umzugsweg (erfunden)',
          house_number: '7D',
          postal_code: POSTAL,
        },
      },
      depsAt(at),
    ),
  );
  if (!amended.ok) throw new Error(`amendOrder failed: ${amended.error}`);
  return amended.revision;
}

// Der geänderte Bon, wie er aus dem HEUTIGEN Stand entsteht, markiert gegen die Fassung `previousRevision`
// (`null`: ohne Markierungen), mit der Zeit der heutigen Fassung; mit `handedOut` schon einmal abgeholt.
export async function changedReceiptBytes(
  tenantId: string,
  orderId: string,
  copy: ReceiptCopy,
  previousRevision: number | null,
  changedAt: Date,
  handedOut?: HandedOut,
): Promise<Uint8Array> {
  return withTenant(tenantId, async (tx) => {
    const detail = await readOrderDetail(tx, orderId);
    if (!detail.ok) throw new Error('order not readable');
    let previous = null;
    if (previousRevision !== null) {
      const read = await readRevisionPositions(tx, orderId, previousRevision);
      if (!read.ok) throw new Error('previous revision not readable');
      previous = read.revision;
    }
    const restaurant = await readTenantProfile(tx);
    return encodeStarPrnt(
      renderReceipt({
        order: detail.detail,
        restaurant,
        copy,
        bon_type: 'changed',
        changed: { changed_at: changedAt.toISOString(), previous },
        ...(handedOut === undefined ? {} : { handed_out: handedOut }),
      }),
    );
  });
}

// Ein Tipp auf „Geänderten Bon drucken“ für die genannte Fassung, mit eigenem Schlüssel.
export async function tapChangedBon(
  tenantId: string,
  orderId: string,
  revision: number,
  at: Date,
): Promise<void> {
  const result = await withTenant(tenantId, (tx) =>
    requestChangedBon(
      tx,
      {
        order_id: orderId,
        actor: STAFF,
        revision,
        idempotency_key: `changed-${randomUUID()}`,
      },
      depsAt(at),
    ),
  );
  if (!result.ok || !result.changed) throw new Error('requestChangedBon did not record a request');
}
