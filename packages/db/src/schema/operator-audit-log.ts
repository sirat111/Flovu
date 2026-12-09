import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { operatorAccounts } from './operator-accounts.js';

// Protokoll des Betreiber-Bereichs (ADR 0069 A): je Handlung ein Eintrag, nur anfuegen — `fluvo_operator` darf lesen und
// einfuegen, nie aendern oder loeschen (Migration 0055). Ohne `tenant_id` wie die Betreiber-Konten (Ausnahme von
// Regel 6), ohne Personendaten: keine Quell-Adresse, kein eingetippter Name, keine Sitzungs-ID (Regel 8).
//
// Mit der Anmeldung (ADR 0070 Punkt 6, Migration 0056): `action` aus der festen Liste `OPERATOR_AUDIT_ACTIONS` in
// `@fluvo/schemas` (dass der CHECK genau diese Liste nennt, belegt packages/db/test/operator-sign-in-columns.db.test.ts),
// `account_id` das handelnde oder betroffene Konto, leer genau bei einem unbekannten Namen, `via` Oberflaeche oder
// Befehl auf dem Server.
//
// Eintraege nur ueber `appendOperatorAudit` (`@fluvo/db/operator`), nicht ueber `insert(operatorAuditLog)`: Der
// Query-Builder schreibt jede Spalte in die Zielliste (`default` fuer die nicht gesetzten) und braucht dafuer
// INSERT auf allen; vergeben ist es nur auf `action`, `account_id` und `via` (42501).
export const operatorAuditLog = pgTable(
  'operator_audit_log',
  {
    seq: bigint('seq', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    action: text('action').notNull(),
    accountId: uuid('account_id').references(() => operatorAccounts.id),
    via: text('via').notNull(),
  },
  (t) => [
    // Fuer den Befehl `status`: Zeilen eines Kontos je Handlung, neueste zuerst (Migration 0056).
    index('operator_audit_log_account_action_seq_idx').on(t.accountId, t.action, t.seq),
    check(
      'operator_audit_log_action_ck',
      sql`action in ('operator.account_created', 'operator.password_reset', 'operator.totp_reset', 'operator.account_unlocked', 'operator.account_disabled', 'operator.signed_in', 'operator.signed_out', 'operator.locked', 'operator.sign_in_unknown_login', 'operator.sign_in_wrong_password', 'operator.sign_in_wrong_code', 'operator.sign_in_paused', 'operator.sign_in_locked', 'operator.sign_in_disabled', 'operator.sign_in_key_mismatch')`,
    ),
    check(
      'operator_audit_log_account_ck',
      sql`(action = 'operator.sign_in_unknown_login') = (account_id is null)`,
    ),
    check('operator_audit_log_via_ck', sql`via in ('web', 'server_command')`),
  ],
);
