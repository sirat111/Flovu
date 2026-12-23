import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenantDirectory } from './tenant-directory.js';

// Vertrag je Kunde im Betreiber-Teil (ADR 0069, Nachtrag 2026-12-22): je Zeile eine ganze Fassung mit „gültig ab“ und
// Status, nur angefügt, nie geändert oder gelöscht. `fluvo_operator` liest alle Zeilen und fügt nur für den Kunden an,
// den die Transaktion in `app.operator_customer_id` nennt; `fluvo_app` hat kein Recht, die Wartungsrolle schreibt nie.
// Der Verweis geht auf das Verzeichnis statt auf `tenants`: Die Fassungen bleiben, wenn das Restaurant gelöscht wird.
//
// Je Modul eine Preisspalte; leer heißt nicht gebucht, 0 gebucht und kostenlos. Die Werte sind aus der Preisliste
// kopiert, nie nachgeschlagen. Grenzen und Regeln wie `ContractTermsSchema` in `@fluvo/schemas`. Alle Beträge netto in
// ganzen Cent. Zu einem Stichtag gilt das größte `valid_from` bis zu diesem Tag, bei gleichem Datum die höchste
// `version_no`. Rechte und Policies stehen von Hand in der Migration.

const MAX_CENTS = 10_000_000;
const cents = (column: string) => `${column} between 0 and ${MAX_CENTS}`;
const PRICE_COLUMNS = [
  'setup_fee_cents',
  'base_price_cents',
  'kitchen_price_cents',
  'kitchen_station_price_cents',
  'driver_price_cents',
  'website_price_cents',
  'phone_ai_price_cents',
  'whatsapp_price_cents',
];

export const operatorContractVersions = pgTable(
  'operator_contract_versions',
  {
    tenantId: uuid('tenant_id').notNull(),
    versionNo: integer('version_no').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    status: text('status').notNull(),
    // Hundertstel Prozent: 123 heißt 1,23 %. Ein Satz für beide KI-Kanäle.
    commissionRateBp: integer('commission_rate_bp').notNull(),
    setupFeeCents: integer('setup_fee_cents').notNull(),
    minimumCents: integer('minimum_cents'),
    basePriceCents: integer('base_price_cents').notNull(),
    kitchenPriceCents: integer('kitchen_price_cents'),
    // Preis je weiterer Küchenstation, zusammen mit ihrer Anzahl.
    kitchenStationPriceCents: integer('kitchen_station_price_cents'),
    kitchenStationCount: integer('kitchen_station_count'),
    driverPriceCents: integer('driver_price_cents'),
    websitePriceCents: integer('website_price_cents'),
    phoneAiPriceCents: integer('phone_ai_price_cents'),
    whatsappPriceCents: integer('whatsapp_price_cents'),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.versionNo] }),
    // Mit eigenem Namen: Der erzeugte wäre länger als die 63 Zeichen, die PostgreSQL zulässt.
    foreignKey({
      name: 'operator_contract_versions_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenantDirectory.tenantId],
    }),
    check('operator_contract_versions_version_no_ck', sql`version_no >= 1`),
    // Gegen Tippfehler: Eine Fassung lässt sich nie löschen. Die Vergangenheit ist erlaubt.
    check(
      'operator_contract_versions_valid_from_ck',
      sql`valid_from between '2020-01-01' and '2099-12-31'`,
    ),
    check(
      'operator_contract_versions_status_ck',
      sql`status in ('setup', 'active', 'paused', 'cancelled')`,
    ),
    check(
      'operator_contract_versions_commission_rate_ck',
      sql`commission_rate_bp between 0 and 10000`,
    ),
    // Feste Spaltennamen aus dieser Datei, keine Eingabe. Eine leere Spalte ergibt NULL und gilt als erfüllt.
    check('operator_contract_versions_cents_ck', sql.raw(PRICE_COLUMNS.map(cents).join(' and '))),
    check('operator_contract_versions_minimum_ck', sql`minimum_cents between 1 and 10000000`),
    check(
      'operator_contract_versions_kitchen_station_count_ck',
      sql`kitchen_station_count between 1 and 99`,
    ),
    check(
      'operator_contract_versions_kitchen_station_pair_ck',
      sql`(kitchen_station_price_cents is null) = (kitchen_station_count is null)`,
    ),
    check(
      'operator_contract_versions_kitchen_station_needs_kitchen_ck',
      sql`kitchen_station_price_cents is null or kitchen_price_cents is not null`,
    ),
    check(
      'operator_contract_versions_minimum_needs_ai_ck',
      sql`minimum_cents is null or phone_ai_price_cents is not null or whatsapp_price_cents is not null`,
    ),
  ],
);
