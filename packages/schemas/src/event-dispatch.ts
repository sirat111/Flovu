import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { OrderEventTypeSchema } from './order-event.js';

// Outbox-/Verteil-Zustand je Ereignis. Getrennt von order_events, weil hier ein UPDATE erlaubt ist und
// dort verboten. `failed` ist fuer den Verteiler Endzustand: Der Takt holt die Zeile nie von selbst
// zurueck; einziger Rueckweg nach `pending` ist das Wiederanstossen je Bestellung (ADR 0056 Nachtrag
// 2026-11-13).
export const EventDispatchStatusSchema = z.enum(['pending', 'dispatched', 'failed']);
export type EventDispatchStatus = z.infer<typeof EventDispatchStatusSchema>;

// Diskriminierte Union ueber `status` schliesst den unmoeglichen Zustand aus:
//  - `pending`: noch nicht verteilt → KEIN dispatched_at (und, dank .strict, auch nicht erlaubt).
//  - `dispatched`: verteilt → dispatched_at ist Pflicht.
//  - `failed`: nie verteilt → KEIN dispatched_at.
export const EventDispatchSchema = z.discriminatedUnion('status', [
  z
    .object({
      tenant_id: z.uuid(),
      event_id: z.uuid(),
      status: z.literal('pending'),
    })
    .strict(),
  z
    .object({
      tenant_id: z.uuid(),
      event_id: z.uuid(),
      status: z.literal('dispatched'),
      dispatched_at: z.iso.datetime(),
    })
    .strict(),
  z
    .object({
      tenant_id: z.uuid(),
      event_id: z.uuid(),
      status: z.literal('failed'),
    })
    .strict(),
]);

export type EventDispatch = z.infer<typeof EventDispatchSchema>;

// Fehlercode einer gescheiterten Zustellung: nur ein kurzer Code, nie eine Meldung (Regel 8). Dasselbe
// Muster wie der CHECK `event_dispatch_last_error_code_ck` (Migration 0035).
export const DispatchErrorCodeSchema = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/);
export type DispatchErrorCode = z.infer<typeof DispatchErrorCodeSchema>;

// Schluessel, unter dem ein Modul beim Verteiler angemeldet ist (zugleich sein Entitlement-Schluessel).
// Er steht im Fehlercode `<schluessel>:handler_failed`; das Muster haelt diesen Code immer innerhalb
// von `DispatchErrorCodeSchema`.
export const ModuleKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
export type ModuleKey = z.infer<typeof ModuleKeySchema>;

// Ein Ereignis, wie der Verteiler es den Modul-Handlern uebergibt: die Zeile aus dem Log, gelesen und an
// der Grenze geprueft. `order_id` und `seq` sind bei Ereignissen ohne Bestellbezug null.
export const DispatchedEventSchema = z
  .object({
    id: z.uuid(),
    tenant_id: z.uuid(),
    type: OrderEventTypeSchema,
    order_id: z.uuid().nullable(),
    seq: z.number().int().positive().nullable(),
    payload: z.record(z.string(), z.unknown()).nullable(),
    actor: ActorSchema,
    occurred_at: z.iso.datetime(),
  })
  .strict();
export type DispatchedEvent = z.infer<typeof DispatchedEventSchema>;

// SQLSTATE, wie Postgres ihn schreibt: zwei Zeichen Klasse, drei Zeichen Unterklasse. Die Klasse beginnt
// mit einer Ziffer 0 bis 5 (auch mit Buchstaben an zweiter Stelle, etwa 0A, 2B, 3D) oder ist eine der
// Klassen 72, HV, XX und die Klassen aus F oder P mit 0. Ein Node-Fehlercode oder ein anderes Wort aus
// fuenf Grossbuchstaben passt nicht, weil es mit einem Buchstaben ausserhalb dieser Klassen beginnt;
// beliebiger `code` kann Text tragen und bleibt so aus Bericht und Log (Regel 8).
export const SqlStateSchema = z.string().regex(/^(?:[0-5][0-9A-Z]|72|[FP]0|HV|XX)[0-9A-Z]{3}$/);
export type SqlState = z.infer<typeof SqlStateSchema>;

// Fehlerklasse eines gescheiterten Handlers, nur fuers Log (ADR 0056 Punkt 8). Feste Menge, bestimmt am
// Typ des Fehlers, nie an Name oder Meldung: die koennten Personendaten tragen (Regel 8).
export const DispatchFailureClassSchema = z.enum(['database', 'validation', 'other']);
export type DispatchFailureClass = z.infer<typeof DispatchFailureClassSchema>;

// Warum eine Zustellung scheiterte: ein Handler warf, die Log-Zeile verletzt die Ereignisform, oder ein
// aelteres Ereignis derselben Bestellung ist endgueltig gescheitert.
export const DispatchFailureReasonSchema = z.enum([
  'handler_failed',
  'event_invalid',
  'blocked_by_failed',
]);
export type DispatchFailureReason = z.infer<typeof DispatchFailureReasonSchema>;

// Ist der Fehler eine verletzte Schema-Pruefung? Am Typ erkannt, damit ein Objekt, das nur so heisst,
// nicht als solche durchgeht.
export function isSchemaViolation(error: unknown): boolean {
  return error instanceof z.ZodError;
}

// Rueckweg aus `failed` je Bestellung (ADR 0056 Punkt 8). Streng: Der Tenant kommt nur aus dem
// Transaktions-Kontext, nie aus der Eingabe.
export const RequeueFailedDispatchInputSchema = z.object({ order_id: z.uuid() }).strict();
export type RequeueFailedDispatchInput = z.infer<typeof RequeueFailedDispatchInputSchema>;

const RequeueFailedDispatchOkSchema = z
  .object({
    ok: z.literal(true),
    requeued: z.number().int().nonnegative(),
    // Anzahl je bisherigem Fehlercode, damit der Betreiber sieht, was er wieder anstoesst.
    byCode: z.record(DispatchErrorCodeSchema, z.number().int().positive()),
  })
  .strict();
const RequeueFailedDispatchErrSchema = z
  .object({ ok: z.literal(false), error: z.enum(['invalid_input', 'order_not_found']) })
  .strict();
export const RequeueFailedDispatchResultSchema = z.union([
  RequeueFailedDispatchOkSchema,
  RequeueFailedDispatchErrSchema,
]);
export type RequeueFailedDispatchResult = z.infer<typeof RequeueFailedDispatchResultSchema>;
