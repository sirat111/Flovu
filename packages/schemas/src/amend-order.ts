import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { CreateOrderItemSchema, orderPositionsSchema } from './create-order.js';
import { DeliveryAddressSchema } from './delivery-address.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { OrderIdSchema } from './order-id.js';
import { OrderStatusSchema } from './order-status.js';
import { UserRoleSchema } from './user-role.js';

// Eine Aenderung tauscht Positionen und/oder wechselt die Bestellart; der Server rechnet neu und legt
// eine neue Fassung an (ADR 0022).
//
// `idempotency_key` ist Pflicht, damit dieselbe Aenderung zweimal nur eine Fassung ergibt. Der
// Zahlungsstand ist bewusst kein Eingabefeld: der Kern leitet ihn serverseitig ab, ein vom Client
// gemeldetes `payment_recorded` lehnt das strikte Schema ab (ADR 0023). Die Adresse ist nur beim Wechsel
// zu `delivery` erlaubt und dort Pflicht; als Union strikter Varianten statt superRefine wird eine
// Adresse ohne Lieferwechsel abgewiesen. Rolle und Akteur setzt der Server, nie der Client-Body.

const AmendOrderBaseShape = {
  order_id: OrderIdSchema,
  // Der Kern wertet `role` fuer die Aenderbarkeit bewusst nicht aus (`mayAmend` kennt keine Rollen).
  // Sie bleibt fuer Protokoll und vorgelagerte Autorisierung und haelt die Form zu
  // cancelOrder/advanceOrder einheitlich. Nicht streichen.
  role: UserRoleSchema,
  actor: ActorSchema,
  idempotency_key: IdempotencyKeySchema,
  // Optional: ein reiner Bestellartwechsel kopiert die bestehenden Positionen (ADR 0022).
  items: orderPositionsSchema(CreateOrderItemSchema).optional(),
  // Die Fassung, auf der die Eingabe beruht. Passt sie nicht mehr, hat ein anderes Geraet inzwischen gespeichert,
  // und die neuen Positionen naehmen dessen Aenderung still zurueck. Fehlt sie, gewinnt die letzte Aenderung.
  expected_revision: z.number().int().positive().optional(),
} as const;

// Paketintern exportiert (nicht ueber index.ts), damit `http/` die engere Route-Form daraus ableitet
// statt sie neu zu definieren.
export const AmendNoTypeChangeSchema = z.object({ ...AmendOrderBaseShape }).strict();
export const AmendToPickupLikeSchema = z
  .object({ ...AmendOrderBaseShape, order_type: z.enum(['pickup', 'takeaway']) })
  .strict();
export const AmendToDeliverySchema = z
  .object({
    ...AmendOrderBaseShape,
    order_type: z.literal('delivery'),
    delivery_address: DeliveryAddressSchema,
  })
  .strict();

export const AmendOrderInputSchema = z.union([
  AmendNoTypeChangeSchema,
  AmendToPickupLikeSchema,
  AmendToDeliverySchema,
]);
export type AmendOrderInput = z.infer<typeof AmendOrderInputSchema>;

// Erwartbare Faelle als typisiertes Ergebnis, nie geworfen; Bedeutung wie bei createOrder. Die
// Oeffnungszeit sperrt nur das Anlegen, nie das Aendern (ADR 0040, Nachtrag 2026-11-03).
// `not_amendable`: nicht mehr offen oder bereits Zahlung erfasst.
// `revision_changed`: Die genannte Fassung ist nicht mehr die gueltige; nichts wurde geschrieben.
// `idempotency_key_reused`: Der Schluessel gehoert schon zu einer anderen Bestellung oder einem anderen Befehl.
export const AmendOrderErrorSchema = z.enum([
  'not_found',
  'not_amendable',
  'revision_changed',
  'idempotency_key_reused',
  'invalid_input',
  'outside_delivery_area',
  'delivery_unavailable',
  'price_missing',
  'item_unavailable',
  'choice_missing',
  'choice_conflict',
]);
export type AmendOrderError = z.infer<typeof AmendOrderErrorSchema>;

// Warnungen stehen neben dem Erfolg: unterschreitet eine Aenderung den Mindestbestellwert, wird sie
// trotzdem gespeichert, anders als bei createOrder, das ablehnt (FA-11).
export const AmendOrderWarningSchema = z.enum(['below_minimum_order']);
export type AmendOrderWarning = z.infer<typeof AmendOrderWarningSchema>;

// `changed:false`: gleicher Schluessel erneut, keine zweite Fassung und kein zweites Ereignis.
const AmendOrderOkSchema = z
  .object({
    ok: z.literal(true),
    order_id: OrderIdSchema,
    revision: z.number().int().positive(),
    status: OrderStatusSchema,
    changed: z.boolean(),
    warnings: z.array(AmendOrderWarningSchema).readonly(),
  })
  .strict()
  .readonly();
const AmendOrderErrSchema = z
  .object({ ok: z.literal(false), error: AmendOrderErrorSchema })
  .strict()
  .readonly();
export const AmendOrderResultSchema = z.union([AmendOrderOkSchema, AmendOrderErrSchema]);
export type AmendOrderResult = z.infer<typeof AmendOrderResultSchema>;
