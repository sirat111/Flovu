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
    // AP-020 — strukturierte, EINGEFRORENE Lieferadresse (Klasse a, FA-01 Runde 51). Nullable: Pflicht
    // je `order_type` prueft der Kern (bei `delivery` Strasse/Hausnummer/PLZ); Ortsteil und Etage
    // sind freiwillig. Gespeichert wie erfasst; gematcht wurde ueber die normalisierte Form.
    deliveryStreet: text('delivery_street'),
    deliveryHouseNumber: text('delivery_house_number'),
    deliveryPostalCode: text('delivery_postal_code'),
    deliveryCityDistrict: text('delivery_city_district'),
    deliveryFloor: text('delivery_floor'),
    // AP-022 — eigener Grund-Freitext bei Storno/ended_unpaid Kategorie `sonstiges` (Klasse a, ≤ 200,
    // Kern-Validierung). GETRENNT vom Ereignis gespeichert, NIE in Logs/Events. Als EINZIGE Spalte
    // dieser Tabelle per Laufzeitrolle UPDATE-bar (spaltenbeschraenktes GRANT, Migration 0005);
    // die uebrigen Klasse-a-Felder bleiben unveraenderlich (Loeschung als ganze Zeile, Betreiber-Pfad).
    endReasonNote: text('end_reason_note'),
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
