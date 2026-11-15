import { randomUUID } from 'node:crypto';
import { type DbClient, runAsTenant } from '@fluvo/db/testing';

// Unvollständig gespeicherte Bestellungen für die Kern-Tests. `createOrder` schreibt solche Belege nie; sie entstehen
// nur aus beschädigten Daten, deshalb roh über die Eigentümer-Rolle unter Tenant-Kontext. Erfundene Werte.

export const BROKEN_NAME = 'Kaputt Kundin (erfunden)';
export const BROKEN_STREET = 'Bruchweg (erfunden)';
export const BROKEN_PHONE = '+49 30 23125 551';

export interface BrokenOrderOptions {
  // `cancelled_with_event`: storniert mit Ereignis zu `endedAt`; `cancelled_without_event`: Endzustand ohne Ereignis.
  readonly state?: 'received' | 'cancelled_with_event' | 'cancelled_without_event';
  readonly businessDate: string;
  readonly endedAt?: string;
  readonly createdAt?: string;
  // Ohne Angabe die ID, damit Nummern je Tenant nie kollidieren.
  readonly orderNumber?: string;
}

// Eine Lieferung ohne PLZ (nur Name, Rufnummer und Straße sind da): Die Lesewege der Annahme sondern sie als
// `delivery_without_address` aus, im Endzustand ohne Ereignis als `end_state_without_event`.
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
          subtotal_cents, total_cents, created_at)
       values ($1, $2, $3, 'delivery', $4, $5::date, 'manual', 795, 795,
               coalesce($6::timestamptz, now()))`,
      [id, tenantId, opts.orderNumber ?? id, status, opts.businessDate, opts.createdAt ?? null],
    );
    await migrator.query(
      `insert into order_customer_details
         (order_id, tenant_id, contact_name, contact_phone, delivery_street)
       values ($1, $2, $3, $4, $5)`,
      [id, tenantId, BROKEN_NAME, BROKEN_PHONE, BROKEN_STREET],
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

// Eine heile, übergebene Abholung mit Endereignis: Sie steht in jeder Liste ganz normal.
export async function insertIntactHandedOver(
  migrator: DbClient,
  tenantId: string,
  businessDate: string,
): Promise<string> {
  const id = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into orders
         (id, tenant_id, order_number, order_type, status, business_date, channel,
          subtotal_cents, total_cents)
       values ($1, $2, $3, 'pickup', 'handed_over', $4::date, 'manual', 795, 795)`,
      [id, tenantId, id, businessDate],
    );
    await migrator.query(
      `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
       values ($1, 1, $2, 'order.handed_over', '{"to":"handed_over"}'::jsonb, 'system',
               $3::timestamptz)`,
      [tenantId, id, `${businessDate}T09:00:00.000Z`],
    );
  });
  return id;
}

export interface ReviewEvent {
  readonly actor: string;
  readonly payload: unknown;
  readonly idempotency_key: string | null;
}

// Die Ereignisse „gesehen“ einer Bestellung, in ihrer Folge.
export async function reviewEventsOf(
  migrator: DbClient,
  tenantId: string,
  orderId: string,
): Promise<readonly ReviewEvent[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<ReviewEvent>(
      `select actor, payload, idempotency_key from order_events
        where tenant_id = $1 and order_id = $2 and type = 'order.incomplete_reviewed'
        order by seq`,
      [tenantId, orderId],
    );
    return res.rows;
  });
}

// Alle Ereignisse „gesehen“ eines Tenants: So fällt auch ein Ereignis an einer falschen Bestellung auf.
export async function reviewEventCountOf(migrator: DbClient, tenantId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n from order_events
        where tenant_id = $1 and type = 'order.incomplete_reviewed'`,
      [tenantId],
    );
    return Number(res.rows[0]?.n ?? '0');
  });
}
