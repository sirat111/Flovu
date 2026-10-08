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

// Unveraenderliches Ereignisprotokoll (append-only, [FEST 7]). `seq` ist je Bestellung lueckenlos
// (vom Writer vergeben, kein BIGSERIAL); ohne `order_id` ist `seq` null (architect-Entscheidung 1).
// `actor` ist eine reine ID (kein FK). RLS/Policy/Grants (nur SELECT/INSERT fuer die App-Rolle)
// setzt die Migration 0000 von Hand.
export const orderEvents = pgTable(
  'order_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    seq: bigint('seq', { mode: 'number' }),
    // order_id ist nullable; ab AP-022 traegt ein bestellbezogenes Ereignis den zusammengesetzten
    // Fremdschluessel (tenant_id, order_id) -> orders (Q42). Ereignisse ohne Bestellbezug lassen beide
    // null; der FK greift dann nicht (NULL in einer FK-Spalte = keine Pruefung).
    orderId: uuid('order_id'),
    type: text('type').notNull(),
    payload: jsonb('payload'),
    actor: text('actor').notNull(),
    idempotencyKey: text('idempotency_key'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // seq je (tenant_id, order_id) eindeutig — nur fuer Ereignisse mit Bestellbezug.
    uniqueIndex('order_events_tenant_order_seq_uq')
      .on(t.tenantId, t.orderId, t.seq)
      .where(sql`order_id is not null`),
    // Doppelte/Offline-Aktionen wirkungslos: Idempotenz-Schluessel je Tenant eindeutig.
    uniqueIndex('order_events_tenant_idempotency_uq')
      .on(t.tenantId, t.idempotencyKey)
      .where(sql`idempotency_key is not null`),
    // Zusammengesetzte Eindeutigkeit fuer den FK aus event_dispatch (tenant_id, id) — als echte
    // UNIQUE-Constraint (nicht nur Index), damit der zusammengesetzte Fremdschluessel sie referenzieren kann.
    unique('order_events_tenant_id_uq').on(t.tenantId, t.id),
    // Invariante: seq und order_id sind gekoppelt — entweder beide gesetzt (Bestellbezug) oder beide
    // null (Ereignis ohne Bestellbezug). Verhindert "order_id ohne seq" und umgekehrt auf DB-Ebene.
    check('order_events_seq_order_ck', sql`(order_id is null) = (seq is null)`),
    // AP-022 (Q42): ein bestellbezogenes Ereignis kann nicht auf eine fremde/fehlende Bestellung
    // zeigen. Zusammengesetzt (tenant_id, order_id), damit eine Zeile nie auf einen fremden Tenant
    // verweist. In der Migration als NOT VALID angelegt (orders traegt FORCE RLS; der Scan joint
    // orders ohne app.tenant_id → 42704) — der FK wird bei jedem INSERT/UPDATE voll erzwungen.
    foreignKey({
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }),
  ],
);
