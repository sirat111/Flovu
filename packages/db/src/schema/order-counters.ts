import { bigint, foreignKey, pgTable, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Bestellnummern-Zaehler je Tenant (AP-019, architect-Entscheidung 1, K5): fortlaufend je Restaurant,
// nie ein globaler Serial (verraet Fremdvolumen). `createOrder` zieht die Nummer mit
// `update … set next_order_number = next_order_number + 1 … returning` — die Zeilensperre
// serialisiert gleichzeitige Bestellungen desselben Tenants. Luecken bei Rollback sind hinnehmbar;
// Lueckenlosigkeit traegt `order_events.seq` (fiskalischer Vorbehalt S1/Q2). Darum braucht
// `fluvo_app` hier zusaetzlich UPDATE (SELECT/INSERT/UPDATE, kein DELETE — Migration 0002).
export const orderCounters = pgTable(
  'order_counters',
  {
    tenantId: uuid('tenant_id').primaryKey(),
    // Naechste zu vergebende Nummer (beginnt bei 1).
    nextOrderNumber: bigint('next_order_number', { mode: 'number' }).notNull().default(1),
  },
  (t) => [foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] })],
);
