import { z } from 'zod';
import { ActorSchema } from './actor.js';

// Ereignisart im unveraenderlichen Event-Log. Im Umfang dieser Scheibe (AP-017, architect-
// Entscheidung 3) nur die entschiedenen Namen; die Union waechst je Scheibe. String-Literal-Union
// aus dem Schema (kein enum), sie ist der Grenzschutz gegen unbekannte Arten.
export const OrderEventTypeSchema = z.enum(['order.created', 'consent.recorded']);
export type OrderEventType = z.infer<typeof OrderEventTypeSchema>;

// Eingabe fuer ein zu schreibendes Ereignis an der Systemgrenze. `order_id` optional (auch
// Ereignisse ohne Bestellbezug, z. B. consent.recorded). `payload` ohne Personendaten — nur IDs
// und betriebliche Werte (hier als beliebiges JSON-Objekt geprueft; feinere Form je Ereignis spaeter).
export const OrderEventInputSchema = z
  .object({
    type: OrderEventTypeSchema,
    order_id: z.uuid().optional(),
    actor: ActorSchema,
    payload: z.record(z.string(), z.unknown()).optional(),
    idempotency_key: z.string().min(1).optional(),
  })
  // .strict(): unbekannte Felder werden abgelehnt (volle Validierung der gesamten Eingabe an der Grenze).
  .strict();

export type OrderEventInput = z.infer<typeof OrderEventInputSchema>;
