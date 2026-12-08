import { pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';

// Konto des Betreiber-Bereichs (ADR 0069 A), getrennt von `users`: ein Inhaber-Konto kann nie Betreiber werden. Die
// Tabelle gehoert keinem Restaurant und traegt deshalb keine `tenant_id` — die vom Inhaber zugestimmte Ausnahme von
// Regel 6. Lesen und schreiben darf nur `fluvo_operator`, die Laufzeitrolle hat keinerlei Recht (Migration 0053). Die
// Anmelde-Spalten kommen mit der Anmeldung.
export const operatorAccounts = pgTable('operator_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
