import { z } from 'zod';
import { HistoryActorKindSchema } from '../actor.js';
import { CancelReasonSchema, EndedUnpaidReasonSchema } from '../order-end-reason.js';
import { OrderEventTypeSchema } from '../order-event.js';
import { ChannelSchema } from '../order-type.js';

// Lese-Datenform des Verlaufs einer Bestellung (Seite „Heute", Detailblatt). Ein Eintrag nennt nur die
// Art des Ereignisses, den Zeitpunkt und die ART des Akteurs — nie dessen ID (Beschaeftigtendaten, Q10),
// nie den Payload, nie Freitext. Aus dem Payload kommen nur feste Codes: Grund-Code bei Storno und
// „nicht bezahlt", Fassungsnummer bei der Aenderung, Kanal bei der Anlage — und nur das Merkmal, dass
// ein Gesamtpreis von Hand gesetzt oder beim Aendern verworfen wurde, nie ein Betrag (ADR 0048). Die Namen
// weggelassener Zutaten kommen nicht aus dem Payload, sondern aus der eingefrorenen Fassung dieses Schritts:
// Stammdaten der Karte, keine Personendaten und ohne Betrag (ADR 0049).
//
// Ein Grund-Code in der Verweisform `tenant_end_reason:<uuid>` passt in keine Variante und wird darum
// heute ausgelassen (gemeldet, nicht still) — bewusst wie in Listen und Detail, die ihn ebenso nicht
// kennen, solange es die Tabelle eigener Gruende nicht gibt.

// Positivliste aus den Ereignisarten des Logs abgeleitet. Jede `order.*`-Art steht entweder hier oder
// in der Ausschlussliste darunter; ein Test erzwingt die Entscheidung fuer jede neue Art.
export const OrderHistoryEventTypeSchema = OrderEventTypeSchema.extract([
  'order.created',
  'order.acknowledged',
  'order.printed_unacknowledged',
  'order.amended',
  'order.delivery_address_completed',
  'order.note_changed',
  'order.time_changed',
  'order.delivered',
  'order.handed_over',
  'order.ended_unpaid',
  'order.cancelled',
]);
export type OrderHistoryEventType = z.infer<typeof OrderHistoryEventTypeSchema>;

// Nicht im Verlauf: die Nachdruck-Entscheidung ist eine Druckfrage, das „Gesehen“ des Inhabers an einer
// unvollständig gespeicherten Bestellung eine Handlung am Hinweis; beides kein Schritt der Bestellung. Nachdruck und
// geänderter Bon fehlen vorerst, bis der Verlauf sie mit eigener Form zeigt.
export const HISTORY_EXCLUDED_EVENT_TYPES = OrderEventTypeSchema.extract([
  'order.reprint_decision',
  'order.reprinted',
  'order.changed_bon_requested',
  'order.incomplete_reviewed',
]).options;

const base = {
  occurred_at: z.iso.datetime(),
  actor_kind: HistoryActorKindSchema,
} as const;

// Fehlt, wenn in dieser Fassung nichts weggelassen ist.
const RemovedIngredients = z.array(z.string().min(1)).min(1).optional();

const withoutReason = (
  type:
    | 'order.acknowledged'
    | 'order.printed_unacknowledged'
    | 'order.delivery_address_completed'
    | 'order.note_changed'
    | 'order.time_changed'
    | 'order.delivered'
    | 'order.handed_over',
) => z.object({ type: z.literal(type), ...base, reason_code: z.null() }).strict();

export const OrderHistoryEntrySchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('order.created'),
      ...base,
      reason_code: z.null(),
      // Fehlt, wenn das Ereignis keinen gueltigen Kanal traegt — statt geraten zu werden.
      channel: ChannelSchema.optional(),
      manual_total: z.boolean(),
      removed_ingredients: RemovedIngredients,
    })
    .strict(),
  withoutReason('order.acknowledged'),
  withoutReason('order.printed_unacknowledged'),
  z
    .object({
      type: z.literal('order.amended'),
      ...base,
      reason_code: z.null(),
      revision: z.number().int().positive(),
      manual_total_cleared: z.boolean(),
      removed_ingredients: RemovedIngredients,
    })
    .strict(),
  withoutReason('order.delivery_address_completed'),
  withoutReason('order.note_changed'),
  withoutReason('order.time_changed'),
  withoutReason('order.delivered'),
  withoutReason('order.handed_over'),
  z
    .object({
      type: z.literal('order.ended_unpaid'),
      ...base,
      reason_code: EndedUnpaidReasonSchema,
    })
    .strict(),
  z
    .object({ type: z.literal('order.cancelled'), ...base, reason_code: CancelReasonSchema })
    .strict(),
]);
export type OrderHistoryEntry = z.infer<typeof OrderHistoryEntrySchema>;

export const OrderHistoryResponseSchema = z
  .object({
    entries: z.array(OrderHistoryEntrySchema),
    // Zahl der Eintraege, die die Verlaufsform verletzten und darum fehlen — die Oberflaeche kann so
    // sagen, dass der Verlauf unvollstaendig ist, statt ihn als vollstaendig auszugeben.
    omitted: z.number().int().nonnegative(),
  })
  .strict();
export type OrderHistoryResponse = z.infer<typeof OrderHistoryResponseSchema>;
