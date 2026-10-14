import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { BusinessDateSchema } from './business-date.js';
import { UserRoleSchema } from './user-role.js';

// Tagesabschluss (ADR 0023): nur moeglich, wenn keine faellige Bestellung mehr offen ist und alle
// Mitarbeiter-Abschluesse des Tages bestaetigt sind. Wiederholung → `changed:false`.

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
// Traegt die offenen Posten als IDs, damit das System benennt, was noch fehlt (FA-16). Der `.refine`
// erzwingt mindestens einen Blocker: mit drei leeren Listen waere der Tag ja schliessbar.
const CloseBusinessDayNotClosableSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('day_not_closable'),
    open_due_orders: z.array(z.uuid()),
    unsettled_shifts: z.array(z.uuid()),
    unconfirmed_settlements: z.array(z.uuid()),
  })
  .strict()
  .refine(
    (r) =>
      r.open_due_orders.length + r.unsettled_shifts.length + r.unconfirmed_settlements.length > 0,
    { message: 'day_not_closable must carry at least one blocker' },
  );
const CloseBusinessDayErrSchema = z.discriminatedUnion('error', [
  CloseBusinessDayNotClosableSchema,
  z.object({ ok: z.literal(false), error: z.literal('forbidden') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('invalid_input') }).strict(),
]);
export const CloseBusinessDayResultSchema = z.union([
  CloseBusinessDayOkSchema,
  CloseBusinessDayErrSchema,
]);
export type CloseBusinessDayResult = z.infer<typeof CloseBusinessDayResultSchema>;
