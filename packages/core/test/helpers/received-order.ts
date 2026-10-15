import { randomUUID } from 'node:crypto';
import { createOrder, type Clock, type IdSource } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderResult } from '@fluvo/schemas';

// Legt ueber den echten Kern-Befehl `createOrder` eine Mitnahme-Bestellung im Zustand `received` an
// und gibt ihre id zurueck. Ausgangspunkt fuer Tests der Folge-Befehle (vorwaerts, aendern, storno).

export interface ReceivedOrderSetup {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
  readonly actor: string;
  // Vorsilbe des Idempotenz-Schluessels; der Rest ist zufaellig, jede Bestellung ist also neu.
  readonly keyPrefix: string;
  readonly quantity?: number;
  readonly note?: string;
}

export async function createReceivedOrder(
  setup: ReceivedOrderSetup,
  deps: Clock & IdSource,
): Promise<string> {
  const result = await withTenant<CreateOrderResult>(setup.tenantId, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'takeaway',
        channel: 'manual',
        actor: setup.actor,
        idempotency_key: `${setup.keyPrefix}-${randomUUID()}`,
        items: [
          { item_id: setup.itemId, variant_id: setup.variantId, quantity: setup.quantity ?? 1 },
        ],
        ...(setup.note === undefined ? {} : { note: setup.note }),
      },
      deps,
    ),
  );
  if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
  return result.order_id;
}
