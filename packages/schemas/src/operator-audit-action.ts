import { z } from 'zod';
import { CustomerAccessEndReasonSchema } from './customer-access.js';
import { OperatorBillingDetailFieldSchema } from './operator-billing-details.js';

// Handlungen im Protokoll des Betreiber-Bereichs (ADR 0071 Punkt 6): eine feste Liste statt eines Namensmusters.
// Dieselbe Liste steht wörtlich als CHECK auf `operator_audit_log.action` (Migration 0075); eine neue Handlung braucht
// deshalb eine neue Migration, und die Datenbank lässt nichts Unbekanntes zu. Weder ein Name noch ein Satz gelangt so
// ins Protokoll.

// Fehlversuche der Anmeldung, je Grund eine Handlung; der Grund steht nur hier, nie in der Antwort an den Browser.
// Eigene Liste, damit Anmeldung und Befehl `status` sie nicht von Hand wiederholen. `key_mismatch` ist ein Fehler der
// Aufstellung (der eingestellte Schlüssel öffnet das Geheimnis des Kontos nicht), kein Fehlversuch der Person; er
// zählt und sperrt nicht, steht aber wie jeder gescheiterte Versuch im Protokoll.
export const OPERATOR_SIGN_IN_FAILURE_ACTIONS = [
  'operator.sign_in_unknown_login',
  'operator.sign_in_wrong_password',
  'operator.sign_in_wrong_code',
  'operator.sign_in_paused',
  'operator.sign_in_locked',
  'operator.sign_in_disabled',
  'operator.sign_in_key_mismatch',
] as const;
export type OperatorSignInFailureAction = (typeof OPERATOR_SIGN_IN_FAILURE_ACTIONS)[number];

// Handlungen, die einen Kunden betreffen (ADR 0069, Nachtrag 2026-12-10): Vertrag und Rechnungsdaten gehören je zu
// einem Restaurant, der Eintrag nennt dessen Kennung. Die Preisliste gilt für alle und nennt keinen. Ebenso Beginn und
// Ende des Zugriffs auf den Betrieb eines Kunden (ADR 0075 Punkt 4, Migration 0065): Konto, Restaurant und Zeit. Dazu
// die Anfrage davor (Migration 0075), damit auch ein angefragter und nie benutzter Zugriff im Protokoll steht.
export const OPERATOR_CUSTOMER_AUDIT_ACTIONS = [
  'operator.contract_versioned',
  'operator.billing_details_changed',
  'operator.customer_access_requested',
  'operator.customer_access_started',
  'operator.customer_access_ended',
] as const;

export const OPERATOR_AUDIT_ACTIONS = [
  // Befehle auf dem Server
  'operator.account_created',
  'operator.password_reset',
  'operator.totp_reset',
  'operator.account_unlocked',
  'operator.account_disabled',
  // Anmeldung
  'operator.signed_in',
  'operator.signed_out',
  'operator.locked',
  ...OPERATOR_SIGN_IN_FAILURE_ACTIONS,
  // Abrechnung (Migration 0060)
  'operator.price_list_versioned',
  ...OPERATOR_CUSTOMER_AUDIT_ACTIONS,
] as const;
export const OperatorAuditActionSchema = z.enum(OPERATOR_AUDIT_ACTIONS);
export type OperatorAuditAction = z.infer<typeof OperatorAuditActionSchema>;

// Über die Oberfläche oder per Befehl auf dem Server.
export const OPERATOR_AUDIT_VIAS = ['web', 'server_command'] as const;
export const OperatorAuditViaSchema = z.enum(OPERATOR_AUDIT_VIAS);
export type OperatorAuditVia = z.infer<typeof OperatorAuditViaSchema>;

// Ein Eintrag nennt das Konto genau dann nicht, wenn der eingetippte Name unbekannt war. Der Name selbst wird nie
// gespeichert, er könnte ein vertipptes Passwort sein. Den Kunden nennt er genau bei den Kunden-Handlungen,
// die Namen der geänderten Felder genau bei den Rechnungsdaten (ADR 0071, Nachtrag 2026-12-16), nie einen Wert, den
// Grund genau beim Ende eines Zugriffs (ADR 0075 Punkt 4, Migration 0072). Fünf Formen statt einer Zusatzprüfung,
// damit schon der Typ die Mischformen ausschließt. Die Datenbank prüft dasselbe mit CHECKs; doppelte Feldnamen weist
// nur dieses Schema ab. Ein Ende ohne Grund lässt die Datenbank zu, weil Zeilen von vor Migration 0072 keinen haben;
// ein neues Ende nennt ihn immer.
const UNKNOWN_LOGIN = 'operator.sign_in_unknown_login';
const BILLING_DETAILS_CHANGED = 'operator.billing_details_changed';
const CUSTOMER_ACCESS_ENDED = 'operator.customer_access_ended';
// Jede Handlung ausser dem unbekannten Namen und denen mit Kunden; sie nennt immer ein Konto und nie einen Kunden.
const OperatorAccountAuditActionSchema = OperatorAuditActionSchema.exclude([
  UNKNOWN_LOGIN,
  ...OPERATOR_CUSTOMER_AUDIT_ACTIONS,
]);
export type OperatorAccountAuditAction = z.infer<typeof OperatorAccountAuditActionSchema>;
// Die Kunden-Handlungen ohne Feldnamen und ohne Grund.
const OperatorCustomerAuditActionSchema = z
  .enum(OPERATOR_CUSTOMER_AUDIT_ACTIONS)
  .exclude([BILLING_DETAILS_CHANGED, CUSTOMER_ACCESS_ENDED]);
export type OperatorCustomerAuditAction = z.infer<typeof OperatorCustomerAuditActionSchema>;

export const OperatorAuditEntrySchema = z.union([
  z
    .object({
      action: z.literal(UNKNOWN_LOGIN),
      accountId: z.null(),
      via: OperatorAuditViaSchema,
    })
    .strict(),
  z
    .object({
      action: OperatorAccountAuditActionSchema,
      accountId: z.uuid(),
      via: OperatorAuditViaSchema,
    })
    .strict(),
  z
    .object({
      action: OperatorCustomerAuditActionSchema,
      accountId: z.uuid(),
      // Kennung des Restaurants, das die Handlung betrifft; nie ein Name.
      customerTenantId: z.uuid(),
      via: OperatorAuditViaSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal(BILLING_DETAILS_CHANGED),
      accountId: z.uuid(),
      customerTenantId: z.uuid(),
      changedFields: z
        .array(OperatorBillingDetailFieldSchema)
        .min(1)
        .refine((fields) => new Set(fields).size === fields.length),
      via: OperatorAuditViaSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal(CUSTOMER_ACCESS_ENDED),
      accountId: z.uuid(),
      customerTenantId: z.uuid(),
      endReason: CustomerAccessEndReasonSchema,
      via: OperatorAuditViaSchema,
    })
    .strict(),
]);
export type OperatorAuditEntry = z.infer<typeof OperatorAuditEntrySchema>;
