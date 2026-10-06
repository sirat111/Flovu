import { foreignKey, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { orders } from './orders.js';
import { tenants } from './tenants.js';

// Personendaten einer Bestellung (AP-019, K5, Klasse a — ADR 0016), 1:0..1 zu `orders`
// (`order_id` ist Primaer- UND Fremdschluessel). Die Zeile existiert nur, wenn irgendein Feld gesetzt
// ist (Mitnehmen ohne Angaben → keine Zeile, nichts zu loeschen). Alle Felder nullable: die
// Namenspflicht ist eine Kern-Validierung je Bestellart/Einstellung, kein NOT NULL. Wird nach Frist
// als ganze Zeile geloescht (Betreiber-Pfad, spaetere Scheibe) — `orders`/`order_items`/`order_events`
// bleiben als Beleg. Nie in Ereignissen, Logs, Fehlermeldungen oder URLs.
export const orderCustomerDetails = pgTable(
  'order_customer_details',
  {
    orderId: uuid('order_id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    contactName: text('contact_name'),
    contactPhone: text('contact_phone'),
    note: text('note'),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }),
    // Tenant-fuehrender Zugriff (RLS-Policy filtert ueber tenant_id).
    unique('order_customer_details_tenant_order_uq').on(t.tenantId, t.orderId),
  ],
);
