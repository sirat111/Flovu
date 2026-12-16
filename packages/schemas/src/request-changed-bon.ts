import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { OrderIdSchema } from './order-id.js';

// Ein geänderter Bon nur für ein Exemplar: Es gibt nur das des Fahrers. Fehlt die Angabe, sind alle Exemplare der
// Bestellart gemeint. Setzt allein der Server.
export const OnlyCopySchema = z.literal('fahrer_kunde');
export type OnlyCopy = z.infer<typeof OnlyCopySchema>;

// Geänderter Bon auf Wunsch des Personals (FA-06 4e, FA-11): Nach einer Änderung, deren alter Bon schon in der Küche
// liegt, wird der geänderte Bon nur angeboten, nie von selbst gedruckt. Der Kern protokolliert den Wunsch als
// `order.changed_bon_requested`; die Aufträge legt das Druck-Modul an, wenn es das Ereignis erhält (Regel 2, ADR 0056
// Punkt 4). Die Fassung ist die, die die Annahme gerade gespeichert hat: Hat inzwischen jemand anders geändert, sieht
// sie das, statt einen Bon einer Fassung zu drucken, die sie nicht kennt. Akteur setzt der Server aus der Sitzung.
export const RequestChangedBonInputSchema = z
  .object({
    order_id: OrderIdSchema,
    actor: ActorSchema,
    revision: z.number().int().positive(),
    // Pflicht: Ein Doppeltipp muss einmal zählen.
    idempotency_key: IdempotencyKeySchema,
    // Nur das Fahrer-Exemplar. Setzt allein der Server (`readReprintCopies`: Grund und Papier der Küche); der Body kennt
    // das Feld nicht.
    only_copy: OnlyCopySchema.optional(),
  })
  .strict();
export type RequestChangedBonInput = z.infer<typeof RequestChangedBonInputSchema>;

// Payload von `order.changed_bon_requested`: nur die Fassung. Bestellung, Akteur und Zeit stehen in der Ereigniszeile;
// Name, Rufnummer und Adresse nie (Regel 8). Das Druck-Modul liest die Payload mit diesem Schema.
// `only_copy` fehlt, wenn beide Exemplare gemeint sind (und in älteren Ereignissen).
export const OrderChangedBonRequestedPayloadSchema = z
  .object({
    revision: z.number().int().positive(),
    only_copy: OnlyCopySchema.optional(),
  })
  .strict();
export type OrderChangedBonRequestedPayload = z.infer<typeof OrderChangedBonRequestedPayloadSchema>;

// Erwartbare Ablehnungen, nie geworfen. Nicht selbsterklärend sind:
//  - order_ended: die Bestellung ist übergeben oder zugestellt; ein geänderter Bon nur für offene Bestellungen, wie
//    der Pflicht-Hinweis. Ein Storno bleibt `order_cancelled`.
//  - not_acknowledged: noch nicht quittiert; das geht vor, auch wenn der Bon schon von selbst kam (FA-06 2a).
//  - revision_changed: die genannte Fassung ist nicht mehr die gültige.
//  - replay_mismatch: der Schlüssel gehört schon zu einem Wunsch dieser Bestellung, aber für eine andere Fassung.
//  - idempotency_key_reused: der Schlüssel gehört schon zu einer anderen Bestellung oder einem anderen Befehl.
export const RequestChangedBonErrorSchema = z.enum([
  'not_found',
  'order_cancelled',
  'order_ended',
  'not_acknowledged',
  'revision_changed',
  'replay_mismatch',
  'idempotency_key_reused',
  'invalid_input',
]);
export type RequestChangedBonError = z.infer<typeof RequestChangedBonErrorSchema>;

// `changed:false`: Wiederholung mit demselben Schlüssel, kein zweites Ereignis. `only_copy`: Angefordert ist nur das
// Fahrer-Exemplar; bei einer Wiederholung so, wie das Ereignis es trägt.
const RequestChangedBonOkSchema = z
  .object({
    ok: z.literal(true),
    changed: z.boolean(),
    only_copy: OnlyCopySchema.optional(),
  })
  .strict();
const RequestChangedBonErrSchema = z
  .object({ ok: z.literal(false), error: RequestChangedBonErrorSchema })
  .strict();
export const RequestChangedBonResultSchema = z.discriminatedUnion('ok', [
  RequestChangedBonOkSchema,
  RequestChangedBonErrSchema,
]);
export type RequestChangedBonResult = z.infer<typeof RequestChangedBonResultSchema>;
