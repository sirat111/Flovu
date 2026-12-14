import { z } from 'zod';
import { actorKindOf, ActorSchema } from './actor.js';
import {
  ContactNameSchema,
  CreateOrderItemSchema,
  MAX_CONTACT_PHONE_LENGTH,
  MAX_ORDER_POSITIONS,
} from './create-order.js';
import { DeliveryAddressSchema } from './delivery-address.js';
import { OrderTypeSchema } from './order-type.js';
import { ConversationRefSchema } from './saved-quote.js';
import { phoneKeyOf, type PhoneKeyRule } from './phone-key.js';
import { singleLineText } from './street.js';

// Rueckruf-Zettel (ADR 0074): Ein Gespraech kommt nicht weiter, und ein Mensch soll zurueckrufen. Der Zettel ist keine
// Bestellung und kein Beleg; er traegt Rufnummer, Name und Adresse (Klasse a) und bleibt offen, bis ein Mensch ihn
// erledigt. Kanalneutral: Der Kern kennt nur das Gespraech, nie den Anbieter (Regel 3).

// Warum uebergeben wird, aus fester Liste (FA-03). Nie Freitext: Ein freies Anliegen koennte Gesundheitsangaben tragen.
export const CALLBACK_REASONS = [
  'asked_for_human',
  'discount',
  'change_or_cancel',
  'complaint',
  'order_status',
  'allergy',
  'area_exception',
  'minimum_exception',
  'not_understood',
  'language',
  'large_order',
  'technical',
  'preorder_too_far',
  'other',
] as const;
export const CallbackReasonSchema = z.enum(CALLBACK_REASONS);
export type CallbackReason = z.infer<typeof CallbackReasonSchema>;

// Das bisher Aufgenommene: Positionen nur als Kennungen, ohne Notiz, ohne Betrag, ohne Rufnummer (die steht am Zettel
// selbst). Jedes Feld darf fehlen. `delivery_address_remembered`: Die Adresse hat der Server nachgeschlagen, der Anrufer
// hat sie nicht genannt; wer zurueckruft, fragt sie ab und liest sie nicht vor (E25).
export const CallbackDraftItemSchema = CreateOrderItemSchema.omit({ note: true }).strict();
export type CallbackDraftItem = z.infer<typeof CallbackDraftItemSchema>;
export const CallbackDraftAddressSchema = DeliveryAddressSchema.partial().strict();
export const CallbackDraftSchema = z
  .object({
    order_type: OrderTypeSchema.optional(),
    items: z.array(CallbackDraftItemSchema).max(MAX_ORDER_POSITIONS).readonly().optional(),
    contact_name: ContactNameSchema.optional(),
    delivery_address: CallbackDraftAddressSchema.optional(),
    delivery_address_remembered: z.literal(true).optional(),
  })
  .strict();
export type CallbackDraft = z.infer<typeof CallbackDraftSchema>;

// Frist eines Rueckruf-Zettels (ADR 0074 B1), vorlaeufig bis zur Antwort des Anwalts (Q10) und fuer jedes Restaurant
// gleich: So bleibt ein Fehltipp auf „erledigt" noch klaerbar, und ein vergessener Zettel bleibt nicht ewig.
export const CALLBACK_TICKET_DAYS_AFTER_RESOLVED = 7;
export const CALLBACK_TICKET_DAYS_AFTER_OPENED = 30;

export const CallbackPhoneSchema = singleLineText(MAX_CONTACT_PHONE_LENGTH);

const DIALABLE_PHONE = /^\+?[0-9 ()/.-]+$/;
// Eine Uhrzeit oder Zeitspanne hinter der Nummer („… 18.30“, „… 18-20“).
const TRAILING_TIME = /\s[0-9]{1,2}[.-][0-9]{1,2}$/;
const MIN_DIALABLE_DIGITS = 6;
const MAX_DIALABLE_DIGITS = 17;

