import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { BusinessDateSchema } from './business-date.js';

// Tresen-Schicht und Eingabe/Ergebnis des Kern-Befehls `beginShift` (AP-024, Plan B1; FA-19, K5
// `staff_shifts`, ADR 0023 Punkt 9/10). Minimal, OHNE PIN/Geraete-Bindung (die bleiben Q11/FA-20):
// eine Person (ID) eroeffnet am (optionalen) Geraet eine offene Schicht; die Schicht zaehlt zum
// Geschaeftstag ihres Beginns (`business_date` aus `started_at` + `business_day_cutoff`, Punkt 9).
// `started_at` kommt aus der hereingereichten Uhr, nicht aus der Eingabe. `.strict()`; Akteur
// serverseitig (Muster create-order.ts/advance-order.ts). Kein Idempotenz-Schluessel: beginShift
// schreibt kein Ereignis und hat keine Doppelausfuehrungs-Zusammenfuehrung (nichts auf Vorrat).

export const ShiftStatusSchema = z.enum(['open', 'closed']);
export type ShiftStatus = z.infer<typeof ShiftStatusSchema>;

export const BeginShiftInputSchema = z
  .object({
    // Person (reine ID; kein PIN/Name in dieser Scheibe). Geraet optional (geteiltes Tablet, Q11).
    user_id: z.uuid(),
    device_id: z.uuid().nullable().optional(),
    actor: ActorSchema,
  })
  .strict();
export type BeginShiftInput = z.infer<typeof BeginShiftInputSchema>;

// Erwartbare Fehler: schemawidrige Eingabe → `invalid_input` (wie bei createOrder). Die Scheibe kennt
// vorerst keinen weiteren fachlichen Ablehnungsgrund (eine Person darf mehrere Schichten eroeffnen —
// die liegengebliebene Schicht beendet FA-16/FA-19 getrennt).
export const BeginShiftErrorSchema = z.enum(['invalid_input']);
export type BeginShiftError = z.infer<typeof BeginShiftErrorSchema>;

const BeginShiftOkSchema = z
  .object({
    ok: z.literal(true),
    shift_id: z.uuid(),
    business_date: BusinessDateSchema,
    status: ShiftStatusSchema,
    // Dedup (ADR 0023 Punkt 10 / Review 5): ein zweiter beginShift fuer dieselbe Person mit offener
    // Schicht gibt die bestehende Schicht mit `changed:false` zurueck (kein zweiter Satz, der den
    // Tagesabschluss blockiert). Erste Eroeffnung → `changed:true`.
    changed: z.boolean(),
  })
  .strict();
const BeginShiftErrSchema = z
  .object({ ok: z.literal(false), error: BeginShiftErrorSchema })
  .strict();
export const BeginShiftResultSchema = z.union([BeginShiftOkSchema, BeginShiftErrSchema]);
export type BeginShiftResult = z.infer<typeof BeginShiftResultSchema>;
