import { sql } from 'drizzle-orm';
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Zuordnung eines Rechnernamens zum Auftritt eines Restaurants (ADR 0078 Punkt 2). Der Name ist ueber alle Restaurants
// eindeutig, weil die Website das Restaurant erst ueber ihn ableitet (Lookup-Modus der Policy, Migration 0077).
//
// Die Form des Namens steht zweimal: hier als CHECK und als `SiteHostSchema` in `@fluvo/schemas`. Beide aendern sich
// nur zusammen. Die Pruefung ist in einfache Bedingungen ohne verschachtelte Wiederholung geteilt.
export const siteHosts = pgTable(
  'site_hosts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    host: text('host').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('site_hosts_tenant_id_id_uq').on(t.tenantId, t.id),
    // Bewusst ohne tenant_id (tenant-agnostischer Lookup).
    unique('site_hosts_host_uq').on(t.host),
    // Hoechstens 253 Zeichen, nur Kleinbuchstaben, Ziffern, Punkt und Bindestrich.
    check('site_hosts_host_length_ck', sql`char_length(host) between 1 and 253`),
    check('site_hosts_host_chars_ck', sql`host ~ '^[a-z0-9.-]+$'`),
    // Mindestens zwei Namensteile, keiner leer und keiner laenger als 63 Zeichen. Der Punkt steht als `[.]`, damit
    // kein Rueckstrich durch Template und SQL-Text muss.
    check(
      'site_hosts_host_labels_ck',
      sql`host ~ '[.]' and host !~ '^[.]|[.][.]|[.]$' and host !~ '[^.]{64}'`,
    ),
    // Kein Bindestrich am Rand eines Namensteils.
    check('site_hosts_host_hyphen_ck', sql`host !~ '^-|[.]-|-[.]|-$'`),
    // Der letzte Namensteil besteht nicht nur aus Ziffern: keine IPv4-Adresse.
    check('site_hosts_host_last_label_ck', sql`host !~ '[.][0-9]+$'`),
  ],
);
