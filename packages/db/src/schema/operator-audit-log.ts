import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// Protokoll des Betreiber-Bereichs (ADR 0069 A): je Handlung ein Eintrag, nur anfuegen — `fluvo_operator` darf lesen und
// einfuegen, nie aendern oder loeschen (Migration 0053). Ohne `tenant_id` wie die Betreiber-Konten (Ausnahme von
// Regel 6), ohne Personendaten: `action` ist ein fester Name der Handlung, kein Freitext. Der CHECK traegt dasselbe
// Muster wie `OPERATOR_AUDIT_ACTION_PATTERN` in `@fluvo/schemas`; dass beide gleich sind, belegt
// packages/db/test/operator-audit.db.test.ts.
//
// Eintraege nur ueber `appendOperatorAudit` (`@fluvo/db/operator`), nicht ueber `insert(operatorAuditLog)`: Der
// Query-Builder schreibt jede Spalte in die Zielliste (`default` fuer die nicht gesetzten) und braucht dafuer
// INSERT auf allen; vergeben ist es nur auf `action` (42501).
export const operatorAuditLog = pgTable(
  'operator_audit_log',
  {
    seq: bigint('seq', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    action: text('action').notNull(),
  },
  () => [check('operator_audit_log_action_ck', sql`action ~ '^[a-z][a-z0-9._]{0,63}$'`)],
);
