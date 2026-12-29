import { z } from 'zod';
import { ActorSchema } from './actor.js';
import {
  ComboRejectionSchema,
  CreateOrderDeliveryInputSchema,
  CreateOrderErrSchema,
  CreateOrderPickupInputSchema,
  CreateOrderResultSchema,
  CreateOrderTakeawayInputSchema,
  refinePersonExceptions,
} from './create-order.js';
import { NonNegativeCentsSchema } from './money.js';
import {
  PromisedMinutesSchema,
  refineQuoteCombos,
  SavedQuoteCombosSchema,
  SavedQuoteLineSchema,
} from './order-checks.js';
import { refineOneTime } from './order-time.js';
import { ChannelSchema, OrderTypeSchema } from './order-type.js';
import { RememberCustomerConsentSchema } from './consent.js';

// Angebot mit Nummer (ADR 0070): Ein Gespraech legt einen Entwurf ab, der Server rechnet ihn mit derselben Rechnung
// wie `createOrder` und gibt eine Nummer zurueck; angelegt wird spaeter nur ueber diese Nummer. Der Entwurf traegt Name,
// Adresse und Rufnummer (Klasse a) und bleibt in der Tabelle; kein Ergebnis gibt ihn hinaus.

// Nummer und Gespraech kommen als uuid in jeder Schreibweise und verlassen das Schema klein: Der Schluessel
// `quote:<Nummer>` und jeder Vergleich als Text sehen so fuer dieselbe uuid denselben Wert.
const LowerUuidSchema = z.uuid().transform((value) => value.toLowerCase());

// Die Gespraechs-Kennung ist intern und zufaellig, nie die Rufnummer des Anrufers.
export const ConversationRefSchema = LowerUuidSchema;
export type ConversationRef = z.infer<typeof ConversationRefSchema>;

// Ein Angebot gilt hoechstens zehn Minuten ab dem Ablegen (ADR 0070 Punkt 2).
export const ORDER_QUOTE_VALIDITY_SECONDS = 600;

// Die Anlage aus einem Angebot legt unter `quote:<Nummer>` an; kein Kanal darf den Praefix sonst nutzen.
export const ORDER_QUOTE_KEY_PREFIX = 'quote:';

// Der Praefix gehoert der Anlage aus einem Angebot, in jeder Schreibweise: Sonst belegte ein Kanal den Schluessel, und
// eine spaetere Anlage aus dem Angebot gaebe dessen Bestellung als ihre eigene zurueck.
export function isOrderQuoteKey(key: string): boolean {
  return key.slice(0, ORDER_QUOTE_KEY_PREFIX.length).toLowerCase() === ORDER_QUOTE_KEY_PREFIX;
}

// Der Entwurf hat die Form der `createOrder`-Eingabe ohne das, was nie der Entwurf bestimmt: wer handelt, ueber welchen
// Kanal, unter welchem Schluessel, mit welcher erwarteten Summe und ob quittiert ist — quittiert wird nur von der
// Annahme (ADR 0010). Eine Definition, aus den Objekten von `createOrder` abgeleitet; die Akteur-Regel prueft das
// Ablegen mit dem Akteur.
const DRAFT_OMIT = {
  actor: true,
  channel: true,
  idempotency_key: true,
  expected_total_cents: true,
  acknowledged: true,
  remember_customer_question_version: true,
  keep_known_address: true,
} as const;

export const SavedQuoteDraftSchema = z
  .discriminatedUnion('order_type', [
    CreateOrderPickupInputSchema.omit(DRAFT_OMIT),
    CreateOrderTakeawayInputSchema.omit(DRAFT_OMIT),
    CreateOrderDeliveryInputSchema.omit(DRAFT_OMIT).extend({
      // Die Adresse hat der Server nachgeschlagen, der Anrufer hat sie nicht genannt: Vorgelesen wird dann nur die
      // Strasse. Bleibt am Angebot und erreicht die Bestellung nie.
      delivery_address_remembered: z.literal(true).optional(),
    }),
  ])
  .superRefine((draft, ctx) => {
    refineOneTime(draft, ctx);
  });
