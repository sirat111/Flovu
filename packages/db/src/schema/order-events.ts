import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { orders } from './orders.js';
import { tenants } from './tenants.js';

// Unveraenderliches Ereignisprotokoll (GoBD-Audit-Trail): Laufzeitrolle nur SELECT/INSERT
// (Migration 0000), und ein Trigger haelt auch die Eigentuemerin davon ab, etwas daran zu aendern (Migration 0076).
// `seq` vergibt der Writer je Bestellung lueckenlos.
export const orderEvents = pgTable(
  'order_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    seq: bigint('seq', { mode: 'number' }),
    // Null bei Ereignissen ohne Bestellbezug; der FK prueft dann nicht.
    orderId: uuid('order_id'),
    type: text('type').notNull(),
    payload: jsonb('payload'),
    actor: text('actor').notNull(),
    idempotencyKey: text('idempotency_key'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('order_events_tenant_order_seq_uq')
      .on(t.tenantId, t.orderId, t.seq)
      .where(sql`order_id is not null`),
    // Treibt die „erledigt heute"-Abfrage ereignisgetrieben: Endereignisse eines Tenants nach Zeit,
    // ohne alle terminalen Bestellungen zu scannen. Partiell auf die vier Endereignis-Typen.
    index('order_events_tenant_end_occurred_idx')
      .on(t.tenantId, t.occurredAt)
      .where(
        sql`type in ('order.delivered', 'order.handed_over', 'order.ended_unpaid', 'order.cancelled')`,
      ),
    // Traegt das Inhaber-Protokoll: Ereignisse ohne Bestellbezug (Pflege, Anmeldungen) eines Tenants nach Zeit
    // rueckwaerts, ohne alle Bestell-Ereignisse zu lesen. Ohne feste Typliste, damit neue Pflege-Arten keinen neuen
    // Index brauchen; `id` macht den Cursor (Zeit, ID) eindeutig.
    index('order_events_tenant_unbound_occurred_idx')
      .on(t.tenantId, t.occurredAt, t.id)
      .where(sql`order_id is null`),
    // Traegt das ganze Inhaber-Protokoll in einem Lauf nach Zeit rueckwaerts: die Ereignisse ohne Bestellbezug und von
    // den Bestell-Ereignissen nur Storno, Aenderung, Ende ohne Uebergabe, das „Gesehen“ an einer unvollstaendig
    // gespeicherten Bestellung und eine Anlage mit Gesamtpreis von Hand. Die Bedingung steht Wort fuer Wort so in der
    // Abfrage (`readOwnerLog`), damit der Planer den Index nimmt.
    index('order_events_tenant_owner_log_idx')
      .on(t.tenantId, t.occurredAt, t.id)
      .where(
        sql`order_id is null or type in ('order.cancelled', 'order.amended', 'order.ended_unpaid', 'order.incomplete_reviewed') or (type = 'order.created' and payload @> '{"manual_total": true}'::jsonb)`,
      ),
    // Traegt den Betreiber im Inhaber-Protokoll: jedes seiner Ereignisse, auch an Bestellungen, nach Zeit rueckwaerts
    // (ADR 0075 Punkt 4). Die Bedingung steht Wort fuer Wort so in der Abfrage (`readOwnerLog`).
    index('order_events_tenant_operator_idx')
      .on(t.tenantId, t.occurredAt, t.id)
      .where(sql`actor like 'operator:%'`),
    // Macht doppelte und nachgereichte Offline-Aktionen wirkungslos.
    uniqueIndex('order_events_tenant_idempotency_uq')
      .on(t.tenantId, t.idempotencyKey)
      .where(sql`idempotency_key is not null`),
    // Echte Constraint statt nur Index, damit der Fremdschluessel aus event_dispatch sie referenzieren kann.
    unique('order_events_tenant_id_uq').on(t.tenantId, t.id),
    check('order_events_seq_order_ck', sql`(order_id is null) = (seq is null)`),
    // In der Migration NOT VALID angelegt, weil der Validierungs-Scan unter FORCE RLS ohne
    // app.tenant_id scheitert; fuer jede neue Zeile wird der FK dennoch voll erzwungen.
    foreignKey({
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }),
  ],
);
