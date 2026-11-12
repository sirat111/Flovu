import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

// Test-Seeds als Eigentuemer-Rolle (`fluvo_migrator`): Das Anlegen setzt
// `app.tenant_id` per `set_config(..., true)` auf die **neue** id und laeuft so unter dem
// Tenant-Kontext der neuen Zeile — die RLS bleibt aktiv (FORCE gilt auch fuer den Eigentuemer),
// nichts wird umgangen. Erfundene, erkennbar unechte Testdaten; keine Personendaten.

export interface SeededTenant {
  readonly id: string;
  readonly name: string;
  readonly timezone: string;
}

export async function seedTenant(
  migrator: Client,
  overrides: Partial<SeededTenant> = {},
): Promise<SeededTenant> {
  const tenant: SeededTenant = {
    id: overrides.id ?? randomUUID(),
    name: overrides.name ?? 'Test-Pizzeria (erfunden)',
    timezone: overrides.timezone ?? 'Europe/Berlin',
  };
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenant.id]);
    await migrator.query(`insert into tenants (id, name, timezone) values ($1, $2, $3)`, [
      tenant.id,
      tenant.name,
      tenant.timezone,
    ]);
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
  return tenant;
}

// Legt ein order_events-Ereignis als Eigentuemer an (fuer Lese-/Append-only-/Isolationstests, die
// eine bestehende Zeile brauchen). Unter Tenant-Kontext der Zeile. Gibt die neue id zurueck.
//
// NUR fuer Ereignisse OHNE Bestellbezug (`orderId` muss null sein): dieser Seed vergibt kein `seq`,
// und die DB-Invariante koppelt seq↔order_id (CHECK). Fuer bestellbezogene Ereignisse ist der
// Produktions-Writer `appendOrderEvent` zustaendig (vergibt die lueckenlose Nummer). Ein orderId
// != null wird hier bewusst laut abgelehnt, statt an der CHECK-Constraint undurchsichtig zu scheitern.
export async function seedOrderEvent(
  migrator: Client,
  tenantId: string,
  fields: {
    readonly orderId: null;
    readonly type: string;
    readonly actor: string;
    readonly idempotencyKey?: string | null;
    // Payload und fester Zeitpunkt (Standard: keiner bzw. now()) — fuer Lesewege ueber das Protokoll.
    readonly payload?: Readonly<Record<string, unknown>> | null;
    readonly occurredAt?: Date | string;
  },
): Promise<string> {
  if (fields.orderId !== null) {
    throw new Error(
      'seedOrderEvent: nur fuer order_id = null; fuer Bestellereignisse appendOrderEvent nutzen',
    );
  }
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    const res = await migrator.query<{ id: string }>(
      `insert into order_events (tenant_id, order_id, type, actor, idempotency_key, payload, occurred_at)
       values ($1, $2, $3, $4, $5, $6::jsonb, coalesce($7::timestamptz, now()))
       returning id`,
      [
        tenantId,
        fields.orderId,
        fields.type,
        fields.actor,
        fields.idempotencyKey ?? null,
        fields.payload === undefined || fields.payload === null
          ? null
          : JSON.stringify(fields.payload),
        fields.occurredAt ?? null,
      ],
    );
    await migrator.query('commit');
    const id = res.rows[0]?.id;
    if (id === undefined) throw new Error('seedOrderEvent: insert returned no id');
    return id;
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
}

// Legt eine minimale `orders`-Zeile als Eigentuemer an (unter Tenant-Kontext). `order_events` traegt
// den Fremdschluessel (tenant_id, order_id) → orders; bestellbezogene Ereignisse brauchen deshalb eine
// echte Bestellung. Dieser Helper liefert genau diese Zeile fuer die Ereignistests
// (seq/Idempotenz/Invariante/Isolation) — der Produktions-Pfad ist `createOrder`.
// `order_number` = die uebergebene id (eindeutig je Tenant). Beträge 0 (reine Geruest-Zeile).
export async function seedOrder(
  migrator: Client,
  tenantId: string,
  orderId: string,
): Promise<string> {
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    await migrator.query(
      `insert into orders
         (id, tenant_id, order_number, order_type, status, business_date, channel,
          subtotal_cents, total_cents)
       values ($1, $2, $3, 'takeaway', 'received', current_date, 'manual', 0, 0)`,
      [orderId, tenantId, orderId],
    );
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
  return orderId;
}

// Legt den Kopf-Stand einer Fassung (order_revisions) als Eigentuemer an, z. B. als Anker fuer einen Druckauftrag, der
// genau eine Fassung druckt. Unter Tenant-Kontext; erfundene Betraege, `created_by` ist eine Akteur-ID.
export async function seedOrderRevision(
  migrator: Client,
  tenantId: string,
  orderId: string,
  revision: number,
): Promise<void> {
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    await migrator.query(
      `insert into order_revisions
         (id, tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents,
          total_cents, delivery_zone_id, created_by, created_at)
       values ($1, $2, $3, $4, 'takeaway', 0, null, 0, null, 'system', now())`,
      [randomUUID(), tenantId, orderId, revision],
    );
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
}

// Legt eine Bestellposition (order_items) als Eigentuemer an, z. B. als Anker fuer eine
// Positionsnotiz (FK order_item_notes → order_items). Unter Tenant-Kontext; erfundene Werte.
export async function seedOrderItem(
  migrator: Client,
  tenantId: string,
  orderId: string,
  position: { readonly revision?: number; readonly positionNo?: number } = {},
): Promise<void> {
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    await migrator.query(
      `insert into order_items
         (tenant_id, order_id, revision, position_no, item_name_snapshot, quantity,
          unit_price_cents, tax_rate, line_total_cents)
       values ($1, $2, $3, $4, 'Pizza Margherita (erfunden)', 1, 795, 'reduced', 795)`,
      [tenantId, orderId, position.revision ?? 1, position.positionNo ?? 1],
    );
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
}

// Legt einen event_dispatch-Satz (Outbox-Zustand) als Eigentuemer an. Unter Tenant-Kontext.
export async function seedEventDispatch(
  migrator: Client,
  tenantId: string,
  eventId: string,
  status: 'pending' | 'dispatched' | 'failed' = 'pending',
): Promise<void> {
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    await migrator.query(
      `insert into event_dispatch (tenant_id, event_id, status) values ($1, $2, $3)`,
      [tenantId, eventId, status],
    );
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
}
