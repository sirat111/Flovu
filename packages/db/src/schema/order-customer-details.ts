import { foreignKey, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { orders } from './orders.js';
import { tenants } from './tenants.js';

// Personendaten einer Bestellung (Klasse a, ADR 0016), getrennt von `orders`, damit sie nach Frist als
// ganze Zeile geloescht werden koennen, waehrend der Beleg bleibt. Die Zeile existiert nur, wenn ein
// Feld gesetzt ist. Alle Felder nullable: Pflichtangaben haengen von Bestellart und Einstellung ab und
// prueft der Kern. Nie in Ereignissen, Logs, Fehlermeldungen oder URLs.
export const orderCustomerDetails = pgTable(
  'order_customer_details',
  {
    orderId: uuid('order_id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    contactName: text('contact_name'),
    contactPhone: text('contact_phone'),
    note: text('note'),
    // Lieferadresse, gespeichert wie erfasst, nur ohne Rand-Leerraum; gematcht wurde ueber die normalisierte
    // Form. Aendern duerfen sie nur `amendOrder` und der Nachtrag `completeDeliveryAddress` (ADR 0022).
    deliveryStreet: text('delivery_street'),
    deliveryHouseNumber: text('delivery_house_number'),
    deliveryPostalCode: text('delivery_postal_code'),
    deliveryCityDistrict: text('delivery_city_district'),
    deliveryFloor: text('delivery_floor'),
    // Freitext-Grund bei Storno; hier statt im Ereignis, damit er mit der Zeile loeschbar bleibt.
    // Per Laufzeitrolle aenderbar (Migration 0005), wie die Notiz und die Adressspalten (Migration 0006).
    endReasonNote: text('end_reason_note'),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }),
    unique('order_customer_details_tenant_order_uq').on(t.tenantId, t.orderId),
  ],
);
