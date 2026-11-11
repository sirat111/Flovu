import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { OrderEventTypeSchema } from './order-event.js';

// Outbox-/Verteil-Zustand je Ereignis. Getrennt von order_events, weil hier ein UPDATE erlaubt ist und
// dort verboten. `failed` ist der sichtbare Endzustand nach dem letzten Versuch (ADR 0056 Punkt 8).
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
