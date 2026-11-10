import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

// Gemeinsame Strassenliste aus OpenStreetMap (ADR 0029) — die zweite dokumentierte Ausnahme von
// Regel 6 nach `tenants`: KEINE `tenant_id`, weil die Zeilen oeffentliche Daten ohne Personenbezug
// und fuer alle Tenants identisch sind. Die Trennung entsteht beim Lesen: die Suche laeuft in
// `withTenant` und joint gegen die PLZ der `delivery_zones` des Tenants (RLS dort, ADR 0053). `fluvo_app` darf nur
// lesen; geschrieben wird nur ueber den Import als Migrator. RLS, Policies und Grants in Migration 0011.
//
// Die `*_norm`-Spalten fuellt der Import mit den Normalisierungen aus `@fluvo/schemas`, weil SQL NFC
// und die deutsche Kleinschreibung nicht identisch zur Suche abbilden kann. Ort/Ortsteil sind dort
// leere Strings statt NULL, damit der Unique-Index ohne NULL-Sonderfall als Dubletten-Anker greift;
// die Rohspalten behalten NULL fuer „unbekannt".
export const streets = pgTable(
  'streets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    street: text('street').notNull(),
    city: text('city'),
    district: text('district'),
    postalCode: text('postal_code').notNull(),
    streetNorm: text('street_norm').notNull(),
    cityNorm: text('city_norm').notNull(),
    districtNorm: text('district_norm').notNull(),
    postalCodeNorm: text('postal_code_norm').notNull(),
    // Herkunft und Stand je Zeile (ODbL-Nachweis). Die Quelle ist heute nur OSM; eine andere Quelle
    // liefert dasselbe CSV-Format und setzt hier ihren Namen.
    source: text('source').notNull().default('openstreetmap'),
    importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('streets_dedupe_uq').on(t.postalCodeNorm, t.streetNorm, t.cityNorm, t.districtNorm),
    // Praefixsuche je PLZ: `text_pattern_ops`, damit `like 'abc%'` den Index auch bei einer
    // Nicht-C-Kollation nutzen kann.
    index('streets_postal_prefix_idx').on(t.postalCodeNorm, t.streetNorm.op('text_pattern_ops')),
  ],
);