export type SavedQuoteDraft = z.infer<typeof SavedQuoteDraftSchema>;

// Die Summe, die Nummer und die Frist bestimmt der Server, nie der Aufrufer.
export const SaveOrderQuoteInputSchema = z
  .object({
    conversation_ref: ConversationRefSchema,
    actor: ActorSchema,
    draft: SavedQuoteDraftSchema,
  })
  .strict()
  .superRefine((input, ctx) => {
    // Zod 4 ruft die Verfeinerung auch bei einem schon gescheiterten Entwurf auf; dann gibt es dort bereits einen Fehler.
    const draft = SavedQuoteDraftSchema.safeParse(input.draft);
    if (!draft.success) return;
    refinePersonExceptions(draft.data, input.actor, ctx, ['draft']);
  });
export type SaveOrderQuoteInput = z.infer<typeof SaveOrderQuoteInputSchema>;

const SavedQuoteTotalsShape = {
  ok: z.literal(true),
  quote_id: z.uuid(),
  expires_at: z.iso.datetime(),
  // Je Position mit den Namen der gewaehlten Optionen: Ein Kanal, der das Angebot vorliest, nennt sie mit.
  lines: z.array(SavedQuoteLineSchema).min(1).readonly(),
  // Die Kombis, mit denen das Angebot rechnet, mit den Stellen ihrer Zeilen; ohne Kombi fehlt das Feld.
  combos: SavedQuoteCombosSchema.optional(),
  subtotal_cents: NonNegativeCentsSchema,
  // Der zahlbare Betrag, den die Anlage aus dem Angebot als erwartete Summe prueft.
  total_cents: NonNegativeCentsSchema,
  // `null` auch bei einer Wunschzeit: Zugesagt ist dann die Uhrzeit.
  promised_minutes: PromisedMinutesSchema,
} as const;

// Ein Gespraech legt hoechstens so viele Angebote ab; danach lehnt das Ablegen ab und uebergibt.
export const MAX_QUOTES_PER_CONVERSATION = 10;

// Liefergebuehr nur bei Lieferung, dort immer; Abholen und Mitnehmen haben keine. Ohne erwartete Summe kann sich beim
// Ablegen keine Summe aendern, `total_changed` gibt es hier nicht. `quote_limit_reached`: Das Gespraech hat schon
// `MAX_QUOTES_PER_CONVERSATION` Angebote abgelegt. `requested_time_too_soon`: Die Wunschzeit liegt vor der ueblichen
// Abhol- oder Lieferzeit. `large_order`: mehr Artikel, als die KI selbst annimmt (FA-01 9b).
export const SaveOrderQuoteResultSchema = z.union([
  z
    .object({
      ...SavedQuoteTotalsShape,
      order_type: OrderTypeSchema.extract(['delivery']),
      delivery_fee_cents: NonNegativeCentsSchema,
    })
    .strict()
    .superRefine(refineQuoteCombos)
    .readonly(),
  z
    .object({
      ...SavedQuoteTotalsShape,
      order_type: OrderTypeSchema.exclude(['delivery']),
      delivery_fee_cents: z.null(),
    })
    .strict()
    .superRefine(refineQuoteCombos)
    .readonly(),
  CreateOrderErrSchema,
  ComboRejectionSchema,
  z
    .object({
      ok: z.literal(false),
      error: z.enum(['quote_limit_reached', 'requested_time_too_soon', 'large_order']),
    })
    .strict()
    .readonly(),
]);
export type SaveOrderQuoteResult = z.infer<typeof SaveOrderQuoteResultSchema>;

