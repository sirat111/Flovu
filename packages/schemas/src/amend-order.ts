import { z } from 'zod';
import { ActorSchema } from './actor.js';
import {
  ComboChoicesSchema,
  ComboRejectionSchema,
  CreateOrderItemSchema,
  ItemIndexSchema,
  MAX_ORDER_POSITIONS,
  orderPositionsSchema,
} from './create-order.js';
import { DeliveryAddressSchema } from './delivery-address.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { OrderIdSchema } from './order-id.js';
import { OrderStatusSchema } from './order-status.js';
import { CopyPrintStateSchema } from './print-job.js';
import { ReprintNoticeSchema } from './reprint-decision.js';
import { UserRoleSchema } from './user-role.js';

// Eine Aenderung tauscht Positionen und/oder wechselt die Bestellart; der Server rechnet neu und legt
// eine neue Fassung an (ADR 0022).
//
// `idempotency_key` ist Pflicht, damit dieselbe Aenderung zweimal nur eine Fassung ergibt. Der
// Zahlungsstand ist bewusst kein Eingabefeld: der Kern leitet ihn serverseitig ab, ein vom Client
// gemeldetes `payment_recorded` lehnt das strikte Schema ab (ADR 0023). Die Adresse ist nur beim Wechsel
// zu `delivery` erlaubt und dort Pflicht; als Union strikter Varianten statt superRefine wird eine
// Adresse ohne Lieferwechsel abgewiesen. Rolle und Akteur setzt der Server, nie der Client-Body.

// Uebernahme-Verweis: Die Position bleibt, wie sie in der Fassung `expected_revision` eingefroren ist (ADR 0022,
// Nachtrag 2026-11-13). Der Verweis traegt bewusst keinen Inhalt, nur Menge und Notiz: Der Server kopiert die
// eingefrorene Zeile, ohne die Karte zu lesen. So erbt nie ein anderer Inhalt den alten Preis, und ein Gericht, das
// inzwischen aus oder teurer ist, haelt die Aenderung nicht auf.
export const CarriedLineSchema = z
  .object({
    from_position_no: z.number().int().positive(),
    quantity: CreateOrderItemSchema.shape.quantity,
    note: CreateOrderItemSchema.shape.note,
  })
  .strict();
export type CarriedLine = z.infer<typeof CarriedLineSchema>;

// Eine Position der Aenderung: voll (neu oder geaendert, gegen die aktuelle Karte aufgeloest) oder uebernommen.
export const AmendOrderItemSchema = z.union([CreateOrderItemSchema, CarriedLineSchema]);
export type AmendOrderItem = z.infer<typeof AmendOrderItemSchema>;

export function isCarriedLine(item: AmendOrderItem): item is CarriedLine {
  return 'from_position_no' in item;
}

// Ein Verweis zeigt in eine bestimmte Fassung: Ohne `expected_revision` waere offen, welche Zeile gemeint ist. Jede
// Position der Fassung laesst sich hoechstens einmal uebernehmen, sonst waere „mehr als vorher“ nicht entscheidbar.
// Steht an der Union, nicht an den Objekten: Zod 4 erlaubt `.omit()` nicht auf verfeinerten Objekten, und der
// Route-Body leitet per `.omit()` aus den Objekten ab.
export function refineCarriedLines(
  input: { readonly items?: unknown; readonly expected_revision?: unknown },
  ctx: z.RefinementCtx,
): void {
  // Zod 4 ruft die Verfeinerung auch nach einem Formfehler auf; dann ist hier nichts zu pruefen.
  const items = z.array(z.unknown()).max(MAX_ORDER_POSITIONS).safeParse(input.items);
  if (!items.success) return;
  const seen = new Set<number>();
  items.data.forEach((item, index) => {
    const carried = CarriedLineSchema.safeParse(item);
    if (!carried.success) return;
    if (input.expected_revision === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['expected_revision'],
        message: 'a carried position needs the revision it is carried from',
      });
    }
    if (seen.has(carried.data.from_position_no)) {
      ctx.addIssue({
        code: 'custom',
        path: ['items', index, 'from_position_no'],
        message: 'a position can be carried only once',
      });
    }
    seen.add(carried.data.from_position_no);
  });
}

