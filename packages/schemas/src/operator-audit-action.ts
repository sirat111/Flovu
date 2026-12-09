import { z } from 'zod';

// Handlungen im Protokoll des Betreiber-Bereichs (ADR 0070 Punkt 6): eine feste Liste statt eines Namensmusters.
// Dieselbe Liste steht wörtlich als CHECK auf `operator_audit_log.action` (Migration 0056); eine neue Handlung braucht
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
] as const;
export const OperatorAuditActionSchema = z.enum(OPERATOR_AUDIT_ACTIONS);
export type OperatorAuditAction = z.infer<typeof OperatorAuditActionSchema>;

// Über die Oberfläche oder per Befehl auf dem Server.
export const OPERATOR_AUDIT_VIAS = ['web', 'server_command'] as const;
export const OperatorAuditViaSchema = z.enum(OPERATOR_AUDIT_VIAS);
export type OperatorAuditVia = z.infer<typeof OperatorAuditViaSchema>;

// Ein Eintrag nennt das Konto genau dann nicht, wenn der eingetippte Name unbekannt war. Der Name selbst wird nie
// gespeichert, er könnte ein vertipptes Passwort sein. Zwei Formen statt einer Zusatzprüfung, damit schon der Typ
// die beiden Mischformen ausschließt. Die Datenbank prüft dasselbe mit einem CHECK.
const UNKNOWN_LOGIN = 'operator.sign_in_unknown_login';
// Jede Handlung ausser dem unbekannten Namen; sie nennt immer ein Konto.
const OperatorAccountAuditActionSchema = OperatorAuditActionSchema.exclude([UNKNOWN_LOGIN]);
export type OperatorAccountAuditAction = z.infer<typeof OperatorAccountAuditActionSchema>;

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
]);
export type OperatorAuditEntry = z.infer<typeof OperatorAuditEntrySchema>;
