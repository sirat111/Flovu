import { sql } from 'drizzle-orm';
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Kundeneintrag je Restaurant (Klasse a, ADR 0016 und 0066): entsteht nur, wenn der Kunde bei einer Lieferung
// „Adresse merken?" mit Ja beantwortet hat, und wird bei der naechsten Bestellung mit Ja aufgefrischt. Eine Adresse je
// Eintrag, als Spalten wie in `order_customer_details`. Der Nachweis der Einwilligung steht personenfrei im Ereignis
// `consent.recorded`; hier nur der Zeitpunkt. Die drei Zeitpunkte am Ende halten offen, was die Loeschfrist ausloest
// (ADR 0066 Abschnitt 6). Nie in Ereignissen, Logs, Fehlermeldungen oder URLs. RLS und Rechte in Migration 0047.
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    // Rufnummer wie zuletzt erfasst, nur ohne Rand-Leerraum (Anzeige).
    phoneDisplay: text('phone_display').notNull(),
    // Suchschluessel nach `phoneKeyOf` (ADR 0066 Abschnitt 2): ein Eintrag je Rufnummer und Restaurant.
    phoneKey: text('phone_key').notNull(),
    name: text('name'),
    street: text('street'),
    houseNumber: text('house_number'),
    postalCode: text('postal_code'),
    cityDistrict: text('city_district'),
    floor: text('floor'),
    consentLoggedAt: timestamp('consent_logged_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastOrderAt: timestamp('last_order_at', { withTimezone: true }),
    lastTakenOverAt: timestamp('last_taken_over_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('customers_tenant_phone_key_uq').on(t.tenantId, t.phoneKey),
    // Ziel des zusammengesetzten Verweises aus `order_customer_details`: kein Verweis ueber Restaurantgrenzen.
    unique('customers_tenant_id_uq').on(t.tenantId, t.id),
    // Zweites Netz hinter `phoneKeyOf`: nur Ziffern, nie leer, hoechstens `MAX_PHONE_KEY_DIGITS`.
    check('customers_phone_key_ck', sql`phone_key ~ '^[0-9]{1,20}$'`),
  ],
);
