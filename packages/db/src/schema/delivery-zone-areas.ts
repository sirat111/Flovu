import { sql } from 'drizzle-orm';
import { foreignKey, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { deliveryZones } from './delivery-zones.js';
import { tenants } from './tenants.js';

// PLZ-/Ortsteil-Saetze einer Lieferzone; `district` null = ganze PLZ. Die Eindeutigkeit ist
// normalisiert, damit „Mitte" und „mitte " nicht in zwei Zonen landen. SQL kann NFC und manche
// Case-Sonderfaelle nicht wie `resolveDeliveryZone` abbilden; deshalb bleibt der Kern die letzte
// Instanz (Mehrfachtreffer → „mehrdeutig", nie geraten). RLS und Grants in Migration 0003.
export const deliveryZoneAreas = pgTable(
  'delivery_zone_areas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    zoneId: uuid('zone_id').notNull(),
    postalCode: text('postal_code').notNull(),
    district: text('district'),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.zoneId],
      foreignColumns: [deliveryZones.tenantId, deliveryZones.id],
    }),
    // Zugleich der Index fuer die Zuordnung nach PLZ.
    uniqueIndex('delivery_zone_areas_tenant_postal_district_uq').on(
      t.tenantId,
      sql`replace(${t.postalCode}, ' ', '')`,
      sql`lower(trim(coalesce(${t.district}, '')))`,
    ),
  ],
);
