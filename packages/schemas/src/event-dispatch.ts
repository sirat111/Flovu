import { z } from 'zod';

// Outbox-/Verteil-Zustand je Ereignis. Getrennt von order_events, weil hier ein UPDATE erlaubt ist und
// dort verboten.
export const EventDispatchStatusSchema = z.enum(['pending', 'dispatched']);
export type EventDispatchStatus = z.infer<typeof EventDispatchStatusSchema>;

// Diskriminierte Union ueber `status` schliesst den unmoeglichen Zustand aus:
//  - `pending`: noch nicht verteilt → KEIN dispatched_at (und, dank .strict, auch nicht erlaubt).
//  - `dispatched`: verteilt → dispatched_at ist Pflicht.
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
]);

export type EventDispatch = z.infer<typeof EventDispatchSchema>;
