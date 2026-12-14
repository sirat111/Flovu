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
// aufgefrischt hat. Dieser Weg ist kein Body einer Route. Der fuenfte ebenso wenig: ein abgelaufener Rueckruf-Zettel ueber
// seine Kennung (ADR 0074), geloescht nur, wenn er vor `resolved_before` erledigt oder vor `opened_before` angelegt wurde.

export const EraseScopeSchema = z.enum([
  'customer_entry',
  'all_by_phone',
  'order',
  'expired_entry',
  'expired_ticket',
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
  z
    .object({
      scope: z.literal('expired_ticket'),
      ticket_id: z.uuid(),
      resolved_before: z.date(),
      opened_before: z.date(),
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

// Erfolgreich: wie viele Kundeneintraege und wie viele Bestellungen ihre Personendaten verloren haben, dazu die
// geloeschten Rueckruf-Zettel (ADR 0074), nur wenn es welche gab.
const ErasedShape = {
  ok: z.literal(true),
  customer_entries: CountSchema,
  orders: CountSchema,
  callback_tickets: CountSchema.min(1).optional(),
} as const;
export const EraseCustomerDataResultSchema = z.union([
  z.object(ErasedShape).strict(),
  z.object({ ok: z.literal(false), error: EraseCustomerDataErrorSchema }).strict(),
]);
export type EraseCustomerDataResult = z.infer<typeof EraseCustomerDataResultSchema>;

// Was der Loeschweg entfernt, je Eintrag im Loeschregister (ADR 0066 Abschnitt 7). Bekannte Lieferorte kommen mit
// ihrem Loeschweg dazu. Die Datenbank prueft dieselbe Liste (Migrationen 0048 und 0063).
export const DeletionTargetKindSchema = z.enum([
  'customer',
  'order_details',
  'order_notes',
  'callback_ticket',
]);
export type DeletionTargetKind = z.infer<typeof DeletionTargetKindSchema>;

// Was der Loeschweg je Bestellung entfernt und im Ereignis nennt. Kundeneintrag und Rueckruf-Zettel stehen nur im
// Register: Kein Leseweg einer Bestellung fragt nach ihnen.
export const ErasedOrderPartSchema = DeletionTargetKindSchema.exclude([
  'customer',
  'callback_ticket',
]);
export type ErasedOrderPart = z.infer<typeof ErasedOrderPartSchema>;

// Payload von `customer_data.erased`, je Bestellung mit Bestellbezug: nur der Weg und was entfernt wurde, nie ein Wert.
// Lesewege erkennen daran, dass einer Bestellung die Kundendaten fehlen, weil sie geloescht wurden (Q84).
// Nachholen einer Loeschung aus dem Loeschregister nach einem Rueckspielen (ADR 0066 Abschnitt 7): eigener Weg in den
// Ereignissen, denn welcher der drei Wege damals geloescht hat, steht nicht im Register.
export const REGISTER_REPLAY_SCOPE = 'register_replay';

// Zusammenfuehren nach dem Setzen der Ortsvorwahl (E16, ADR 0066 Nachtrag 2026-12-11): Fallen zwei Kundeneintraege auf
// denselben Schluessel, bleibt der mit der juengeren Einwilligung; der aeltere wird ueber den Loeschweg entfernt und
// steht mit diesem Weg in `consent.revoked`.
export const AREA_CODE_MERGE_SCOPE = 'area_code_merge';

export const CustomerDataErasedPayloadSchema = z
  .object({
    scope: z.enum([
      ...EraseScopeSchema.exclude(['customer_entry', 'expired_entry', 'expired_ticket']).options,
      REGISTER_REPLAY_SCOPE,
    ]),
    erased: z.array(ErasedOrderPartSchema).min(1),
  })
  .strict();
export type CustomerDataErasedPayload = z.infer<typeof CustomerDataErasedPayloadSchema>;

// Payload von `consent.revoked`: Der Kundeneintrag ist geloescht, die Einwilligung damit widerrufen. Ohne Bestellbezug;
// die interne Kennung des Eintrags bleibt ohne Rueckweg zur Person stehen (ADR 0066 Abschnitt 1).
export const ConsentRevokedPayloadSchema = z
  .object({
    customer_id: z.uuid(),
    scope: z.enum([
      ...EraseScopeSchema.exclude(['order', 'expired_ticket']).options,
      REGISTER_REPLAY_SCOPE,
      AREA_CODE_MERGE_SCOPE,
    ]),
  })
  .strict();
export type ConsentRevokedPayload = z.infer<typeof ConsentRevokedPayloadSchema>;

// Ein Eintrag des Loeschregisters, wie ihn der Sicherungs-Container nach einem Rueckspielen vom zweiten Ort holt und
// oeffnet (ADR 0066 Abschnitt 7): eine Zeile JSON je Eintrag, nur interne Kennungen. `seq` ist die laufende Nummer aus
// `deletion_log` als Text (bigint). Der Sicherungs-Container laedt kein Repo-Paket (ADR 0062 D4) und prueft dieselbe
// Form mit eigener Regel in `apps/backup/src/register/entry.ts`; die gemeinsame Beispielzeile in
// `apps/backup/test/__fixtures__/register-entry.jsonl` halten beide Seiten gegen ihre Pruefung.
export const DeletionRegisterEntrySchema = z
  .object({
    seq: z.string().regex(/^[1-9]\d{0,18}$/),
    tenant_id: z.uuid(),
    target_kind: DeletionTargetKindSchema,
    target_id: z.uuid(),
    occurred_at: z.iso.datetime(),
  })
  .strict();
export type DeletionRegisterEntry = z.infer<typeof DeletionRegisterEntrySchema>;

// Hoechstens so viele Ziele je Aufruf: Der Betreiber-Befehl teilt die Liste eines Restaurants in Stuecke dieser Groesse.
export const MAX_REPLAY_TARGETS = 500;

// Nachholen je Ziel-ID im Restaurant der Transaktion: Was es im zurueckgespielten Stand noch gibt, wird geloescht, was
// fehlt, uebersprungen. Ohne Pruefung auf offene Bestellungen: Die Loeschung hat schon einmal stattgefunden, damals war
// die Bestellung beendet.
export const ReplayErasuresInputSchema = z
  .object({
    targets: z
      .array(z.object({ target_kind: DeletionTargetKindSchema, target_id: z.uuid() }).strict())
      .min(1)
      .max(MAX_REPLAY_TARGETS),
    actor: ActorSchema,
  })
  .strict();
export type ReplayErasuresInput = z.infer<typeof ReplayErasuresInputSchema>;

export const ReplayErasuresResultSchema = z.union([
  z.object(ErasedShape).strict(),
  z.object({ ok: z.literal(false), error: z.literal('invalid_input') }).strict(),
]);
export type ReplayErasuresResult = z.infer<typeof ReplayErasuresResultSchema>;
