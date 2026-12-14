import { foreignKey, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Stand des Abgleichs der Anrufe mit der Anrufliste des Anbieters, eine Zeile je Restaurant: bis wann die Liste geprueft
// ist und wann der naechste Abgleich faellig ist. Keine Rufnummer, kein Transkript, keine Anruf-ID. Den Rundblick des
// Takts ueber alle Restaurants regelt die Migration 0062.
export const voiceCallAudits = pgTable(
  'voice_call_audits',
  {
    tenantId: uuid('tenant_id').primaryKey(),
    // Beginn des letzten geprueften Zeitraums; leer, solange noch kein Abgleich gelang.
    checkedUntil: timestamp('checked_until', { withTimezone: true }),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    // Seit wann der Abgleich laeuft: Ausgangspunkt fuer Rueckstand und Luecke, solange noch nichts geprueft ist.
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] })],
);
