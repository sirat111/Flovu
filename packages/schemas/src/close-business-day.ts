import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { BusinessDateSchema } from './business-date.js';
import { UserRoleSchema } from './user-role.js';

// Eingabe/Ergebnis des Kern-Befehls `closeBusinessDay` (AP-024, Plan B5; FA-16 Schritt b, K3-T23/T24,
// ADR 0023 Punkt 5/6). Nur der Inhaber schliesst den Geschaeftstag — moeglich NUR, wenn keine an
// diesem `business_date` faellige Bestellung mehr in einem offenen Zustand (`OPEN_STATES`) steht UND alle Mitarbeiter-Abschluesse
// des Tages bestaetigt sind; sonst `day_not_closable` mit den drei offenen Listen (nie stumm). Schreibt
// `business_day_closings` (unique je (tenant, business_date)) + Ereignis `business_day.closed`
// (`order_id = null`, Payload `{ business_date, closing_id }`). Wiederholung → `changed:false`.

export const CloseBusinessDayInputSchema = z
  .object({
    business_date: BusinessDateSchema,
    // Nur der Inhaber schliesst den Tag (prueft der Kern → `forbidden` bei `annahme`).
    role: UserRoleSchema,
    actor: ActorSchema,
    closed_by: z.uuid(),
  })
  .strict();
export type CloseBusinessDayInput = z.infer<typeof CloseBusinessDayInputSchema>;

// Erwartbare Fehler: nicht der Inhaber → `forbidden`; Tag noch nicht schliessbar → `day_not_closable`
// (traegt WAS offen ist); schemawidrig → `invalid_input`.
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
// `day_not_closable` traegt die offenen Posten (reine IDs, personenfrei) — damit das System benennt,
// was noch fehlt (FA-16 8a). Eigenes striktes Glied, damit die Listen NUR hier vorkommen. Der `.refine`
// erzwingt MINDESTENS einen Blocker: ein `day_not_closable` mit drei leeren Listen waere sinnlos (dann
// waere der Tag ja schliessbar) — so kann der Kern diesen Fehler nicht leer melden.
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