// Der Suchschluessel einer Nummer, die ein Mensch waehlen kann, sonst `null`. Ein Wort darin ist Freitext (es koennte
// eine Gesundheitsangabe sein), und eine Uhrzeit dahinter verfaelschte den Schluessel: Der Loeschweg faende den Zettel
// nicht mehr. 17 Ziffern: die 15 nach E.164 und „00“ davor.
export function dialablePhoneKeyOf(raw: string, rule: PhoneKeyRule = {}): string | null {
  const phone = raw.trim();
  const digits = phone.replace(/[^0-9]/g, '').length;
  if (!DIALABLE_PHONE.test(phone) || TRAILING_TIME.test(phone)) return null;
  if (digits < MIN_DIALABLE_DIGITS || digits > MAX_DIALABLE_DIGITS) return null;
  return phoneKeyOf(phone, rule);
}

// `order_id`: die Bestellung, die dieses Gespraech schon angelegt hat; der Aufrufer kennt sie vom Server, nie aus einer
// Angabe der KI. `incomplete`: Der Aufrufer konnte nicht alles lesen, was der Kanal schickte.
// `callback_phone_fallback`: die genannte Nummer, falls sich die uebermittelte nicht waehlen laesst oder die eigene des
// Restaurants ist (bei einer Rufumleitung kann sie als Anrufer-Nummer ankommen).
export const OpenCallbackTicketInputSchema = z
  .object({
    conversation_ref: ConversationRefSchema,
    reason: CallbackReasonSchema,
    callback_phone: CallbackPhoneSchema.optional(),
    callback_phone_fallback: CallbackPhoneSchema.optional(),
    draft: CallbackDraftSchema.optional(),
    order_id: z.uuid().optional(),
    incomplete: z.boolean().optional(),
  })
  .strict();
export type OpenCallbackTicketInput = z.input<typeof OpenCallbackTicketInputSchema>;

// `created: false`: Das Gespraech hatte schon einen Zettel; er bleibt, wie er ist, nur eine fehlende Rueckrufnummer
// kommt einmal dazu (`number_added`). `resolved`: Ein Mensch hat ihn schon erledigt; auf der offenen Liste steht dieses
// Gespraech dann nicht mehr. `dropped_count`: wie viele Angaben fehlen, weil die Karte eine Kennung nicht kannte (eine Position zaehlt einmal), die Nummer nicht waehlbar oder das
// Angebot nicht lesbar war. Der Zettel traegt dann `incomplete`.
export const OpenCallbackTicketResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      ticket_id: z.uuid(),
      created: z.boolean(),
      has_callback_number: z.boolean(),
      number_added: z.boolean(),
      resolved: z.boolean(),
      dropped_count: z.number().int().nonnegative(),
    })
    .strict()
    .readonly(),
  z
    .object({ ok: z.literal(false), error: z.literal('invalid_input') })
    .strict()
    .readonly(),
]);
export type OpenCallbackTicketResult = z.infer<typeof OpenCallbackTicketResultSchema>;

// Im selben Gespraech ist doch noch eine Bestellung entstanden: Sie kommt auf den Zettel, sein Entwurf geht.
export const AttachOrderToCallbackTicketInputSchema = z
  .object({ conversation_ref: ConversationRefSchema, order_id: z.uuid() })
  .strict();
export type AttachOrderToCallbackTicketInput = z.input<
  typeof AttachOrderToCallbackTicketInputSchema
>;

// Erledigen darf nur ein Mensch, nie die KI, das System oder ein Geraet allein: Ob der Anruf beantwortet wurde, weiss
// sonst niemand.
export const ResolveCallbackTicketInputSchema = z
  .object({
    ticket_id: z.uuid(),
    actor: ActorSchema.refine((actor) => {
      const checked = ActorSchema.safeParse(actor);
      return checked.success && actorKindOf(checked.data) === 'staff';
    }),
  })
  .strict();
export type ResolveCallbackTicketInput = z.input<typeof ResolveCallbackTicketInputSchema>;

// `not_found` gilt auch fuer den Zettel eines anderen Restaurants. `changed: false`: schon erledigt.
export const ResolveCallbackTicketResultSchema = z.union([
  z
    .object({ ok: z.literal(true), changed: z.boolean() })
    .strict()
    .readonly(),
  z
    .object({ ok: z.literal(false), error: z.enum(['not_found', 'invalid_input']) })
    .strict()
    .readonly(),
]);
export type ResolveCallbackTicketResult = z.infer<typeof ResolveCallbackTicketResultSchema>;
