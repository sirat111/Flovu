import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { BusinessDateSchema } from './business-date.js';
import { UserRoleSchema } from './user-role.js';

// Tagesabschluss (ADR 0023, seit ADR 0033 ohne Geld): nur moeglich, wenn keine faellige Bestellung
// mehr offen ist. Schichten und Mitarbeiter-Abschluesse ruhen und blockieren nicht mehr.
// Wiederholung → `changed:false`.

export const CloseBusinessDayInputSchema = z
  .object({
    business_date: BusinessDateSchema,
    // Nur der Inhaber schliesst den Tag; das prueft der Kern, nicht das Schema.
    role: UserRoleSchema,
    actor: ActorSchema,
    closed_by: z.uuid(),
  })
  .strict();
export type CloseBusinessDayInput = z.infer<typeof CloseBusinessDayInputSchema>;

export const CloseBusinessDayErrorSchema = z.enum([
  'forbidden',
  'day_not_closable',
  'invalid_input',
  // Der Tag hat noch nicht begonnen: abschliessen laesst sich nur der laufende oder ein vergangener Tag.
  'future_day',
]);
export type CloseBusinessDayError = z.infer<typeof CloseBusinessDayErrorSchema>;

const CloseBusinessDayOkSchema = z
  .object({
    ok: z.literal(true),
    business_date: BusinessDateSchema,
    closing_id: z.uuid(),
    changed: z.boolean(),
  })
  .strict();
// Traegt die offenen Bestellungen als IDs, damit das System benennt, was noch fehlt (FA-16). Mindestens
// eine: mit leerer Liste waere der Tag ja schliessbar.
const CloseBusinessDayNotClosableSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('day_not_closable'),
    open_due_orders: z.array(z.uuid()).min(1),
  })
  .strict();
const CloseBusinessDayErrSchema = z.discriminatedUnion('error', [
  CloseBusinessDayNotClosableSchema,
  z.object({ ok: z.literal(false), error: z.literal('forbidden') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('invalid_input') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('future_day') }).strict(),
]);
export const CloseBusinessDayResultSchema = z.union([
  CloseBusinessDayOkSchema,
  CloseBusinessDayErrSchema,
]);
export type CloseBusinessDayResult = z.infer<typeof CloseBusinessDayResultSchema>;
