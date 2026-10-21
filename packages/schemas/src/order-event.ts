import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { IdempotencyKeySchema } from './idempotency-key.js';

// Ereignisarten im unveraenderlichen Event-Log; die Union ist der Grenzschutz gegen unbekannte Arten.
// Nur die `order.*`-Arten tragen einen Bestellbezug, alle anderen haben `order_id`/`seq` null.
// Payloads sind immer personenfrei: nur IDs, Rollen, Betraege, Zeiten und feste Kategorien, nie Name,
// Adresse, E-Mail, Freitext, PIN oder Token. Die enge Payload-Form schreibt der jeweilige Kern-Befehl;
// hier wird nur ein generisches JSON-Objekt geprueft.
export const OrderEventTypeSchema = z.enum([
  'order.created',
  'order.delivered',
  'order.handed_over',
  'order.ended_unpaid',
  'order.cancelled',
  'order.amended',
  'order.reprint_decision',
  'order.acknowledged',
  'counter.settlement_confirmed',
  'business_day.closed',
  'staff.signed_in',
  'auth.failed',
  'auth.locked',
  'invitation.created',
  'invitation.redeemed',
  'staff.created',
  'staff.pin_set',
  'staff.deactivated',
  'device.registered',
  'device.revoked',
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

export const OrderEventInputSchema = z
  .object({
    type: OrderEventTypeSchema,
    order_id: z.uuid().optional(),
    actor: ActorSchema,
    payload: z.record(z.string(), z.unknown()).optional(),
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();

export type OrderEventInput = z.infer<typeof OrderEventInputSchema>;
