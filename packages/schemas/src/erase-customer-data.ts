import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { MAX_CONTACT_PHONE_LENGTH } from './create-order.js';
import { singleLineText } from './street.js';

// Loeschweg fuer Personendaten (ADR 0066 Abschnitt 4 und Entscheidung vom 2026-11-19): eine Kern-Funktion fuer jede
// harte Loeschung, von Hand ausgeloest wie spaeter vom Frist-Job. Drei Wege: nur den Kundeneintrag zu einer Rufnummer
// (Widerruf; die Bestellungen behalten ihre Daten bis zur Frist), alles zu einer Rufnummer, oder die Kundendaten einer
// Bestellung. Geloescht werden nur Daten der Klasse a (ADR 0016); der Beleg bleibt. Akteur setzt die aufrufende Schicht.
// Der vierte Weg gehoert der Loeschfrist (Abschnitt 6): ein abgelaufener Kundeneintrag ueber seine interne Kennung, ohne
// Umweg ueber die Rufnummer; die Bestellungen behalten ihre Daten bis zu ihrer eigenen Frist. Geloescht wird nur, wenn
// der Ausloeser der Frist vor `expired_before` liegt — auch wenn eine gleichzeitige Bestellung den Eintrag gerade
// aufgefrischt hat. Dieser Weg ist kein Body einer Route.

export const EraseScopeSchema = z.enum([
  'customer_entry',
  'all_by_phone',
  'order',
  'expired_entry',
]);
export type EraseScope = z.infer<typeof EraseScopeSchema>;

// Die Rufnummer in beliebiger Schreibweise; der Kern bildet daraus den Schluessel (`phoneKeyOf`).
const ErasePhoneSchema = singleLineText(MAX_CONTACT_PHONE_LENGTH);

export const EraseCustomerDataInputSchema = z.discriminatedUnion('scope', [
  z
    .object({ scope: z.literal('customer_entry'), phone: ErasePhoneSchema, actor: ActorSchema })
    .strict(),
  z
    .object({ scope: z.literal('all_by_phone'), phone: ErasePhoneSchema, actor: ActorSchema })
    .strict(),
  z.object({ scope: z.literal('order'), order_id: z.uuid(), actor: ActorSchema }).strict(),
  z
    .object({
      scope: z.literal('expired_entry'),
      customer_id: z.uuid(),
      expired_before: z.date(),
      actor: ActorSchema,
    })
    .strict(),
]);
export type EraseCustomerDataInput = z.infer<typeof EraseCustomerDataInputSchema>;

// `not_found`: zu der Eingabe gibt es keine Personendaten (mehr), auch bei einer fremden oder unbekannten Bestellung
// (kein Orakel). `order_open`: eine betroffene Bestellung ist noch nicht beendet; dem Fahrer fehlte sonst die Adresse.
// In beiden Faellen ist nichts geloescht, auch nicht teilweise.
export const EraseCustomerDataErrorSchema = z.enum(['not_found', 'order_open', 'invalid_input']);
export type EraseCustomerDataError = z.infer<typeof EraseCustomerDataErrorSchema>;

const CountSchema = z.number().int().nonnegative();

// Erfolgreich: wie viele Kundeneintraege und wie viele Bestellungen ihre Personendaten verloren haben.
export const EraseCustomerDataResultSchema = z.union([
  z.object({ ok: z.literal(true), customer_entries: CountSchema, orders: CountSchema }).strict(),
  z.object({ ok: z.literal(false), error: EraseCustomerDataErrorSchema }).strict(),
]);
export type EraseCustomerDataResult = z.infer<typeof EraseCustomerDataResultSchema>;

// Was der Loeschweg entfernt, je Eintrag im Loeschregister (ADR 0066 Abschnitt 7). Bekannte Lieferorte kommen mit
// ihrem Loeschweg dazu. Die Datenbank prueft dieselbe Liste (Migration 0048).
export const DeletionTargetKindSchema = z.enum(['customer', 'order_details', 'order_notes']);
export type DeletionTargetKind = z.infer<typeof DeletionTargetKindSchema>;

// Payload von `customer_data.erased`, je Bestellung mit Bestellbezug: nur der Weg und was entfernt wurde, nie ein Wert.
// Lesewege erkennen daran, dass einer Bestellung die Kundendaten fehlen, weil sie geloescht wurden (Q84).
export const CustomerDataErasedPayloadSchema = z
  .object({
    scope: EraseScopeSchema.exclude(['customer_entry', 'expired_entry']),
    erased: z.array(DeletionTargetKindSchema.exclude(['customer'])).min(1),
  })
  .strict();
export type CustomerDataErasedPayload = z.infer<typeof CustomerDataErasedPayloadSchema>;

// Payload von `consent.revoked`: Der Kundeneintrag ist geloescht, die Einwilligung damit widerrufen. Ohne Bestellbezug;
// die interne Kennung des Eintrags bleibt ohne Rueckweg zur Person stehen (ADR 0066 Abschnitt 1).
export const ConsentRevokedPayloadSchema = z
  .object({
    customer_id: z.uuid(),
    scope: EraseScopeSchema.exclude(['order']),
  })
  .strict();
export type ConsentRevokedPayload = z.infer<typeof ConsentRevokedPayloadSchema>;
