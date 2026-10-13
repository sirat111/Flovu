import { z } from 'zod';
import { ActorSchema } from './actor.js';
import {
  CreateOrderItemSchema,
  IDEMPOTENCY_KEY_PATTERN,
  MAX_IDEMPOTENCY_KEY_LENGTH,
  MAX_ORDER_POSITIONS,
} from './create-order.js';
import { DeliveryAddressSchema } from './delivery-address.js';
import { OrderStatusSchema, type OrderStatus } from './order-status.js';
import { UserRoleSchema } from './user-role.js';

// Eingabe/Ergebnis des Kern-Befehls `amendOrder` (AP-023, Plan B1; FA-11, K3 Runde 56/64, K5 Runde 57,
// ADR 0022). Eine Aenderung tauscht/ergaenzt Positionen und/oder wechselt die Bestellart; der Server
// rechnet neu und legt eine neue Fassung an (nichts ueberschrieben). KEIN Statuswechsel.
//
// `idempotency_key` ist PFLICHT (dieselbe Aenderung zweimal → eine Fassung, FA-11-T13). Der
// Zahlungsstand ist KEIN Eingabefeld mehr (B3, ADR 0023 Punkt 2): der Kern leitet ihn serverseitig aus
// `order_collections` unter der `FOR UPDATE`-Sperre ab — ein vom Client gemeldetes `payment_recorded`
// wird vom strikten Schema abgelehnt. `items`/`order_type` sind optional: reine Positionsaenderung, reiner Bestellartwechsel
// oder beides. Die Adresse (Klasse a) ist NUR beim Wechsel zu `delivery` erlaubt und dort Pflicht —
// modelliert als Union dreier STRIKTER Varianten (architect-Entscheidung 7: Union statt superRefine):
//  (a) ohne `order_type` (keine Adresse),
//  (b) `order_type` pickup/takeaway (keine Adresse),
//  (c) `order_type` delivery MIT Pflicht-`delivery_address`.
// `.strict()` lehnt unbekannte Felder ab; so wird eine Adresse ohne Lieferwechsel abgewiesen. Rolle und
// Akteur sind getrennte, serverseitige Eingaben (Muster menu-commands.ts) — nie aus dem Client-Body.

const AmendOrderBaseShape = {
  order_id: z.uuid(),
  // `role` wird MITGEFUEHRT (Protokoll / Upstream-Autorisierung, Q40) und haelt die Form zu
  // cancelOrder/advanceOrder konsistent; der Kern wertet sie fuer die Aenderbarkeit bewusst NICHT aus:
  // `mayAmend` unterscheidet keine Rollen (eine Aenderung ist offen-und-unbezahlt zulaessig, ADR 0022
  // Punkt 5). Nicht streichen (Pruefrunde 1 SOLLTE 6).
  role: UserRoleSchema,
  actor: ActorSchema,
  idempotency_key: z.string().min(1).max(MAX_IDEMPOTENCY_KEY_LENGTH).regex(IDEMPOTENCY_KEY_PATTERN),
  // Neue Positions-Fassung (dieselbe Form wie createOrder). Optional: ein reiner Bestellartwechsel
  // kopiert die bestehenden Positionen (ADR 0022 Punkt 8). `.readonly()` wie bei createOrder.
  items: z.array(CreateOrderItemSchema).min(1).max(MAX_ORDER_POSITIONS).readonly().optional(),
} as const;

// Die drei Glieder sind paketintern exportiert (nicht ueber index.ts), damit `http/` daraus die engere
// Route-Projektion ABLEITET (AP-026) — eine Definition je Datenform.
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

// Erwartbare Fehlerfaelle als typisiertes Ergebnis, nie geworfen (wie createOrder/cancelOrder):
//  - not_found: Bestellung unbekannt/fremd (RLS: fremd == unbekannt),
//  - not_amendable: nicht offen oder Zahlung erfasst (ADR 0022 Punkt 5),
//  - invalid_input: Schema verletzt (strict, Obergrenzen, Wechsel zu delivery ohne Adresse),
//  - outside_delivery_area: Wechsel zu Lieferung, Adresse ausserhalb/mehrdeutig (K3-T9),
//  - delivery_unavailable: Zone ohne Gebuehr/Mindestbestellwert,
//  - closed: ausserhalb der Oeffnungszeit (Bestellartwechsel rechnet neu),
//  - price_missing: Extra ohne Aufpreissatz fuer die gewaehlte Variante (wie createOrder, Q1),
//  - item_unavailable: Artikel „momentan aus".
export const AmendOrderErrorSchema = z.enum([
  'not_found',
  'not_amendable',
  'invalid_input',
  'outside_delivery_area',
  'delivery_unavailable',
  'closed',
  'price_missing',
  'item_unavailable',
]);
export type AmendOrderError = z.infer<typeof AmendOrderErrorSchema>;

// Warnungen stehen NEBEN dem Erfolg (die Aenderung wird gespeichert, anders als bei createOrder, das
// ablehnt): Fällt der Warenwert durch die Aenderung unter den Mindestbestellwert, wird die Aenderung
// MIT Warnung `below_minimum_order` im Ergebnis gespeichert (FA-11-T17/T18). Literal-Union.
export const AmendOrderWarningSchema = z.enum(['below_minimum_order']);
export type AmendOrderWarning = z.infer<typeof AmendOrderWarningSchema>;

// Erfolg traegt die neue gueltige Fassung (`revision` = `orders.current_revision`), den (unveraenderten)
// Status, `changed` (Idempotenz: gleicher Schluessel erneut → `changed:false`, keine zweite Fassung,
// kein zweites Ereignis) und die Warnungen. Fehler als typisiertes Ergebnis.
export type AmendOrderResult =
  | {
      readonly ok: true;
      readonly order_id: string;
      readonly revision: number;
      readonly status: OrderStatus;
      readonly changed: boolean;
      readonly warnings: readonly AmendOrderWarning[];
    }
  | { readonly ok: false; readonly error: AmendOrderError };

const AmendOrderOkSchema = z
  .object({
    ok: z.literal(true),
    order_id: z.uuid(),
    revision: z.number().int().positive(),
    status: OrderStatusSchema,
    changed: z.boolean(),
    warnings: z.array(AmendOrderWarningSchema),
  })
  .strict();
const AmendOrderErrSchema = z
  .object({ ok: z.literal(false), error: AmendOrderErrorSchema })
  .strict();
export const AmendOrderResultSchema = z.union([AmendOrderOkSchema, AmendOrderErrSchema]);
