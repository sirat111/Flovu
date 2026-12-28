import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { BusinessDateSchema } from './business-date.js';
import { UserRoleSchema } from './user-role.js';

// Einen versehentlichen Tagesabschluss wieder oeffnen (ADR 0082): ein eigener Fakt neben dem Abschluss, nie eine
// Aenderung an ihm. Geoeffnet wird ein bestimmter Abschluss, nicht „der Tag": So trifft eine verspaetete Wiederholung
// nie einen inzwischen neu gemachten. Wiederholung → `changed:false`.

// Feste Liste, kein Freitext: Er koennte Personendaten tragen, und das Protokoll laesst sich nicht bereinigen.
export const ReopenReasonSchema = z.enum([
  'closed_by_mistake',
  // Es kommen noch Bestellungen.
  'more_orders',
  // An einer Bestellung des Tages stimmt noch etwas nicht.
  'correction',
  'other',
]);
export type ReopenReason = z.infer<typeof ReopenReasonSchema>;

export const ReopenBusinessDayInputSchema = z
  .object({
    closing_id: z.uuid(),
    reason: ReopenReasonSchema,
    // Nur der Inhaber oeffnet den Tag; das prueft der Kern, nicht das Schema.
    role: UserRoleSchema,
    actor: ActorSchema,
    reopened_by: z.uuid(),
  })
  .strict();
export type ReopenBusinessDayInput = z.infer<typeof ReopenBusinessDayInputSchema>;

export const ReopenBusinessDayErrorSchema = z.enum([
  'forbidden',
  'invalid_input',
  // Auch der Abschluss eines anderen Restaurants: fremd ist wie unbekannt.
  'not_found',
  // Oeffnen laesst sich nur der laufende Geschaeftstag.
  'not_current_day',
]);
export type ReopenBusinessDayError = z.infer<typeof ReopenBusinessDayErrorSchema>;

export const ReopenBusinessDayResultSchema = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      business_date: BusinessDateSchema,
      closing_id: z.uuid(),
      reopening_id: z.uuid(),
      changed: z.boolean(),
      // Ob der Tag jetzt offen ist. Bei `changed:false` kann er inzwischen wieder abgeschlossen sein.
      day_open: z.boolean(),
    })
    .strict(),
  z.object({ ok: z.literal(false), error: ReopenBusinessDayErrorSchema }).strict(),
]);
export type ReopenBusinessDayResult = z.infer<typeof ReopenBusinessDayResultSchema>;

// Lese-Formen fuer das Inhaber-Protokoll: nur, was eine Zeile zeigt. Die Kennungen im Ereignis bleiben dort.
export const BusinessDayClosedLogPayloadSchema = z.object({ business_date: BusinessDateSchema });
export const BusinessDayReopenedLogPayloadSchema = z.object({
  business_date: BusinessDateSchema,
  reason_code: ReopenReasonSchema,
});
