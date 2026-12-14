import { sql } from '@fluvo/db';

// Was die Frist eines Kundeneintrags ausloest (ADR 0066 Abschnitte 1 und 6): keine Einstellung des Inhabers, sondern
// diese Konstante. Heute die letzte Bestellung (Entscheidung vom 2026-11-19, vorlaeufig bis zur Antwort des Anwalts,
// Q10). `last_order_at` frischt nur eine Bestellung mit „Adresse merken? = Ja" auf; die Frist laeuft also ab der letzten
// Bestellung mit Einwilligung. Fehlt der Zeitpunkt, zaehlt die Anlage: der frueheste Zeitpunkt, die Frist wird also nie
// laenger. Durchsicht und Loeschweg lesen den Ausloeser hier, damit beide dieselbe Frist meinen.
export type CustomerEntryRetentionTrigger = 'last_order_at' | 'created_at' | 'last_taken_over_at';
export const CUSTOMER_ENTRY_RETENTION_TRIGGER: CustomerEntryRetentionTrigger = 'last_order_at';

// Frist eines Rueckruf-Zettels (ADR 0074 B1), vorlaeufig bis zur Antwort des Anwalts (Q10) und fuer jedes Restaurant
// gleich: So bleibt ein Fehltipp auf „erledigt" noch klaerbar, und ein vergessener Zettel bleibt nicht ewig.
export const CALLBACK_TICKET_DAYS_AFTER_RESOLVED = 7;
export const CALLBACK_TICKET_DAYS_AFTER_OPENED = 30;

// Ein SQL-Baustein; `drizzle-orm` importiert der Kern nicht direkt (ADR 0020).
type SqlFragment = ReturnType<typeof sql>;

const TRIGGER_AT: Readonly<Record<CustomerEntryRetentionTrigger, SqlFragment>> = {
  last_order_at: sql`coalesce(customers.last_order_at, customers.created_at)`,
  created_at: sql`customers.created_at`,
  last_taken_over_at: sql`coalesce(customers.last_taken_over_at, customers.last_order_at, customers.created_at)`,
};

// Der Zeitpunkt, ab dem die Frist eines Kundeneintrags laeuft, als Ausdruck ueber `customers`.
export const CUSTOMER_ENTRY_TRIGGER_AT: SqlFragment = TRIGGER_AT[CUSTOMER_ENTRY_RETENTION_TRIGGER];
