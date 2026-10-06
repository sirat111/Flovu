import { z } from 'zod';
import { ActorSchema } from './actor.js';

// Ereignisart im unveraenderlichen Event-Log. Die Union waechst je Scheibe; sie ist der Grenzschutz
// gegen unbekannte Arten (String-Literal-Union aus dem Schema, kein enum).
// AP-017: `order.created`, `consent.recorded`.
// AP-018 (architect-Entscheidung 3): Karten-Aenderungen werden protokolliert — `menu_item.*` ohne
// Bestellbezug (`order_id`/`seq` null).
export const OrderEventTypeSchema = z.enum([
  'order.created',
  'consent.recorded',
  'menu_item.created',
  'menu_item.archived',
  'menu_item.restored',
  'menu_item.price_changed',
  'menu_item.allergens_changed',
  'menu_item.tax_rate_changed',
  'menu_item.availability_changed',
]);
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
