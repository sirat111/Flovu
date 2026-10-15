import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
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
// (Migration 0000). `seq` vergibt der Writer je Bestellung lueckenlos.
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
