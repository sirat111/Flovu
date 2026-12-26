import { sql } from 'drizzle-orm';
import { bigint, check, date, integer, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';

// Preisliste des Betreiber-Bereichs (ADR 0069): je Zeile eine ganze Fassung mit „gültig ab“. Sie gehört keinem
// Restaurant und trägt deshalb keine `tenant_id` (Ausnahme von Regel 6). `fluvo_operator` darf lesen und anfügen, nie
// ändern oder löschen; die Laufzeitrolle hat keinerlei Recht (Migration 0066). Auch der Eigentümerin fehlt das Recht zum
// Ändern und Löschen (Migration 0076); deshalb darf keine Tabelle hierher verweisen.
//
// Je Modul eine Pflichtspalte statt einer zweiten Tabelle: So kann keine Fassung ein Modul auslassen. Die Module sind
// `PRICE_LIST_MODULES` in `@fluvo/schemas`, die Grenzen stehen dort als `PRICE_LIST_MAX_CENTS` und
// `PRICE_LIST_MAX_COMMISSION_BP`. Alle Beträge sind netto, in ganzen Cent.
//
// Zu einem Stichtag gilt das größte `valid_from` bis zu diesem Tag, bei gleichem Datum die höchste `seq`. `created_at`
// taugt dafür nicht: Zwei Fassungen können denselben Zeitpunkt tragen. Ohne Index, weil die Tabelle winzig bleibt.
//
// Angefügt wird nur über `appendPriceListVersion` (`@fluvo/db/operator`), zusammen mit dem Protokolleintrag.
export const operatorPriceListVersions = pgTable(
  'operator_price_list_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    seq: bigint('seq', { mode: 'number' })
      .notNull()
      .generatedAlwaysAsIdentity()
      .unique('operator_price_list_versions_seq_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    // Hundertstel Prozent: 123 heißt 1,23 %.
    commissionRateBp: integer('commission_rate_bp').notNull(),
    setupFeeCents: integer('setup_fee_cents').notNull(),
    basePriceCents: integer('base_price_cents').notNull(),
    kitchenPriceCents: integer('kitchen_price_cents').notNull(),
    kitchenStationPriceCents: integer('kitchen_station_price_cents').notNull(),
    driverPriceCents: integer('driver_price_cents').notNull(),
    websitePriceCents: integer('website_price_cents').notNull(),
    phoneAiPriceCents: integer('phone_ai_price_cents').notNull(),
    whatsappPriceCents: integer('whatsapp_price_cents').notNull(),
  },
  () => [
    // Genau die Tage, die sich als YYYY-MM-DD lesen lassen: Eine Zeile mit einem anderen machte die Liste dauerhaft
    // unlesbar, denn gelöscht wird nie. Kein Vergleich mit dem heutigen Tag; den prüft der Server mit seiner Uhr.
    check(
      'operator_price_list_versions_valid_from_ck',
      sql`valid_from between '0001-01-01' and '9999-12-31'`,
    ),
    check(
      'operator_price_list_versions_commission_rate_ck',
      sql`commission_rate_bp between 0 and 10000`,
    ),
    check(
      'operator_price_list_versions_cents_ck',
      sql`setup_fee_cents between 0 and 10000000 and base_price_cents between 0 and 10000000 and kitchen_price_cents between 0 and 10000000 and kitchen_station_price_cents between 0 and 10000000 and driver_price_cents between 0 and 10000000 and website_price_cents between 0 and 10000000 and phone_ai_price_cents between 0 and 10000000 and whatsapp_price_cents between 0 and 10000000`,
    ),
  ],
);
