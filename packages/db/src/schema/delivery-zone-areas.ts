import { sql } from 'drizzle-orm';
import { foreignKey, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { deliveryZones } from './delivery-zones.js';
import { tenants } from './tenants.js';

// PLZ-/Ortsteil-Saetze einer Lieferzone (AP-020, K5, Klasse c; Runde 60). `district` nullable = Satz
// gilt fuer die ganze PLZ. Eindeutigkeit NULL-sicher ueber `coalesce(district, '')` und NORMALISIERT
// (Pruefrunde 1 AP-020): PLZ ohne Leerzeichen, Ortsteil trim + Kleinschreibung — dieselbe PLZ/
// Ortsteil-Kombination gehoert je Tenant hoechstens EINER Zone, auch wenn sie „Mitte" und „mitte "
// geschrieben wird. Die JS-Normalisierung in `resolveDeliveryZone` (`normalize('NFC')`, Leerraum
// entfernen, trim, `toLocaleLowerCase('de-DE')`) und dieser SQL-Ausdruck sollen DIESELBE Invariante
// tragen; SQL kann NFC nicht ausdruecken (ebenso wenig die Case-Sonderfaelle ß/ẞ und İ von `lower()` vs.
// `toLocaleLowerCase`), deshalb bleibt der Kern die letzte Instanz (ein echter Mehrfachtreffer dort →
// „mehrdeutig", nie geraten). Zusammengesetzter FK `(tenant_id, zone_id)`.
// Nur SELECT fuer `fluvo_app`; RLS/Grants setzt Migration 0003 von Hand.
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
    // Dient zugleich als tenant-fuehrender Index fuer die Zuordnung nach PLZ.
    uniqueIndex('delivery_zone_areas_tenant_postal_district_uq').on(
      t.tenantId,
      sql`replace(${t.postalCode}, ' ', '')`,
      sql`lower(trim(coalesce(${t.district}, '')))`,
    ),
  ],
);
