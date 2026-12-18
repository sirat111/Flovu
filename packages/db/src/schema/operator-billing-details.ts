import { sql } from 'drizzle-orm';
import { check, foreignKey, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenantDirectory } from './tenant-directory.js';

// Wie in tenants.ts: mindestens ein Zeichen, das kein Leerraum ist, auch kein geschütztes oder typografisches.
const NOT_BLANK = '[^\\s\\u00a0\\u1680\\u2000-\\u200b\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]';
const CONTROL = '[\\u0001-\\u001f\\u007f-\\u009f]';

// Nicht leer, ohne Steuerzeichen, höchstens `max` Zeichen; dieselben Längen wie `OPERATOR_BILLING_DETAIL_MAX_LENGTHS` in
// `@fluvo/schemas`. Bei einem freiwilligen Feld ist NULL erlaubt (der CHECK ergibt dann NULL und gilt als erfüllt), beim
// Firmennamen verhindert es NOT NULL. Feste Spaltennamen aus dieser Datei, keine Eingabe.
function textCheck(column: string, max: number) {
  return check(
    `operator_billing_details_${column}_ck`,
    sql.raw(
      `${column} ~ '${NOT_BLANK}' and ${column} !~ '${CONTROL}' and length(${column}) <= ${max}`,
    ),
  );
}

// Rechnungsdaten je Kunde im Betreiber-Teil (ADR 0069, Nachtrag 2026-12-16): höchstens eine Zeile, überschrieben statt
// in Fassungen. `fluvo_operator` liest alle Zeilen, legt an und ändert nur für den Kunden, den die Transaktion in
// `app.operator_customer_id` nennt; die Wartungsrolle schreibt hier nie, `fluvo_app` hat kein Recht. Der Verweis geht auf
// das Verzeichnis statt auf `tenants`: Die Zeile bleibt, wenn das Restaurant gelöscht wird. `version` zählt jede Änderung
// und schützt vor dem Überschreiben einer fremden. Rechte und Policies stehen von Hand in Migration 0067.
export const operatorBillingDetails = pgTable(
  'operator_billing_details',
  {
    tenantId: uuid('tenant_id').primaryKey(),
    companyName: text('company_name').notNull(),
    street: text('street'),
    postalCode: text('postal_code'),
    city: text('city'),
    country: text('country'),
    taxNumber: text('tax_number'),
    vatId: text('vat_id'),
    contactName: text('contact_name'),
    contactEmail: text('contact_email'),
    contactPhone: text('contact_phone'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Mit eigenem Namen: Der erzeugte wäre länger als die 63 Zeichen, die PostgreSQL zulässt.
    foreignKey({
      name: 'operator_billing_details_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenantDirectory.tenantId],
    }),
    textCheck('company_name', 200),
    textCheck('street', 200),
    textCheck('postal_code', 20),
    textCheck('city', 100),
    check('operator_billing_details_country_ck', sql`country ~ '^[A-Z]{2}$'`),
    textCheck('tax_number', 50),
    textCheck('vat_id', 50),
    textCheck('contact_name', 100),
    textCheck('contact_email', 254),
    textCheck('contact_phone', 50),
    // Der Betreiber darf die Spalte ändern; das Schema liest nur Stände ab 1.
    check('operator_billing_details_version_ck', sql`version >= 1`),
  ],
);
