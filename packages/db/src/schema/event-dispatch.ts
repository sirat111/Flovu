import { foreignKey, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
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
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.eventId] }),
    // Zusammengesetzt: nie das Ereignis eines fremden Tenants.
    foreignKey({
      columns: [t.tenantId, t.eventId],
      foreignColumns: [orderEvents.tenantId, orderEvents.id],
      name: 'event_dispatch_tenant_event_fk',
    }),
  ],
);
