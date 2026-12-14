import { z } from 'zod';
import { CallbackDraftSchema, CallbackReasonSchema } from '../callback-ticket.js';

// Rueckruf-Zettel fuer Annahme und Inhaber (ADR 0074). Anders als der Druckzustand traegt die Antwort Rufnummer, Name und
// Adresse: Ohne sie ruft niemand zurueck. Positionen stehen nur als Kennungen darin; Namen und Preise loest die App aus
// der einen Karte auf (Regel 9).

// Die Bestellung, die aus demselben Gespraech entstanden ist; dann gibt es keinen Entwurf, die Kundendaten stehen an ihr.
export const CallbackTicketOrderSchema = z.strictObject({
  order_id: z.uuid(),
  order_number: z.string().min(1),
});

// `incomplete`: Etwas fehlt oder war nicht lesbar; der Mensch fragt beim Rueckruf alles noch einmal ab.
export const CallbackTicketViewSchema = z
  .strictObject({
    ticket_id: z.uuid(),
    created_at: z.iso.datetime(),
    resolved_at: z.iso.datetime().nullable(),
    reason: CallbackReasonSchema,
    callback_phone: z.string().min(1).nullable(),
    incomplete: z.boolean(),
    order: CallbackTicketOrderSchema.nullable(),
    draft: CallbackDraftSchema.nullable(),
  })
  .refine((ticket) => ticket.order === null || ticket.draft === null);
export type CallbackTicketView = z.infer<typeof CallbackTicketViewSchema>;

// `GET /api/callback-tickets`: die neuesten offenen, der am laengsten wartende zuerst; `open_more` zaehlt aeltere, die der
// Deckel abschnitt. Dazu
// die zuletzt erledigten, neueste zuerst, damit ein Fehltipp auffaellt.
export const CallbackTicketListSchema = z.strictObject({
  open: z.array(CallbackTicketViewSchema),
  open_more: z.number().int().min(0),
  resolved: z.array(CallbackTicketViewSchema),
  checked_at: z.iso.datetime(),
});
export type CallbackTicketList = z.infer<typeof CallbackTicketListSchema>;

// `POST /api/callback-tickets/:id/resolve`: nichts zu sagen, wer erledigt, weiss die Sitzung. `changed: false`: schon erledigt.
export const ResolveCallbackTicketBodySchema = z.strictObject({});
export const ResolveCallbackTicketResponseSchema = z.strictObject({
  ok: z.literal(true),
  changed: z.boolean(),
});
export type ResolveCallbackTicketResponse = z.infer<typeof ResolveCallbackTicketResponseSchema>;
