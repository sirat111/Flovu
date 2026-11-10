import { randomUUID } from 'node:crypto';
import { type DbClient, runAsTenant } from '@fluvo/db/testing';
import type { OwnerIncompleteOrder, OwnerIncompleteOrders } from '@fluvo/schemas';

// Unvollständig gespeicherte Bestellungen für die Routen-Tests der Inhaber-Lesewege. `createOrder` schreibt solche
// Belege nie; sie entstehen nur aus beschädigten Daten, deshalb direkt über die Eigentümer-Rolle. Erfundene Werte.

export const BROKEN_NAME = 'Kaputt Kunde (erfunden)';
export const BROKEN_STREET = 'Bruchstraße (erfunden)';

export interface BrokenOrderOptions {
  // `cancelled_with_event`: storniert mit Ereignis zu `endedAt`; `cancelled_without_event`: Endzustand ohne Ereignis.
  readonly state?: 'received' | 'cancelled_with_event' | 'cancelled_without_event';
  readonly businessDate: string;
  readonly endedAt?: string;
}

// Eine Lieferung ohne PLZ (nur Name und Straße sind da): Die Lesewege der Annahme sondern sie als
// `delivery_without_address` aus. Ohne Ereignis im Endzustand wird sie zu `end_state_without_event`.
export async function insertBrokenDelivery(
  migrator: DbClient,
  tenantId: string,
  opts: BrokenOrderOptions,
): Promise<string> {
  const id = randomUUID();
  const state = opts.state ?? 'received';
  const status = state === 'received' ? 'received' : 'cancelled';
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into orders
         (id, tenant_id, order_number, order_type, status, business_date, channel,
          subtotal_cents, total_cents)
       values ($1, $2, $3, 'delivery', $4, $5::date, 'manual', 795, 795)`,
      [id, tenantId, id, status, opts.businessDate],
    );
    await migrator.query(
      `insert into order_customer_details
         (order_id, tenant_id, contact_name, delivery_street)
       values ($1, $2, $3, $4)`,
      [id, tenantId, BROKEN_NAME, BROKEN_STREET],
    );
    if (state === 'cancelled_with_event') {
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
         values ($1, 1, $2, 'order.cancelled',
                 '{"to":"cancelled","reason_code":"fehleingabe"}'::jsonb, 'system', $3::timestamptz)`,
        [tenantId, id, opts.endedAt ?? `${opts.businessDate}T09:00:00.000Z`],
      );
    }
  });
  return id;
}

// Die genannten Bestellungen; eine nicht vollständig geprüfte Antwort ist in diesen Tests ein Fehler.
export function checkedOrders(incomplete: OwnerIncompleteOrders): readonly OwnerIncompleteOrder[] {
  if (incomplete.unchecked.length > 0) throw new Error('unvollständige Bestellungen nicht geprüft');
  return incomplete.orders;
}
