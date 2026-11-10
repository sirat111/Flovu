import { sql } from 'drizzle-orm';
import { foreignKey, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { deliveryZones } from './delivery-zones.js';
import { tenants } from './tenants.js';

// Stillgelegt seit Migration 0028 (ADR 0053): Eine Zone traegt ihre PLZ selbst; `fluvo_app` hat auf diese Tabelle
// kein Recht mehr, kein Leseweg nutzt sie. Die Zeilen bleiben als Beleg, bis eine eigene Migration die Tabelle
// loescht. Die Beschreibung unten gilt fuer den frueheren Stand.
//
// PLZ-/Ortsteil-Saetze einer Lieferzone; `district` null = ganze PLZ. Die Eindeutigkeit ist
// normalisiert, damit „Mitte" und „mitte " nicht in zwei Zonen landen. SQL kann NFC und manche
// Case-Sonderfaelle nicht wie `resolveDeliveryZone` abbilden; deshalb bleibt der Kern die letzte
// Instanz (Mehrfachtreffer → „mehrdeutig", nie geraten). RLS und Grants in Migration 0003.
//
// Entfernen heisst archivieren (`archived_at`, Migration 0024): fluvo_app loescht keine Zeile eines Tenants. Jeder
// Leseweg filtert `archived_at is null`; die Eindeutigkeit gilt nur fuer nicht archivierte Orte, damit ein
// entfernter Ort wieder angelegt werden kann, auch in einer anderen Zone.
export const deliveryZoneAreas = pgTable(
  'delivery_zone_areas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    zoneId: uuid('zone_id').notNull(),
    postalCode: text('postal_code').notNull(),
    district: text('district'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.zoneId],
      foreignColumns: [deliveryZones.tenantId, deliveryZones.id],
    }),
    // Zugleich der Index fuer die Zuordnung nach PLZ.
    uniqueIndex('delivery_zone_areas_tenant_postal_district_uq')
      .on(
        t.tenantId,
        sql`replace(${t.postalCode}, ' ', '')`,
        sql`lower(trim(coalesce(${t.district}, '')))`,
      )
      .where(sql`${t.archivedAt} is null`),
  ],
);
