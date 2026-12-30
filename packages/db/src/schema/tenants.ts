import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, text, time, timestamp, uuid } from 'drizzle-orm/pg-core';

// Mindestens ein Zeichen, das kein Leerraum ist — auch kein geschuetztes oder typografisches Leerzeichen, die `\s` in
// PostgreSQL nicht erfasst (wie delivery_zones_postal_code_ck).
const NOT_BLANK = '[^\\s\\u00a0\\u1680\\u2000-\\u200b\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]';

// Adresse und Telefon des Restaurants: NULL heisst nicht gesetzt, nie ein leerer Text, dieselben Hoechstlaengen wie das
// Schema. Zweites Netz hinter der Pruefung im Kern, aber nur fuer Leere und Laenge: Zeichenregel und
// Telefonformat prueft allein der Kern. Feste Spaltennamen aus dieser Datei, keine Eingabe.
function contactCheck(
  column: 'street_line' | 'postal_code' | 'city' | 'phone' | 'transfer_phone',
  max: number,
) {
  return check(
    `tenants_${column}_ck`,
    sql.raw(`${column} is null or (${column} ~ '${NOT_BLANK}' and length(${column}) <= ${max})`),
  );
}

// Restaurant (Mandant). `business_day_cutoff` ist die Tagesgrenze in `timezone`: alles davor zaehlt
// zum Vortag. Zeitraster und Hervorhebung sind Einstellungen je Restaurant, die nur der Inhaber umstellt
// (ADR 0019); die Laufzeitrolle liest sie nur. Adresse und Telefon (Bon-Fuss) und die Loeschfristen pflegt ebenfalls nur
// der Inhaber.
export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    timezone: text('timezone').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    requireNameTakeaway: boolean('require_name_takeaway').notNull().default(false),
    businessDayCutoff: time('business_day_cutoff').notNull().default('04:00'),
    deliveryTimeStepMinutes: integer('delivery_time_step_minutes').notNull().default(15),
    deliveryTimeMaxMinutes: integer('delivery_time_max_minutes').notNull().default(120),
    pickupTimeStepMinutes: integer('pickup_time_step_minutes').notNull().default(10),
    pickupTimeMaxMinutes: integer('pickup_time_max_minutes').notNull().default(60),
    // Abhol-Zeitwert: bei Abholung und Mitnehmen vorausgewählt, wie der Wert der Zone bei einer Lieferung.
    pickupTimeMinutes: integer('pickup_time_minutes').notNull().default(20),
    preorderHighlightMinutes: integer('preorder_highlight_minutes').notNull().default(30),
    streetLine: text('street_line'),
    postalCode: text('postal_code'),
    city: text('city'),
    phone: text('phone'),
    // Ortsvorwahl ohne fuehrende Null (E16, ADR 0066 Nachtrag 2026-12-11): ergaenzt im Suchschluessel jede Rufnummer
    // ohne 0 und ohne +. NULL heisst: keine Vorwahl, Ortsnummern bleiben ihre Ziffern. Gesetzt nur ueber
    // `setTenantAreaCode`, das den Bestand in derselben Transaktion nachzieht.
    areaCode: text('area_code'),
    // Zweite Nummer zum Durchstellen (Nachtrag ADR 0013), E.164: an sie stellt die KI durch, wenn das Annahme-Geraet
    // nicht erreichbar ist. Pflicht beim Einrichten; NULL nur bei Restaurants aus der Zeit davor. Kann ein privates
    // Handy sein. Aendert nur der Inhaber ueber `setTenantTransferPhone`.
    transferPhone: text('transfer_phone'),
    // Loeschfristen in Monaten (ADR 0066 Abschnitt 6): Kundeneintrag ab letzter Bestellung, Kundendaten in Bestellungen
    // ab Bestelldatum. Nur der Inhaber aendert sie; die Durchsicht liest sie.
    customerEntryRetentionMonths: integer('customer_entry_retention_months').notNull().default(24),
    orderCustomerDataRetentionMonths: integer('order_customer_data_retention_months')
      .notNull()
      .default(24),
    // Grossbestellung am Telefon (FA-01 9b): Ueber so vielen Artikeln uebergibt die KI an einen Menschen, ausser bis zur
    // Wunschzeit bleiben mindestens so viele Stunden. Nur der Inhaber aendert sie.
    largeOrderThresholdItems: integer('large_order_threshold_items').notNull().default(30),
    largeOrderLeadHours: integer('large_order_lead_hours').notNull().default(24),
    // Grenzen fuer unbezahlte Website-Bestellungen (ADR 0081 Punkt 6): hoechster Betrag je Bestellung, offene je
    // Rufnummer, wartende je Restaurant. Nur der Inhaber aendert sie.
    websiteMaxTotalCents: integer('website_max_total_cents').notNull().default(10_000),
    websiteMaxOpenPerGuest: integer('website_max_open_per_guest').notNull().default(3),
    websiteMaxWaiting: integer('website_max_waiting').notNull().default(10),
    // Testmarke (ADR 0069, ADR 0070 Punkt 6): Bestellungen und Anrufe eines Test-Restaurants zaehlen nicht fuer
    // Provision und Kennzahlen. Gesetzt nur ausserhalb der Laufzeit; die Laufzeitrolle liest sie nur, sonst naehme sich
    // ein Restaurant selbst aus der Abrechnung.
    isTest: boolean('is_test').notNull().default(false),
  },
  () => [
    check(
      'tenants_delivery_time_raster_ck',
      sql`delivery_time_step_minutes > 0 and delivery_time_max_minutes >= delivery_time_step_minutes`,
    ),
    check(
      'tenants_pickup_time_raster_ck',
      sql`pickup_time_step_minutes > 0 and pickup_time_max_minutes >= pickup_time_step_minutes`,
    ),
    check('tenants_pickup_time_minutes_ck', sql`pickup_time_minutes > 0`),
    check('tenants_preorder_highlight_ck', sql`preorder_highlight_minutes >= 0`),
    contactCheck('street_line', 200),
    contactCheck('postal_code', 20),
    contactCheck('city', 100),
    contactCheck('phone', 50),
    contactCheck('transfer_phone', 50),
    // Zweites Netz hinter `TransferPhoneSchema`: nur deutsches E.164; die erlaubten Bloecke prueft allein der Kern.
    check(
      'tenants_transfer_phone_e164_ck',
      sql`transfer_phone is null or transfer_phone ~ '^\\+49[1-9][0-9]{4,13}$'`,
    ),
    // Zweites Netz hinter `AreaCodeSchema`.
    check('tenants_area_code_ck', sql`area_code is null or area_code ~ '^[2-9][0-9]{1,4}$'`),
    // Zweites Netz hinter `RetentionMonthsSchema`: 1 bis 24 Monate.
    check(
      'tenants_customer_entry_retention_ck',
      sql`customer_entry_retention_months between 1 and 24`,
    ),
    check(
      'tenants_order_customer_data_retention_ck',
      sql`order_customer_data_retention_months between 1 and 24`,
    ),
    // Zweites Netz hinter `LargeOrderSettingsSchema`.
    check('tenants_large_order_threshold_ck', sql`large_order_threshold_items between 1 and 200`),
    check('tenants_large_order_lead_ck', sql`large_order_lead_hours between 1 and 168`),
    // Zweites Netz hinter `WebsiteOrderLimitsSchema`.
    check('tenants_website_max_total_ck', sql`website_max_total_cents between 1 and 1000000`),
    check('tenants_website_open_per_guest_ck', sql`website_max_open_per_guest between 1 and 100`),
    check('tenants_website_max_waiting_ck', sql`website_max_waiting between 1 and 100`),
  ],
);
