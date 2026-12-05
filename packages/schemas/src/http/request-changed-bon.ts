import { z } from 'zod';
import { OnlyCopySchema, RequestChangedBonErrorSchema } from '../request-changed-bon.js';

// Antwort von `POST /orders/:id/changed-bon` (FA-06 4e). Erfolg heißt nur „angefordert“: Die Aufträge legt das
// Druck-Modul später selbst an. Eine Wiederholung mit demselben Schlüssel bekommt dieselbe Antwort wie der erste Tipp.
// `only_copy`: Der Server fordert nur das Fahrer-Exemplar an (für den Fahrer ist nur Adresse oder Bestellart neu, und
// die Küche kocht, was auf ihrem Papier steht); fehlt es, kommen alle Exemplare der Bestellart. Die App nennt danach
// genau diese.
const RequestChangedBonRequestedSchema = z
  .object({
    ok: z.literal(true),
    requested: z.literal(true),
    only_copy: OnlyCopySchema.optional(),
  })
  .strict();
export type RequestChangedBonRequested = z.infer<typeof RequestChangedBonRequestedSchema>;

// Ablehnungen mit 409 und dieser Form. Vor dem Kern-Befehl prüft die Route:
//  - no_printer: das Restaurant hat keinen aktiven Drucker, es druckte nichts.
//  - changed_bon_copy_busy: der Drucker hat gerade einen Bon dieser Bestellung abgeholt und noch nicht bestätigt.
//  - bon_waiting: noch kein Bon auf Papier, aber einer wartet; er druckt beim Abholen ohnehin die neue Fassung.
//  - nothing_printed: kein Bon auf Papier und keiner wartet; es gibt nichts zu ändern.
// Danach, wenn der Kern-Befehl zurückrollt:
//  - request_in_progress: derselbe Schlüssel lief im selben Augenblick in einer zweiten Anfrage; wiederholbar.
// `not_found` (404) und `invalid_input` (400) behalten die allgemeinen Formen ohne Details.
export const RequestChangedBonRefusalSchema = z.enum([
  ...RequestChangedBonErrorSchema.exclude(['not_found', 'invalid_input']).options,
  'no_printer',
  'changed_bon_copy_busy',
  'bon_waiting',
  'nothing_printed',
  'request_in_progress',
]);
export type RequestChangedBonRefusal = z.infer<typeof RequestChangedBonRefusalSchema>;

const RequestChangedBonRefusedSchema = z
  .object({ ok: z.literal(false), error: RequestChangedBonRefusalSchema })
  .strict();

export const RequestChangedBonResponseSchema = z.discriminatedUnion('ok', [
  RequestChangedBonRequestedSchema,
  RequestChangedBonRefusedSchema,
]);
export type RequestChangedBonResponse = z.infer<typeof RequestChangedBonResponseSchema>;
