import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { orderEvents } from './order-events.js';
import { tenants } from './tenants.js';

// Outbox-Zustand je Ereignis, getrennt von order_events, weil hier ein UPDATE erlaubt ist (dort
// verboten).
export const eventDispatch = pgTable(
  'event_dispatch',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    eventId: uuid('event_id').notNull(),
    status: text('status').notNull().default('pending'),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    // Fehlerbuchführung des Verteilers (ADR 0056): nur Zähler und Fehlercode, nie eine Meldung.
    attempts: integer('attempts').notNull().default(0),
    lastErrorCode: text('last_error_code'),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.eventId] }),
    // Zusammengesetzt: nie das Ereignis eines fremden Tenants.
    foreignKey({
      columns: [t.tenantId, t.eventId],
      foreignColumns: [orderEvents.tenantId, orderEvents.id],
      name: 'event_dispatch_tenant_event_fk',
    }),
    check('event_dispatch_status_ck', sql`status in ('pending', 'dispatched', 'failed')`),
    // Nur ein kurzer Code, nie eine Meldung: Der Scan zeigt offene Zeilen aller Tenants (Regel 8).
    check('event_dispatch_last_error_code_ck', sql`last_error_code ~ '^[A-Za-z0-9_.:-]{1,64}$'`),
    // Der Verteiler sucht jede Sekunde über alle Tenants nach offener Arbeit (ADR 0056).
    index('event_dispatch_pending_idx')
      .on(t.tenantId)
      .where(sql`status = 'pending'`),
  ],
);
