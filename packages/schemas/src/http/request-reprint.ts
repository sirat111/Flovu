import { z } from 'zod';
import { RequestReprintErrorSchema } from '../request-reprint.js';

// Antwort von `POST /orders/:id/reprint` (FA-06 4d). Erfolg heisst nur „angefordert“: Den Auftrag legt das Druck-Modul
// spaeter selbst an, einen Druckzustand gibt es hier noch nicht. Eine Wiederholung mit demselben Schluessel bekommt
// dieselbe Antwort wie der erste Tipp, deshalb kein `changed`.
const RequestReprintRequestedSchema = z
  .object({ ok: z.literal(true), requested: z.literal(true) })
  .strict();
export type RequestReprintRequested = z.infer<typeof RequestReprintRequestedSchema>;

// Ablehnungen mit 409 und dieser Form. Vor dem Kern-Befehl prueft die Route:
//  - no_printer: das Restaurant hat keinen aktiven Drucker, ein Nachdruck druckte nichts.
//  - reprint_copy_busy: fuer das Exemplar ist schon ein Auftrag offen; er druckt noch.
// Danach, wenn der Kern-Befehl zurueckrollt:
//  - request_in_progress: derselbe Schluessel lief im selben Augenblick in einer zweiten Anfrage. Wiederholbar, mit
//    `Retry-After`: Die Wiederholung wird gegen den dann gespeicherten Stand entschieden und bekommt bei demselben Tipp
//    die Antwort des ersten.
// `not_found` (404) und `invalid_input` (400) behalten die allgemeinen Formen ohne Details.
export const RequestReprintRefusalSchema = z.enum([
  ...RequestReprintErrorSchema.exclude(['not_found', 'invalid_input']).options,
  'no_printer',
  'reprint_copy_busy',
  'request_in_progress',
]);
export type RequestReprintRefusal = z.infer<typeof RequestReprintRefusalSchema>;

const RequestReprintRefusedSchema = z
  .object({ ok: z.literal(false), error: RequestReprintRefusalSchema })
  .strict();

export const RequestReprintResponseSchema = z.discriminatedUnion('ok', [
  RequestReprintRequestedSchema,
  RequestReprintRefusedSchema,
]);
export type RequestReprintResponse = z.infer<typeof RequestReprintResponseSchema>;
