import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { BusinessDateSchema } from './business-date.js';

// Tresen-Schicht (ADR 0023). Die Schicht zaehlt zum Geschaeftstag ihres Beginns; `started_at` kommt
// aus der Uhr des Servers, nicht aus der Eingabe. Kein Idempotenz-Schluessel noetig: beginShift
// schreibt kein Ereignis, und eine schon offene Schicht wird einfach zurueckgegeben.

export const ShiftStatusSchema = z.enum(['open', 'closed']);
export type ShiftStatus = z.infer<typeof ShiftStatusSchema>;

export const BeginShiftInputSchema = z
  .object({
    // Geraet optional, z. B. bei einem geteilten Tablet.
    user_id: z.uuid(),
    device_id: z.uuid().nullable().optional(),
    actor: ActorSchema,
  })
  .strict();
export type BeginShiftInput = z.infer<typeof BeginShiftInputSchema>;

// Kein fachlicher Ablehnungsgrund: eine bereits offene Schicht wird zurueckgegeben, nicht abgelehnt.
export const BeginShiftErrorSchema = z.enum(['invalid_input']);
export type BeginShiftError = z.infer<typeof BeginShiftErrorSchema>;

const BeginShiftOkSchema = z
  .object({
    ok: z.literal(true),
    shift_id: z.uuid(),
    business_date: BusinessDateSchema,
    status: ShiftStatusSchema,
    // `changed:false`: die Person hatte schon eine offene Schicht. Ein zweiter Satz wuerde den
    // Tagesabschluss blockieren.
    changed: z.boolean(),
  })
  .strict();
const BeginShiftErrSchema = z
  .object({ ok: z.literal(false), error: BeginShiftErrorSchema })
  .strict();
export const BeginShiftResultSchema = z.union([BeginShiftOkSchema, BeginShiftErrSchema]);
export type BeginShiftResult = z.infer<typeof BeginShiftResultSchema>;
