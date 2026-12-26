import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { operatorAccounts } from './operator-accounts.js';

// Protokoll des Betreiber-Bereichs (ADR 0069 A): je Handlung ein Eintrag, nur anfuegen — `fluvo_operator` darf lesen und
// einfuegen, nie aendern oder loeschen (Migration 0055). Auch der Eigentuemerin fehlt dieses Recht (Migration 0076);
// deshalb darf keine Tabelle hierher verweisen. Ohne `tenant_id` wie die Betreiber-Konten (Ausnahme von Regel 6), ohne
// Personendaten: keine Quell-Adresse, kein eingetippter Name, keine Sitzungs-ID (Regel 8).
//
// Mit der Anmeldung (ADR 0071 Punkt 6, Migration 0057): `action` aus der festen Liste `OPERATOR_AUDIT_ACTIONS` in
// `@fluvo/schemas` (dass der CHECK genau diese Liste nennt, belegt packages/db/test/operator-sign-in-columns.db.test.ts),
// `account_id` das handelnde oder betroffene Konto, leer genau bei einem unbekannten Namen, `via` Oberflaeche oder
// Befehl auf dem Server.
//
// Mit der Abrechnung (ADR 0069, Nachtrag 2026-12-10, Migration 0060): `customer_tenant_id` nennt das Restaurant, dem
// Vertrag oder Rechnungsdaten gehoeren, genau bei diesen Handlungen. Ohne Fremdschluessel: Das Protokoll bleibt, auch
// wenn das Restaurant verschwindet.
//
// Mit dem Zugriff auf den Betrieb eines Kunden (ADR 0075 Punkt 4, Migration 0065): Beginn und Ende nennen ebenfalls
// das Restaurant, ebenso die Anfrage davor (Migration 0075). Die Liste der Handlungen und die der Kunden-Handlungen
// nennen nun die CHECKs aus Migration 0075.
//
// Mit den Rechnungsdaten (ADR 0071, Nachtrag 2026-12-16, Migration 0067): `changed_fields` nennt die Namen der geaenderten
// Felder, genau bei dieser Handlung, nie einen Wert. Der zweite CHECK weist auch die leere Liste, NULL als Eintrag, eine
// verschachtelte Liste, eine, die nicht bei 1 beginnt, und mehr Eintraege als Felder ab; doppelte Namen nur das Schema.
// `array_ndims` steht vorn: Bei einer leeren Liste ist nur `array_lower` NULL, der Ausdruck bleibt dadurch `false`.
//
// Mit dem Grund des Endes eines Zugriffs (ADR 0075 Punkt 4, Migration 0072): `end_reason` nur beim Ende, aus der festen
// Liste `CUSTOMER_ACCESS_END_REASONS` in `@fluvo/schemas` (dass der CHECK genau diese Liste nennt, belegt
// packages/db/test/operator-audit-end-reason.db.test.ts). Leer erlaubt, auch beim Ende: Zeilen von vorher haben keinen
// Grund, und nachtragen geht nicht. Ein neues Ende nennt ihn immer; das verlangt das Schema.
//
// Eintraege nur ueber `appendOperatorAudit` (`@fluvo/db/operator`), nicht ueber `insert(operatorAuditLog)`: Der
// Query-Builder schreibt jede Spalte in die Zielliste (`default` fuer die nicht gesetzten) und braucht dafuer
// INSERT auf allen; vergeben ist es nur auf `action`, `account_id`, `via`, `customer_tenant_id`, `changed_fields` und
// `end_reason` (42501).
export const operatorAuditLog = pgTable(
  'operator_audit_log',
  {
    seq: bigint('seq', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    action: text('action').notNull(),
    accountId: uuid('account_id').references(() => operatorAccounts.id),
    via: text('via').notNull(),
    customerTenantId: uuid('customer_tenant_id'),
    changedFields: text('changed_fields').array(),
    endReason: text('end_reason'),
  },
  (t) => [
    // Fuer den Befehl `status`: Zeilen eines Kontos je Handlung, neueste zuerst (Migration 0057).
    index('operator_audit_log_account_action_seq_idx').on(t.accountId, t.action, t.seq),
    check(
      'operator_audit_log_action_ck',
      sql`action in ('operator.account_created', 'operator.password_reset', 'operator.totp_reset', 'operator.account_unlocked', 'operator.account_disabled', 'operator.signed_in', 'operator.signed_out', 'operator.locked', 'operator.sign_in_unknown_login', 'operator.sign_in_wrong_password', 'operator.sign_in_wrong_code', 'operator.sign_in_paused', 'operator.sign_in_locked', 'operator.sign_in_disabled', 'operator.sign_in_key_mismatch', 'operator.price_list_versioned', 'operator.contract_versioned', 'operator.billing_details_changed', 'operator.customer_access_requested', 'operator.customer_access_started', 'operator.customer_access_ended')`,
    ),
    check(
      'operator_audit_log_customer_ck',
      sql`(action in ('operator.contract_versioned', 'operator.billing_details_changed', 'operator.customer_access_requested', 'operator.customer_access_started', 'operator.customer_access_ended')) = (customer_tenant_id is not null)`,
    ),
    check(
      'operator_audit_log_changed_fields_ck',
      sql`(action = 'operator.billing_details_changed') = (changed_fields is not null)`,
    ),
    check(
      'operator_audit_log_changed_fields_names_ck',
      sql`changed_fields is null or (array_ndims(changed_fields) is not distinct from 1 and array_lower(changed_fields, 1) = 1 and cardinality(changed_fields) <= 10 and changed_fields <@ array['company_name', 'street', 'postal_code', 'city', 'country', 'tax_number', 'vat_id', 'contact_name', 'contact_email', 'contact_phone'])`,
    ),
    check(
      'operator_audit_log_end_reason_ck',
      sql`end_reason is null or action = 'operator.customer_access_ended'`,
    ),
    check(
      'operator_audit_log_end_reason_values_ck',
      sql`end_reason is null or end_reason in ('left', 'displaced', 'expired', 'operator_session_ended', 'account_invalid', 'shutdown', 'start_not_recorded')`,
    ),
    check(
      'operator_audit_log_account_ck',
      sql`(action = 'operator.sign_in_unknown_login') = (account_id is null)`,
    ),
    check('operator_audit_log_via_ck', sql`via in ('web', 'server_command')`),
  ],
);
