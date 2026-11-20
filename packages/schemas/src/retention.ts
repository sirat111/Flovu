import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { UserRoleSchema } from './user-role.js';

// Loeschfristen je Restaurant (ADR 0066, Entscheidung vom 2026-11-19 und Abschnitt 6): zwei Einstellungen in ganzen Monaten — der
// Kundeneintrag ab letzter Bestellung, die Kundendaten in Bestellungen (Kundendaten und Positionsnotizen) ab
// Bestelldatum. Die Vorgabe von 24 Monaten ist zugleich die Obergrenze: Laut vorlaeufiger Angabe des Anwalts duerfen die
// Daten so lange bleiben, nicht laenger (Q10). Der Inhaber kann die Frist also nur verkuerzen. Was die Frist ausloest,
// ist keine Einstellung des Inhabers, sondern steht im Code der Durchsicht. Die Datenbank prueft denselben Bereich
// (Migration 0049).

export const RETENTION_MONTHS_MIN = 1;
export const RETENTION_MONTHS_MAX = 24;
export const DEFAULT_RETENTION_MONTHS = 24;

export const RetentionMonthsSchema = z
  .number()
  .int()
  .min(RETENTION_MONTHS_MIN)
  .max(RETENTION_MONTHS_MAX);

export const RETENTION_SETTING_FIELDS = [
  'customer_entry_months',
  'order_customer_data_months',
] as const;
export const RetentionSettingFieldSchema = z.enum(RETENTION_SETTING_FIELDS);
export type RetentionSettingField = z.infer<typeof RetentionSettingFieldSchema>;

// Lese-Form (`GET /api/owner/retention`) und Body von `PUT /api/owner/retention`: beide Werte sind Pflicht, damit ein
// Formular nie still einen verliert.
export const RetentionSettingsSchema = z
  .object({
    customer_entry_months: RetentionMonthsSchema,
    order_customer_data_months: RetentionMonthsSchema,
  })
  .strict();
export type RetentionSettings = z.infer<typeof RetentionSettingsSchema>;

export const SetRetentionSettingsBodySchema = RetentionSettingsSchema;
export type SetRetentionSettingsBody = z.infer<typeof SetRetentionSettingsBodySchema>;

// Rolle und Akteur setzt die aufrufende Schicht aus der Sitzung, nie aus dem Body.
export const SetRetentionSettingsInputSchema = RetentionSettingsSchema.extend({
  role: UserRoleSchema,
  actor: ActorSchema,
}).strict();
export type SetRetentionSettingsInput = z.infer<typeof SetRetentionSettingsInputSchema>;

// Antwort von `PUT /api/owner/retention`: ob sich etwas geaendert hat. Abgelehnt antwortet die Route 400
// `invalid_input` (mit Feldpfaden) oder 403.
export const SetRetentionSettingsResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
export type SetRetentionSettingsResponse = z.infer<typeof SetRetentionSettingsResponseSchema>;

// Alte und neue Monatszahl. Der alte Wert wird beim Lesen nicht auf den heutigen Bereich geprueft: Aendert sich die
// Obergrenze spaeter, bleiben alte Ereignisse lesbar.
export const RetentionMonthsChangeSchema = z
  .object({ from: z.number().int().positive(), to: z.number().int().positive() })
  .strict();

// Payload von `tenant.retention_changed`: je geaenderter Einstellung alte und neue Monate, sonst nichts — keine
// Personendaten, kein Name.
export const TenantRetentionChangedPayloadSchema = z
  .object({
    customer_entry_months: RetentionMonthsChangeSchema.optional(),
    order_customer_data_months: RetentionMonthsChangeSchema.optional(),
  })
  .strict()
  .refine(
    (payload) =>
      payload.customer_entry_months !== undefined ||
      payload.order_customer_data_months !== undefined,
    { message: 'no setting changed' },
  );
export type RetentionMonthsChange = z.infer<typeof RetentionMonthsChangeSchema>;
export type TenantRetentionChangedPayload = z.infer<typeof TenantRetentionChangedPayloadSchema>;
