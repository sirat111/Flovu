import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { UserRoleSchema } from './user-role.js';

// „Gesehen“ an einem Hinweis auf unvollständig gespeicherte, schon beendete Bestellungen (ADR 0041, Ergänzung
// 2026-11-10): je Bestellung ein Ereignis `order.incomplete_reviewed` mit leerer Payload, die Person nur als Akteur.
// Ein Hinweis nennt die Bestellungen eines Geschäftstags; mehr, als eine Seite der Tagesliste trägt, kann er nie
// nennen. Rolle und Akteur setzt die aufrufende Schicht aus der Sitzung, nie aus dem Body. Nur der Inhaber; das prüft
// der Kern, nicht das Schema.

// So viele Bestellungen wie eine Seite der Tagesliste (`ORDER_LIST_LIMIT` im Kern).
export const MAX_REVIEW_INCOMPLETE_ORDERS = 500;

// Groß und klein geschrieben ist dieselbe UUID; doppelt genannt wäre eine falsch gebaute Anfrage.
const ReviewOrderIdsSchema = z
  .array(z.uuid())
  .min(1)
  .max(MAX_REVIEW_INCOMPLETE_ORDERS)
  .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, {
    message: 'order_ids must not repeat',
  });

export const ReviewIncompleteOrdersInputSchema = z
  .object({ order_ids: ReviewOrderIdsSchema, role: UserRoleSchema, actor: ActorSchema })
  .strict();
export type ReviewIncompleteOrdersInput = z.infer<typeof ReviewIncompleteOrdersInputSchema>;

// Body von `POST /incomplete-orders/review`: nur die Bestell-IDs eines Hinweises.
export const ReviewIncompleteOrdersBodySchema = ReviewIncompleteOrdersInputSchema.omit({
  role: true,
  actor: true,
}).strict();
export type ReviewIncompleteOrdersBody = z.infer<typeof ReviewIncompleteOrdersBodySchema>;

// `still_open`: Eine der Bestellungen ist noch offen, sie wird im Tagesabschluss beendet. `not_incomplete`: Eine wird
// dem Inhaber nicht als unvollständig genannt. `not_found`: unbekannt oder fremd, dasselbe. In jedem Fall ist nichts
// geschrieben.
export const ReviewIncompleteOrdersErrorSchema = z.enum([
  'forbidden',
  'not_found',
  'still_open',
  'not_incomplete',
  'invalid_input',
]);
export type ReviewIncompleteOrdersError = z.infer<typeof ReviewIncompleteOrdersErrorSchema>;

// `changed: false`: Alle waren schon gesehen (zweiter Tipp, zweites Gerät).
export const ReviewIncompleteOrdersResultSchema = z.union([
  z.object({ ok: z.literal(true), changed: z.boolean() }).strict(),
  z.object({ ok: z.literal(false), error: ReviewIncompleteOrdersErrorSchema }).strict(),
]);
export type ReviewIncompleteOrdersResult = z.infer<typeof ReviewIncompleteOrdersResultSchema>;
