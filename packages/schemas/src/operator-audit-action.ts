import { z } from 'zod';

// Name einer Handlung im Protokoll des Betreiber-Bereichs (ADR 0069 A): ein fester technischer Name wie
// `account.created`, nie Freitext. Das Muster laesst keine Leerzeichen, kein `@`, keine Grossbuchstaben und keine
// Umlaute zu, damit weder Saetze noch Namen oder E-Mail-Adressen ins Protokoll gelangen; die Laenge begrenzt es.
// Dasselbe Muster steht woertlich als CHECK auf `operator_audit_log.action` (Migration 0053), deshalb nur Zeichen,
// die JavaScript und PostgreSQL gleich lesen. Welche Namen es gibt, legt der Betreiber-Code fest, der sie schreibt.
export const OPERATOR_AUDIT_ACTION_PATTERN = /^[a-z][a-z0-9._]{0,63}$/;

export const OperatorAuditActionSchema = z
  .string()
  .regex(OPERATOR_AUDIT_ACTION_PATTERN)
  .brand<'OperatorAuditAction'>();
export type OperatorAuditAction = z.infer<typeof OperatorAuditActionSchema>;
