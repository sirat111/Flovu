import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Lieferzone = benannter Ortsteil mit genau einer PLZ (ADR 0053), nie ueber Geometrie. Mehrere Zonen duerfen
// dieselbe PLZ haben, der Name unterscheidet sie. Die Werte sind nullable: fehlt Gebuehr oder Mindestbestellwert,
// lehnt der Kern typisiert ab statt zu raten. RLS und Grants in Migration 0003; Pflege-Grants in Migration 0024 und
// 0028. Die fruehere Ortsliste `delivery_zone_areas` ist seit Migration 0028 stillgelegt.
export const deliveryZones = pgTable(
  'delivery_zones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    name: text('name').notNull(),
    // `null` = Altbestand ohne eindeutige PLZ (Migration 0028): Pflege-Hinweis, die Zone wird nicht angeboten.
    postalCode: text('postal_code'),
    deliveryTimeMinutes: integer('delivery_time_minutes'),
    deliveryFeeCents: integer('delivery_fee_cents'),
    // Bezogen auf den Warenwert ohne Gebuehr.
    minOrderCents: integer('min_order_cents'),
    // Entfernen heisst archivieren: Bestellungen verweisen per FK auf die Zone und behalten sie. Die Orte einer
    // archivierten Zone archiviert der Kern mit, damit sie frei werden und keine Adresse mehr dorthin faellt.
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('delivery_zones_tenant_id_id_uq').on(t.tenantId, t.id),
    // Die Annahme waehlt die Zone beim Namen: im Restaurant eindeutig, nur unter den nicht archivierten. Zweites
    // Netz hinter der Pruefung im Kern, die zusaetzlich NFC und deutsche Kleinschreibung vergleicht.
    uniqueIndex('delivery_zones_tenant_name_uq')
      .on(t.tenantId, sql`lower(trim(${t.name}))`)
      .where(sql`${t.archivedAt} is null`),
    // NULL besteht den CHECK.
    check('delivery_zones_delivery_time_minutes_ck', sql`delivery_time_minutes >= 0`),
    check('delivery_zones_delivery_fee_cents_ck', sql`delivery_fee_cents >= 0`),
    check('delivery_zones_min_order_cents_ck', sql`min_order_cents >= 0`),
    // Wie das Schema der Zone (ADR 0053): mindestens ein Zeichen, das kein Leerraum ist — auch kein geschuetztes oder
    // typografisches Leerzeichen, die `\s` in PostgreSQL nicht erfasst —, hoechstens 20 Zeichen.
    check(
      'delivery_zones_postal_code_ck',
      sql`postal_code is null or (postal_code ~ '[^\\s\\u00a0\\u1680\\u2000-\\u200b\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]' and length(postal_code) <= 20)`,
    ),
  ],
);