// Angelegt wird nur ueber die Nummer; Akteur und Kanal setzt der Aufrufer, nie der Entwurf. `remember_customer`: die
// Antwort auf „Adresse merken?", wenn nach dem Vorlesen gefragt wurde (ADR 0066); fehlt sie, wurde nicht gefragt.
// `keep_known_address`: wie bei `createOrder`.
export const CreateOrderFromQuoteInputSchema = z
  .object({
    quote_id: LowerUuidSchema,
    conversation_ref: ConversationRefSchema,
    actor: ActorSchema,
    channel: ChannelSchema,
    remember_customer: RememberCustomerConsentSchema.optional(),
    keep_known_address: CreateOrderDeliveryInputSchema.shape.keep_known_address,
  })
  .strict();
export type CreateOrderFromQuoteInput = z.infer<typeof CreateOrderFromQuoteInputSchema>;

// Ein Angebot eines Gespraechs nachschlagen: Nummer und Gespraech wie beim Anlegen, in jeder Schreibweise. Der
// Eingabetyp ist die Form vor der Pruefung (`z.input`), weil der Aufrufer ungepruefte Werte hereinreicht.
export const QuoteOfConversationInputSchema = CreateOrderFromQuoteInputSchema.pick({
  quote_id: true,
  conversation_ref: true,
});
export type QuoteOfConversationInput = z.input<typeof QuoteOfConversationInputSchema>;

// `quote_unknown` gilt auch fuer ein Angebot eines anderen Restaurants oder Gespraechs: Die Ablehnung verraet nie, wo
// oder mit welcher Summe es ein Angebot gibt.
export const OrderQuoteErrorSchema = z.enum(['quote_unknown', 'quote_superseded', 'quote_expired']);
export type OrderQuoteError = z.infer<typeof OrderQuoteErrorSchema>;

export const CreateOrderFromQuoteResultSchema = z.union([
  ...CreateOrderResultSchema.options,
  z
    .object({ ok: z.literal(false), error: OrderQuoteErrorSchema })
    .strict()
    .readonly(),
  // Der Inhaber hat die Grenze gesenkt, seit das Angebot abgelegt wurde.
  z
    .object({ ok: z.literal(false), error: z.literal('large_order') })
    .strict()
    .readonly(),
]);
export type CreateOrderFromQuoteResult = z.infer<typeof CreateOrderFromQuoteResultSchema>;

// Ende des Gespraechs: dessen Angebote werden sofort geloescht (ADR 0070, Abschnitt „Loeschweg“).
export const DiscardConversationQuotesInputSchema = z
  .object({ conversation_ref: ConversationRefSchema })
  .strict();
export type DiscardConversationQuotesInput = z.infer<typeof DiscardConversationQuotesInputSchema>;

export const DiscardConversationQuotesResultSchema = z.union([
  z
    .object({ ok: z.literal(true), discarded: z.number().int().nonnegative() })
    .strict()
    .readonly(),
  z
    .object({ ok: z.literal(false), error: z.literal('invalid_input') })
    .strict()
    .readonly(),
]);
export type DiscardConversationQuotesResult = z.infer<typeof DiscardConversationQuotesResultSchema>;

// Alle noch gueltigen Angebote eines Gespraechs ungueltig machen, ohne ein neues abzulegen.
export const SupersedeConversationQuotesInputSchema = z
  .object({ conversation_ref: ConversationRefSchema })
  .strict();
export type SupersedeConversationQuotesInput = z.infer<
  typeof SupersedeConversationQuotesInputSchema
>;

export const SupersedeConversationQuotesResultSchema = z.union([
  z
    .object({ ok: z.literal(true), superseded: z.number().int().nonnegative() })
    .strict()
    .readonly(),
  z
    .object({ ok: z.literal(false), error: z.literal('invalid_input') })
    .strict()
    .readonly(),
]);
export type SupersedeConversationQuotesResult = z.infer<
  typeof SupersedeConversationQuotesResultSchema
>;
