import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { UserRoleSchema } from './user-role.js';

// Grossbestellung am Telefon je Restaurant (FA-01 9b): Bestellt ein Gast mehr als `threshold_items` Artikel, legt die KI
// die Bestellung nicht selbst an, sondern uebergibt an einen Menschen. Eine Vorbestellung nimmt sie trotzdem an, wenn
// bis zur Wunschzeit mindestens `lead_hours` Stunden bleiben. Nur der Inhaber aendert die Werte. Die Datenbank prueft
// dieselben Bereiche (Migration 0078).

export const DEFAULT_LARGE_ORDER_THRESHOLD_ITEMS = 30;
export const DEFAULT_LARGE_ORDER_LEAD_HOURS = 24;
// Nur gegen Tippfehler.
export const MAX_LARGE_ORDER_THRESHOLD_ITEMS = 200;
// Eine Woche: Weiter im Voraus nimmt die KI am Telefon keine Vorbestellung an.
export const MAX_LARGE_ORDER_LEAD_HOURS = 7 * 24;

export const LARGE_ORDER_SETTING_FIELDS = ['threshold_items', 'lead_hours'] as const;

// Lese-Form (`GET /api/owner/large-order`) und Body von `PUT /api/owner/large-order`: beide Werte sind Pflicht, damit
// ein Formular nie still einen verliert.
export const LargeOrderSettingsSchema = z
  .object({
    threshold_items: z.number().int().min(1).max(MAX_LARGE_ORDER_THRESHOLD_ITEMS),
    lead_hours: z.number().int().min(1).max(MAX_LARGE_ORDER_LEAD_HOURS),
  })
  .strict();
export type LargeOrderSettings = z.infer<typeof LargeOrderSettingsSchema>;

// Rolle und Akteur setzt die aufrufende Schicht aus der Sitzung, nie aus dem Body.
export const SetLargeOrderSettingsInputSchema = LargeOrderSettingsSchema.extend({
  role: UserRoleSchema,
  actor: ActorSchema,
}).strict();
export type SetLargeOrderSettingsInput = z.infer<typeof SetLargeOrderSettingsInputSchema>;

// Antwort von `PUT /api/owner/large-order`: ob sich etwas geaendert hat. Abgelehnt antwortet die Route 400
// `invalid_input` (mit Feldpfaden) oder 403.
export const SetLargeOrderSettingsResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();

// Alter und neuer Wert, beim Lesen nicht auf den heutigen Bereich geprueft: Aendert er sich, bleiben alte Ereignisse
// lesbar.
const ValueChangeSchema = z
  .object({ from: z.number().int().positive(), to: z.number().int().positive() })
  .strict();

// Payload von `tenant.large_order_changed`: je geaendertem Wert alt und neu, sonst nichts.
export const TenantLargeOrderChangedPayloadSchema = z
  .object({
    threshold_items: ValueChangeSchema.optional(),
    lead_hours: ValueChangeSchema.optional(),
  })
  .strict()
  .refine((payload) => payload.threshold_items !== undefined || payload.lead_hours !== undefined, {
    message: 'no setting changed',
  });
export type TenantLargeOrderChangedPayload = z.infer<typeof TenantLargeOrderChangedPayloadSchema>;
