import { foreignKey, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { orderEvents } from './order-events.js';
import { tenants } from './tenants.js';

// Outbox-/Verteil-Zustand je Ereignis (K5 DB 2.3). Getrennt von order_events, weil hier ein UPDATE
// erlaubt ist (dort verboten). Die App-Rolle erhaelt SELECT/INSERT/UPDATE (Migration 0000).
export const eventDispatch = pgTable(
  'event_dispatch',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    eventId: uuid('event_id').notNull(),
    status: text('status').notNull().default('pending'),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.eventId] }),
    // Zusammengesetzter FK (tenant_id, event_id) -> order_events(tenant_id, id): ein Dispatch-Satz
    // kann nie auf das Ereignis eines fremden Tenants zeigen.
    foreignKey({
      columns: [t.tenantId, t.eventId],
      foreignColumns: [orderEvents.tenantId, orderEvents.id],
      name: 'event_dispatch_tenant_event_fk',
    }),
  ],
);
