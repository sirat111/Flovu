import { z } from 'zod';

// Gründe, aus denen ein Zugriff auf den Betrieb eines Restaurants endet (ADR 0075 Punkt 2 und 4). Der Grund steht in der
// Logzeile des Endes und dauerhaft im Betreiber-Protokoll; dieselbe Liste nennt der CHECK auf
// `operator_audit_log.end_reason` (Migration 0072), ein neuer Grund braucht deshalb eine neue Migration.

// Gründe, aus denen eine laufende Zugriffs-Sitzung endet; jede Stelle, die eine aus dem Speicher nimmt, nennt einen.
export const CUSTOMER_ACCESS_SESSION_END_REASONS = [
  'left',
  'displaced',
  'expired',
  'operator_session_ended',
  'account_invalid',
  'shutdown',
] as const;
export type CustomerAccessSessionEndReason = (typeof CUSTOMER_ACCESS_SESSION_END_REASONS)[number];

// Dazu das ausgleichende Ende eines Beginns, den das Protokoll des Restaurants nicht annahm: Das Betreiber-Protokoll ist
// unveränderlich, der Beginn steht dort schon, eine Sitzung gab es nie.
export const CUSTOMER_ACCESS_END_REASONS = [
  ...CUSTOMER_ACCESS_SESSION_END_REASONS,
  'start_not_recorded',
] as const;
export const CustomerAccessEndReasonSchema = z.enum(CUSTOMER_ACCESS_END_REASONS);
export type CustomerAccessEndReason = z.infer<typeof CustomerAccessEndReasonSchema>;
