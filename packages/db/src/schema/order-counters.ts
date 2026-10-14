import { bigint, foreignKey, pgTable, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Bestellnummer je Restaurant, nie ein globaler Serial (verriete das Volumen anderer Tenants). Das
// `update … returning` sperrt die Zeile und serialisiert so gleichzeitige Bestellungen. Luecken bei
// Rollback sind hinnehmbar; Lueckenlosigkeit traegt `order_events.seq`.
export const orderCounters = pgTable(
  'order_counters',
  {
    tenantId: uuid('tenant_id').primaryKey(),
    nextOrderNumber: bigint('next_order_number', { mode: 'number' }).notNull().default(1),
  },
  (t) => [foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] })],
);
