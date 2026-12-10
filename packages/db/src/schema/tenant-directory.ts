import { sql } from 'drizzle-orm';
import { check, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Verzeichnis der Restaurants im Betreiber-Teil (ADR 0069, Nachtrag 2026-12-10): Der Betreiber-Bereich kennt seine
// Kunden von hier, nie aus `tenants`. Je Restaurant eine Zeile mit Kennung, Anzeigename und Anlagedatum, mehr nicht.
//
// Sie entsteht in `createTenant` in derselben Transaktion wie das Restaurant, geschrieben von der Wartungsrolle unter
// dem Kontext des neuen Restaurants; `fluvo_operator` liest über alle Restaurants, `fluvo_app` hat keinerlei Recht.
// Niemand löscht sie, und der Name wird bei einer Umbenennung nicht nachgezogen. Die einzige Änderung: Die Wartungsrolle
// leert den Namen (NULL) für das Restaurant ihres Kontexts, denn nach dem Löschen eines Restaurants braucht die
// Abrechnung ihn nicht mehr und er gilt vorsichtshalber als Personendatum; Kennung und Anlagedatum bleiben. Leer ist
// nur NULL, nie ein leerer Text. Bewusst ohne Fremdschlüssel auf `tenants`: Die Zeile bleibt als Abrechnungsunterlage,
// wenn das Restaurant gelöscht wird (Frist: Q112). Rechte und Policies stehen von Hand in Migration 0058, dort auch,
// warum der CHECK Bestandszeilen nicht prüft.
export const tenantDirectory = pgTable(
  'tenant_directory',
  {
    tenantId: uuid('tenant_id').primaryKey(),
    name: text('name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  () => [check('tenant_directory_name_ck', sql`name is null or name <> ''`)],
);