// Eine Wahl braucht Positionen, aus denen sie waehlt; ein reiner Bestellartwechsel kopiert die Fassung samt Gruppen.
export function refineAmendCombos(
  input: { readonly items?: unknown; readonly combos?: unknown },
  ctx: z.RefinementCtx,
): void {
  const combos = z.array(z.unknown()).safeParse(input.combos);
  if (!combos.success || combos.data.length === 0 || input.items !== undefined) return;
  ctx.addIssue({ code: 'custom', path: ['combos'], message: 'a combo choice needs positions' });
}

const AmendOrderBaseShape = {
  order_id: OrderIdSchema,
  // Der Kern wertet `role` fuer die Aenderbarkeit bewusst nicht aus (`mayAmend` kennt keine Rollen).
  // Sie bleibt fuer Protokoll und vorgelagerte Autorisierung und haelt die Form zu
  // cancelOrder/advanceOrder einheitlich. Nicht streichen.
  role: UserRoleSchema,
  actor: ActorSchema,
  idempotency_key: IdempotencyKeySchema,
  // Optional: ein reiner Bestellartwechsel kopiert die bestehenden Positionen (ADR 0022).
  items: orderPositionsSchema(AmendOrderItemSchema).optional(),
  // Die Fassung, auf der die Eingabe beruht. Passt sie nicht mehr, hat ein anderes Geraet inzwischen gespeichert,
  // und die neuen Positionen naehmen dessen Aenderung still zurueck. Fehlt sie, gewinnt die letzte Aenderung;
  // mit einer uebernommenen Position ist sie Pflicht (`refineCarriedLines`).
  expected_revision: z.number().int().positive().optional(),
  // Neue Wahl von Kombis (ADR 0065, Nachtrag 2026-11-19): wie beim Anlegen, aber nur auf neue Positionen; eine
  // uebernommene Gruppe geht mit ihren Verweisen mit. Waehlen darf nur das Personal (prueft der Kern).
  combos: ComboChoicesSchema.optional(),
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

export const AmendOrderInputSchema = z
  .union([AmendNoTypeChangeSchema, AmendToPickupLikeSchema, AmendToDeliverySchema])
  .superRefine((input, ctx) => {
    refineCarriedLines(input, ctx);
    refineAmendCombos(input, ctx);
  });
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
const AmendOrderOkShape = {
  ok: z.literal(true),
  order_id: OrderIdSchema,
  revision: z.number().int().positive(),
  status: OrderStatusSchema,
  changed: z.boolean(),
  warnings: z.array(AmendOrderWarningSchema).readonly(),
} as const;
const AmendOrderOkSchema = z.object(AmendOrderOkShape).strict().readonly();
const AmendOrderErrSchema = z
  .object({ ok: z.literal(false), error: AmendOrderErrorSchema })
  .strict()
  .readonly();

// Eine Kombi-Gruppe geht nur als Ganzes mit (ADR 0065, Nachtrag 2026-11-19): alle ihre Positionen per Verweis, mit
// unveraenderter Menge 1. Sonst nennt die Ablehnung die Stelle (0-basiert) der Eingabe, deren Verweis auf eine solche
// Gruppe zeigt: die erste der unvollstaendigen Gruppe oder die mit geaenderter Menge. Nur Codes und Stellen.
export const ComboCarryRejectionSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('combo_partially_carried'),
    item_index: ItemIndexSchema,
  })
  .strict()
  .readonly();
export type ComboCarryRejection = z.infer<typeof ComboCarryRejectionSchema>;

export const AmendOrderResultSchema = z.union([
  AmendOrderOkSchema,
  AmendOrderErrSchema,
  ComboRejectionSchema,
  ComboCarryRejectionSchema,
]);
export type AmendOrderResult = z.infer<typeof AmendOrderResultSchema>;

// Antwort der Änderungs-Route: der Ausgang des Kern-Befehls, bei Erfolg mit dem Stand des Bons je Exemplar, das einen
// Druckauftrag hat (FA-11: der geänderte Bon wird nur angeboten). Ohne das Feld (älterer Server) bleibt die Antwort
// gültig. `reprint_notice` steht nur da, wenn der Pflicht-Hinweis fällig ist (ADR 0022 Punkt 9).
export const AmendOrderResponseSchema = z.union([
  z
    .object({
      ...AmendOrderOkShape,
      print_copies: z.array(CopyPrintStateSchema).readonly().optional(),
      reprint_notice: ReprintNoticeSchema.optional(),
    })
    .strict()
    .readonly(),
  AmendOrderErrSchema,
  ComboRejectionSchema,
  ComboCarryRejectionSchema,
]);
export type AmendOrderResponse = z.infer<typeof AmendOrderResponseSchema>;
