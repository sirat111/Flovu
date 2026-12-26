import { sql } from 'drizzle-orm';
import { check, foreignKey, index, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { customers } from './customers.js';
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
    // Suchschluessel der Rufnummer nach `phoneKeyOf` (ADR 0066 Abschnitt 2), damit Auskunft und Loeschung auch ohne
    // Kundeneintrag greifen. Leer, wenn die Rufnummer fehlt oder keine Ziffer hat.
    contactPhoneKey: text('contact_phone_key'),
    // Kundeneintrag, wenn der Kunde bei dieser Bestellung „Adresse merken?" mit Ja beantwortet hat (ADR 0066).
    customerId: uuid('customer_id'),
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
    // Ueber `tenant_id` zugleich die Mandanten-Wand: nie ein Kundeneintrag eines anderen Restaurants. Wird nur der
    // Kundeneintrag geloescht, verliert die Bestellung den Verweis und behaelt ihre Daten bis zur Frist (ADR 0066); die
    // Migration 0048 leert dabei nur `customer_id` (`ON DELETE SET NULL (customer_id)`), nie `tenant_id`.
    // Drizzle kennt die Spaltenliste nicht: Erzeugt `drizzle-kit generate` fuer diesen Schluessel ein schlichtes
    // `SET NULL`, wuerde es auch `tenant_id` leeren — von Hand nachziehen. Den Katalog prueft
    // order-customer-details-customer-fk.db.test.ts.
    foreignKey({
      name: 'order_customer_details_tenant_customer_fk',
      columns: [t.tenantId, t.customerId],
      foreignColumns: [customers.tenantId, customers.id],
    }).onDelete('set null'),
    // Die Bestellungen eines Gastes ueber seinen Kundeneintrag und ueber den Rufnummern-Schluessel (ADR 0066, Nachtrag
    // 2026-12-26). Den ersten braucht auch PostgreSQL selbst: Loescht jemand einen Kundeneintrag, sucht es hier jede
    // Bestellung mit Verweis darauf.
    index('order_customer_details_tenant_customer_idx').on(t.tenantId, t.customerId),
    index('order_customer_details_tenant_phone_key_idx').on(t.tenantId, t.contactPhoneKey),
    check(
      'order_customer_details_contact_phone_key_ck',
      sql`contact_phone_key is null or contact_phone_key ~ '^[0-9]{1,20}$'`,
    ),
  ],
);
