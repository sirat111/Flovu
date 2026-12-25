import {
  REMEMBER_CUSTOMER_PHONE_QUESTION_VERSION,
  type RememberCustomerConsent,
} from './consent.js';
import { z } from 'zod';
import {
  CreateOrderErrorSchema,
  CreateOrderItemSchema,
  ItemIndexSchema,
  MAX_CHOICE_GROUPS,
  MAX_CONTACT_NAME_LENGTH,
  MAX_CONTACT_PHONE_LENGTH,
  MAX_ORDER_POSITIONS,
  MAX_POSITION_OPTIONS,
  MAX_POSITION_REMOVALS,
  orderPositionsSchema,
} from './create-order.js';
import { DeliveryAddressSchema, DeliveryAddressWithGapsSchema } from './delivery-address.js';
import { NonNegativeCentsSchema, PositiveCentsSchema } from './money.js';
import { MAX_COMBO_PIECES } from './offer-combo.js';
import { TimeOfDaySchema } from './opening-hours.js';
import { OrderTypeSchema } from './order-type.js';
import { TimeZoneSchema } from './tenant.js';
import { normalizeSearchText } from './search-normalize.js';
import { NO_CONTROL_OR_FORMAT_CHARS, singleLineText } from './street.js';
import { RememberedCustomerSchema } from './http/customer-reads.js';
import { DeliveryPlaceSchema } from './http/delivery-reads.js';
import { MAX_MENU_QUERY_LENGTH } from './http/menu-reads.js';
import {
  DeliveryTermsSchema,
  OrderLinesErrorSchema,
  OrderPreviewErrorSchema,
  QuoteDeliveryDraftSchema,
  QuotePickupDraftSchema,
  QuoteTakeawayDraftSchema,
} from './http/order-preview.js';
import { StoredIdSchema, type FieldIssue } from './http/read-shared.js';

// Pruef-Funktionen, die eine KI waehrend eines Gespraechs aufrufen darf: Artikel, Rechnung, Adresse, Oeffnung und
// gemerkter Kunde. Sie lesen nur, ausser `quote_order`: Es legt ein Angebot ab und macht aeltere Angebote des
// Gespraechs ungueltig (ADR 0070). Die Argumente sind Ausgabe eines Sprachmodells und damit Benutzereingabe: strikt
// geprueft, ohne alles, was der Server setzt (Rufnummer des Anrufers, Uhr, Akteur, Handsumme). Die Ergebnisse sind
// kanalneutral: nur Codes, IDs, Cents und Zeiten, dazu ein `next_step`, was die KI als Naechstes tun soll. Saetze
// formuliert erst der Kanal.

export const ORDER_CHECK_NAMES = [
  'check_menu_item',
  'quote_order',
  'validate_address',
  'get_opening_state',
  'get_customer_by_phone',
] as const;
export const OrderCheckNameSchema = z.enum(ORDER_CHECK_NAMES);
export type OrderCheckName = z.infer<typeof OrderCheckNameSchema>;

// Alle Funktionen, die eine KI waehrend eines Gespraechs aufrufen darf: die Pruef-Funktionen, `create_order`, das nach
// dem Ja aus einem Angebot eine Bestellung anlegt (ADR 0070 Punkt 3), und `escalate_to_human`, das vor der Uebergabe
// einen Rueckruf-Zettel anlegt (ADR 0074). Getrennt von `ORDER_CHECK_NAMES`, weil die Vorlage v1 bei Retell
// `create_order` noch nicht kennt.
export const VOICE_FUNCTION_NAMES = [
  ...ORDER_CHECK_NAMES,
  'create_order',
  'escalate_to_human',
] as const;
export const VoiceFunctionNameSchema = z.enum(VOICE_FUNCTION_NAMES);
export type VoiceFunctionName = z.infer<typeof VoiceFunctionNameSchema>;

// Was die KI als Naechstes tun soll, ohne Satz. Anweisungen an die KI stehen nur hier; `say` ist immer ein Satz an
// den Anrufer. `retry_call`: den eigenen Aufruf berichtigen und wiederholen; bei `check_menu_item` und `validate_address`
// kommt es nie zweimal hintereinander, sonst begrenzt es der Ablauf der Vorlage.
export const NextStepSchema = z.enum([
  'proceed',
  'retry_call',
  'ask_size',
  'ask_choice',
  // Ein Extra oder eine Zutat, die weg soll, ist unklar: unter den Kandidaten waehlen lassen.
  'ask_extra',
  'ask_which_item',
  'ask_postal_code',
  'ask_district',
  'ask_name',
  'ask_street',
  // Ohne uebermittelte Nummer: nach einer Rufnummer fragen.
  'ask_phone',
  // Die Bestellung waere als Kombi guenstiger: den Hinweis sagen und fragen, ob der Gast das Angebot nimmt.
  'offer_combo',
  'offer_alternative',
  'inform_closed',
  // Der Preis hat sich seit dem Vorlesen geaendert: die neue Zusammenfassung vorlesen und neu bestaetigen lassen.
  'requote',
  'hand_to_human',
]);
export type NextStep = z.infer<typeof NextStepSchema>;

// --- Argumente --------------------------------------------------------------------------------------

// Dieselbe Laenge wie die Artikelsuche der Annahme.
export const MAX_SIZE_QUERY_LENGTH = 50;

// Ein Gericht wird nur beim ersten Aufruf ueber seinen Namen zugeordnet (`query`); die Antwort auf eine Rueckfrage kommt
// als ID aus deren Liste (`item_id`) und wird ohne Namen aufgeloest. Die Groesse ordnet immer der Server aus den Worten
// des Gastes zu (`size`), auch nach der Rueckfrage nach der Groesse, dann mit `item_id`. Das Schema nimmt jede
// `variant_id` an; dass die KI sie nur aus einer frueheren Antwort nimmt, wenn sie ein bestaetigtes Gericht mit gleicher
// Groesse neu prueft, verlangt nur der Prompt. Ob sie zum Gericht gehoert, prueft der Kern. Mindestens eines von `query`
// und `item_id`. Schickt die KI Name und Kennung zugleich, entscheidet der Kern: Es gelten die Worte des Gastes, sobald
// sie sicher etwas anderes nennen als die Kennung; bei der Groesse immer.
//
// Extras und Zutaten, die weg sollen, kommen als gesprochene Namen (`extras`, `without`) und als IDs aus einer
// Rueckfrage (`option_ids`, `removed_ingredient_ids`). Beides zusammen wird vereinigt, nicht gegeneinander
// abgewogen: Ein Name kann mehrere Teile meinen, eine ID genau einen. Zusammen nie mehr als eine Position tragen darf.
// Derselbe Name zweimal fiele still auf ein Teil zusammen: Die KI berichtigt den Aufruf.
const SpokenPartSchema = singleLineText(MAX_SIZE_QUERY_LENGTH);
const spokenParts = (max: number) =>
  z
    .array(SpokenPartSchema)
    .max(max)
    .readonly()
    // Gleich ist, was die Suche gleich liest; verschiedene Schreibweisen, die dasselbe Teil treffen („Zwiebel“,
    // „Zwiebeln“), legt der Kern zusammen.
    .refine((names) => new Set(names.map(normalizeSearchText)).size === names.length, {
      message: 'name said twice',
    })
    .optional();
export const CheckMenuItemArgsSchema = z
  .object({
    query: singleLineText(MAX_MENU_QUERY_LENGTH).optional(),
    item_id: z.uuid().optional(),
    size: singleLineText(MAX_SIZE_QUERY_LENGTH).optional(),
    variant_id: z.uuid().optional(),
    // Antworten auf `choice_needed`, wie beim Anlegen: je Wahlgruppe hoechstens eine, ohne Doppel.
    choice_ids: CreateOrderItemSchema.shape.choice_ids,
    extras: spokenParts(MAX_POSITION_OPTIONS),
    without: spokenParts(MAX_POSITION_REMOVALS),
    option_ids: CreateOrderItemSchema.shape.option_ids,
    removed_ingredient_ids: CreateOrderItemSchema.shape.removed_ingredient_ids,
    order_type: OrderTypeSchema.optional(),
  })
  .strict()
  .refine(
    (args) => (args.extras?.length ?? 0) + (args.option_ids?.length ?? 0) <= MAX_POSITION_OPTIONS,
    { message: 'too many extras for one position' },
  )
  .refine(
    (args) =>
      (args.without?.length ?? 0) + (args.removed_ingredient_ids?.length ?? 0) <=
      MAX_POSITION_REMOVALS,
    { message: 'too many removed ingredients for one position' },
  )
  // Mit Pfad, damit die KI weiss, welches Feld sie berichtigen soll.
  .refine((args) => args.query !== undefined || args.item_id !== undefined, {
    message: 'one of query and item_id',
    path: ['query'],
  });
export type CheckMenuItemArgs = z.infer<typeof CheckMenuItemArgsSchema>;

// Aus dem Entwurf der Rechnung abgeleitet: Positionen nur als IDs. Ohne Handsumme (die darf nur eine Person setzen,
// ADR 0048), ohne Positionen einer Kombi (die ordnet der Server zu, ADR 0065) und ohne Wunschzeit (Vorbestellung gehoert
// nicht zum ersten Gespraechsumfang). Das Ablegen eines Angebots (ADR 0070) braucht dazu den Namen und bei Lieferung die
// volle Adresse; nie eine Summe oder eine Kennung des Servers. Die Rufnummer setzt der Server; nur wenn keine
// uebermittelt ist, zaehlt die genannte (`contact_phone`).
const PERSON_ONLY = { manual_total_cents: true, combos: true, requested_time: true } as const;
// Wahlen, Extras und Zutaten, die weg sollen, kommen als ID aus `check_menu_item` (Treffer oder Rueckfrage) bzw.
// `ask_choice`. Einen Freitext gibt es nur einmal je Bestellung (`SpokenNoteSchema`), nie an der Position.
const NOT_OFFERED_YET = { note: true } as const;
const VoicePositionsSchema = orderPositionsSchema(
  CreateOrderItemSchema.omit(NOT_OFFERED_YET).strict(),
);
// Der Name, wie die KI ihn verstanden hat. Leer oder nur ein Punkt ist kein Fehler der KI, sondern eine Rueckfrage an
// den Anrufer: Der Handler bereinigt ihn und fragt nach, statt den Aufruf abzulehnen. Steuer- und unsichtbare Zeichen
// scheitern hier schon.
const SpokenNameSchema = z.string().max(MAX_CONTACT_NAME_LENGTH).regex(NO_CONTROL_OR_FORMAT_CHARS);
// Ein Hinweis des Gastes, der nichts kostet („bitte beim Nachbarn klingeln“): die Notiz der Bestellung, die auf dem Bon
// steht. Kuerzer als die Notiz der Annahme, weil der Gast sie in der Zusammenfassung ganz hoert.
export const MAX_SPOKEN_NOTE_LENGTH = 140;
const SpokenNoteSchema = singleLineText(MAX_SPOKEN_NOTE_LENGTH);
// Die Rufnummer, wie die KI sie verstanden hat. Ob sie waehlbar ist, prueft der Handler und fragt nach, statt den Aufruf
// abzulehnen.
const SpokenPhoneSchema = z
  .string()
  .max(MAX_CONTACT_PHONE_LENGTH)
  .regex(NO_CONTROL_OR_FORMAT_CHARS);
// Die volle Lieferadresse; fehlt Strasse oder Hausnummer, fragt der Handler danach.
const VoiceAddressSchema = DeliveryAddressWithGapsSchema;
// Hoechstens so viele Kombis nennt ein Aufruf.
export const MAX_WISHED_COMBOS = 10;
// Eine Kombi, die der Gast will: nur das Angebot, ein Eintrag je Stueck der Kombi. Welche Positionen dazugehoeren und was
// das kostet, bestimmt der Server; eine Stelle oder ein Betrag dazu ist ein Fehler der KI.
const WishedComboSchema = z.object({ offer_id: z.uuid() }).strict();
// Die Antwort des Gastes auf den Kombi-Hinweis. Welche Kombi der Hinweis meinte, weiss der Server. Fehlt das Feld, gab es
// in diesem Gespraech noch keinen.
export const ComboAnswerSchema = z.enum(['ja', 'nein']);
export type ComboAnswer = z.infer<typeof ComboAnswerSchema>;
const VOICE_FIELDS = {
  items: VoicePositionsSchema,
  contact_name: SpokenNameSchema.optional(),
  contact_phone: SpokenPhoneSchema.optional(),
  note: SpokenNoteSchema.optional(),
  combos: z.array(WishedComboSchema).max(MAX_WISHED_COMBOS).readonly().optional(),
  combo_answer: ComboAnswerSchema.optional(),
};
// `use_remembered_address`: Der Gast will wieder an die gemerkte Adresse beliefert werden. Die KI kennt sie nicht; der
// Server schlaegt sie zur uebermittelten Nummer nach. Eine genannte Adresse geht vor.
export const QuoteOrderArgsSchema = z.discriminatedUnion('order_type', [
  QuotePickupDraftSchema.omit(PERSON_ONLY).extend(VOICE_FIELDS).strict(),
  QuoteTakeawayDraftSchema.omit(PERSON_ONLY).extend(VOICE_FIELDS).strict(),
  QuoteDeliveryDraftSchema.omit(PERSON_ONLY)
    .extend({
      ...VOICE_FIELDS,
      delivery_address: VoiceAddressSchema.optional(),
      use_remembered_address: z.enum(['ja', 'nein']).optional(),
    })
    .strict(),
]);
export type QuoteOrderArgs = z.infer<typeof QuoteOrderArgsSchema>;

// Nach dem Ja nennt die KI nur die Nummer des Angebots (ADR 0070 Punkt 3), in jeder Schreibweise. Summe, Schluessel,
// Gespraech, Akteur, Kanal und Positionen setzt der Server oder stehen im Angebot; ein Feld dafuer ist ein Fehler der KI.
// `remember_customer` und `consent_text_version` sind die Antwort auf „Adresse merken?“ und die Fassung der Frage: hier
// ungeprueft, denn eine unlesbare Antwort kostet nie die Bestellung. Was zaehlt, liest `SpokenConsentSchema`.
export const CreateOrderArgsSchema = z
  .object({
    quote_id: z.uuid(),
    remember_customer: z.unknown().optional(),
    consent_text_version: z.unknown().optional(),
  })
  .strict();
export type CreateOrderArgs = z.infer<typeof CreateOrderArgsSchema>;

// Nur genau „ja“ oder „nein“ auf die Frage, die am Telefon gestellt wird, ist eine Antwort (ADR 0066 Abschnitt 1). Der
// Anbieter liefert eine Zahl aus einer Variable auch als Text.
const PHONE_QUESTION_VERSION = REMEMBER_CUSTOMER_PHONE_QUESTION_VERSION;
export const SpokenConsentSchema = z
  .object({
    remember_customer: z.enum(['ja', 'nein']),
    consent_text_version: z.union([
      z.literal(PHONE_QUESTION_VERSION),
      z.literal(`${PHONE_QUESTION_VERSION}`),
    ]),
  })
  .transform((spoken): RememberCustomerConsent => ({
    answer: spoken.remember_customer === 'ja' ? 'yes' : 'no',
    question_version: PHONE_QUESTION_VERSION,
  }));

// Die Hausnummer wird angenommen, aber nicht geprueft: Ohne Geocoder entscheidet allein PLZ und Ortsteil (Q6).
export const ValidateAddressArgsSchema = DeliveryAddressSchema.pick({
  street: true,
  house_number: true,
  postal_code: true,
  city_district: true,
})
  .partial()
  .strict()
  .refine((args) => args.street !== undefined || args.postal_code !== undefined, {
    message: 'street or postal_code required',
  });
export type ValidateAddressArgs = z.infer<typeof ValidateAddressArgsSchema>;

export const GetOpeningStateArgsSchema = z.object({}).strict();
export type GetOpeningStateArgs = z.infer<typeof GetOpeningStateArgsSchema>;

// Die Rufnummer des Anrufers setzt der Server; ein Feld dafuer in den Argumenten ist ein Fehler. Die Bestellart bleibt
// ungeprueft: Nur genau `delivery` laesst nachschlagen, alles andere (leer, unklar, fehlend) heisst „steht noch nicht
// fest“ und kostet den Anrufer keine Rueckfrage.
export const GetCustomerByPhoneArgsSchema = z
  .object({ order_type: z.unknown().optional() })
  .strict();
export type GetCustomerByPhoneArgs = z.infer<typeof GetCustomerByPhoneArgsSchema>;

// --- Ergebnisse --------------------------------------------------------------------------------------

const Name = z.string().min(1);
const ReopensAt = z.iso.datetime().nullable();

export const MAX_ITEM_CANDIDATES = 5;
// Nach dem Klang nennt eine Rueckfrage weniger: Es sind Vermutungen.
export const MAX_SIMILAR_CANDIDATES = 3;
export const MAX_PLACE_CANDIDATES = 5;
// Mehr Extras oder Zutaten, als die KI am Telefon sinnvoll vorlesen kann, nennt eine Rueckfrage nicht.
export const MAX_EXTRA_CANDIDATES = 5;

const ItemCandidateSchema = z.object({ item_id: StoredIdSchema, name: Name }).strict();
const SizeCandidateSchema = z.object({ variant_id: StoredIdSchema, name: Name }).strict();
const ChoiceGroupCandidateSchema = z
  .object({
    group_id: StoredIdSchema,
    name: Name,
    choices: z
      .array(z.object({ choice_id: StoredIdSchema, name: Name }).strict())
      .min(1)
      .readonly(),
  })
  .strict();

const ExtraCandidateSchema = z.object({ option_id: StoredIdSchema, name: Name }).strict();
const IngredientCandidateSchema = z.object({ ingredient_id: StoredIdSchema, name: Name }).strict();
const OptionIdsSchema = z.array(StoredIdSchema).max(MAX_POSITION_OPTIONS).readonly();
const RemovedIdsSchema = z.array(StoredIdSchema).max(MAX_POSITION_REMOVALS).readonly();

const hasDoubles = (values: readonly string[]): boolean => new Set(values).size !== values.length;

// Eine Rueckfrage zu einem Extra oder einer Zutat nennt das Gericht mit Groesse, Wahlen und, was schon zugeordnet ist: Die KI
// gibt beim naechsten Aufruf diese IDs und die gewaehlte weiter. Die Kandidaten sind eindeutig, auch im Namen (sonst
// liefe die Rueckfrage im Kreis), und keiner ist schon gewaehlt.
function checkQuestion(
  question: {
    readonly option_ids: readonly string[];
    readonly removed_ingredient_ids: readonly string[];
  },
  candidates: readonly { readonly id: string; readonly name: string }[],
  chosen: readonly string[],
  ctx: z.RefinementCtx,
): void {
  const ids = candidates.map((c) => c.id);
  if (hasDoubles(ids))
    ctx.addIssue({ code: 'custom', path: ['candidates'], message: 'candidate listed twice' });
  if (hasDoubles(candidates.map((c) => normalizeSearchText(c.name)))) {
    ctx.addIssue({ code: 'custom', path: ['candidates'], message: 'candidates of the same name' });
  }
  if (ids.some((id) => chosen.includes(id))) {
    ctx.addIssue({ code: 'custom', path: ['candidates'], message: 'candidate chosen already' });
  }
  if (hasDoubles(question.option_ids) || hasDoubles(question.removed_ingredient_ids)) {
    ctx.addIssue({ code: 'custom', path: ['option_ids'], message: 'part listed twice' });
  }
}

// Die Stelle des gesagten Namens in `extras` bzw. `without`, um den es geht. Der Satz spricht den Namen nicht nach
// (Freitext des Gastes); die KI weiss ueber die Stelle, welchen sie ersetzt oder weglaesst.
const spokenIndex = (count: number) =>
  z
    .number()
    .int()
    .min(0)
    .max(count - 1);
const PartKindSchema = z.enum(['extra', 'without']);
// Fuer Ergebnisse, die beide Arten tragen: Bei einem Extra reicht die Stelle nur bis zur Grenze der Extras.
function checkIndexOfPart(
  result: { readonly part: 'extra' | 'without'; readonly spoken_index: number },
  ctx: z.RefinementCtx,
): void {
  if (result.part === 'extra' && result.spoken_index >= MAX_POSITION_OPTIONS) {
    ctx.addIssue({ code: 'custom', path: ['spoken_index'], message: 'beyond the extras' });
  }
}

// So viele Gerichte je Bestandteil einer Kombi nennt die Pruefung hoechstens.
export const MAX_COMBO_PART_NAMES = 10;
// Ein Bestandteil einer Kombi zum Nachfragen: wie viele Stueck und woraus der Gast waehlt, eine Kategorie („Pizza 28 cm“)
// oder einzelne Gerichte. `exceptions`: Gerichte der Kategorie, die nicht dazugehoeren. `more`: Es gibt noch mehr Namen,
// als hier stehen. `included_topping_count`: so viele Belaege je Stueck sind inklusive. Ohne ein Gericht zur Auswahl gibt
// es keinen Bestandteil; die Kombi ist dann nicht bestellbar.
const ComboPartNameSchema = z
  .object({
    quantity: z.number().int().min(1).max(MAX_COMBO_PIECES),
    included_topping_count: z.number().int().nonnegative(),
    choices: z.array(Name).min(1).max(MAX_COMBO_PART_NAMES).readonly(),
    exceptions: z.array(Name).max(MAX_COMBO_PART_NAMES).readonly(),
    more: z.boolean(),
  })
  .strict();

const PartQuestionShape = {
  next_step: z.literal('ask_extra'),
  item_id: StoredIdSchema,
  variant_id: StoredIdSchema,
  item_name: Name,
  choice_ids: z.array(StoredIdSchema).max(MAX_CHOICE_GROUPS).readonly(),
  option_ids: OptionIdsSchema,
  removed_ingredient_ids: RemovedIdsSchema,
} as const;

// `price_cents`: der Preis eines Stuecks, wie ihn die Rechnung fuer genau diese Position nennt (mit Tagespreis, Wahl,
// Aufpreis der Extras und Ausgleich der weggelassenen Zutaten). Die IDs der Extras und Zutaten gibt die KI an
// `quote_order` weiter, die Namen liest der Satz vor.
export const MenuItemCheckSchema = z.discriminatedUnion('outcome', [
  z
    .object({
      outcome: z.literal('found'),
      next_step: z.literal('proceed'),
      item_id: StoredIdSchema,
      variant_id: StoredIdSchema,
      item_name: Name,
      variant_name: Name.nullable(),
      price_cents: NonNegativeCentsSchema,
      option_ids: OptionIdsSchema,
      option_names: z.array(Name).max(MAX_POSITION_OPTIONS).readonly(),
      removed_ingredient_ids: RemovedIdsSchema,
      removed_names: z.array(Name).max(MAX_POSITION_REMOVALS).readonly(),
      // Der Gast wollte von einem Extra mehr, das er schon hat; es bleibt bei einem.
      once_only: z.literal(true).optional(),
    })
    .strict()
    // Je ID genau ein Name, in derselben Reihenfolge; jedes Teil hoechstens einmal.
    .superRefine((found, ctx) => {
      if (found.option_ids.length !== found.option_names.length || hasDoubles(found.option_ids)) {
        ctx.addIssue({ code: 'custom', path: ['option_names'], message: 'one name per extra' });
      }
      if (
        found.removed_ingredient_ids.length !== found.removed_names.length ||
        hasDoubles(found.removed_ingredient_ids)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['removed_names'],
          message: 'one name per ingredient',
        });
      }
    }),
  z
    .object({
      outcome: z.literal('extra_unknown'),
      ...PartQuestionShape,
      spoken_index: spokenIndex(MAX_POSITION_OPTIONS),
      candidates: z.array(ExtraCandidateSchema).min(1).max(MAX_EXTRA_CANDIDATES).readonly(),
      // Der Gast wollte mehr davon („doppelt Salami“); ein Extra gibt es je Gericht nur einmal.
      once_only: z.literal(true).optional(),
    })
    .strict()
    .superRefine((question, ctx) => {
      const candidates = question.candidates.map((c) => ({ id: c.option_id, name: c.name }));
      checkQuestion(question, candidates, question.option_ids, ctx);
    }),
  z
    .object({
      outcome: z.literal('without_unknown'),
      ...PartQuestionShape,
      spoken_index: spokenIndex(MAX_POSITION_REMOVALS),
      candidates: z.array(IngredientCandidateSchema).min(1).max(MAX_EXTRA_CANDIDATES).readonly(),
    })
    .strict()
    .superRefine((question, ctx) => {
      const candidates = question.candidates.map((c) => ({ id: c.ingredient_id, name: c.name }));
      checkQuestion(question, candidates, question.removed_ingredient_ids, ctx);
    }),
  // Mehrere Extras bzw. Zutaten tragen den genannten Namen: Eine Rueckfrage liefe im Kreis.
  z
    .object({
      outcome: z.literal('part_indistinguishable'),
      next_step: z.literal('hand_to_human'),
      part: PartKindSchema,
      spoken_index: spokenIndex(MAX_POSITION_REMOVALS),
    })
    .strict()
    .superRefine(checkIndexOfPart),
  // Kein Extra bzw. keine Zutat des Gerichts passt zum Namen (bei Extras: und es sind zu viele, um alle vorzulesen):
  // nie raten.
  z
    .object({
      outcome: z.literal('part_not_offered'),
      next_step: z.literal('offer_alternative'),
      part: PartKindSchema,
      item_id: StoredIdSchema,
      item_name: Name,
      spoken_index: spokenIndex(MAX_POSITION_REMOVALS),
      // Was schon zugeordnet ist, wie bei einer Rueckfrage: Die KI laesst nur den einen Namen weg und gibt das uebrige
      // wieder mit.
      choice_ids: PartQuestionShape.choice_ids,
      option_ids: OptionIdsSchema,
      removed_ingredient_ids: RemovedIdsSchema,
    })
    .strict()
    .superRefine(checkIndexOfPart),
  // Ein Extra hat fuer die gewaehlte Groesse keinen Aufpreis (Fehlpflege): nie still 0 EUR.
  z.object({ outcome: z.literal('price_missing'), next_step: z.literal('hand_to_human') }).strict(),
  // Eine Kombi der Karte, die heute und fuer die Bestellart gilt: mit welchen Bestandteilen, ohne Preis. Die KI prueft
  // jeden Bestandteil wie ein Gericht und nennt beim Angebot nur die `offer_id`.
  z
    .object({
      outcome: z.literal('combo_found'),
      next_step: z.literal('proceed'),
      offer_id: StoredIdSchema,
      name: Name,
      parts: z.array(ComboPartNameSchema).min(1).max(MAX_COMBO_PIECES).readonly(),
    })
    .strict(),
  // Der Name passt auf mehrere Kombis; die KI fragt und prueft dann den vollen Namen.
  z
    .object({
      outcome: z.literal('combo_ambiguous'),
      next_step: z.literal('ask_which_item'),
      names: z.array(Name).min(2).max(MAX_ITEM_CANDIDATES).readonly(),
    })
    .strict(),
  // Die Kombi gibt es, sie gilt aber heute oder fuer die Bestellart nicht.
  z
    .object({
      outcome: z.literal('combo_unavailable'),
      next_step: z.literal('offer_alternative'),
      name: Name,
    })
    .strict(),
  z
    .object({
      outcome: z.literal('ambiguous'),
      next_step: z.literal('ask_which_item'),
      candidates: z.array(ItemCandidateSchema).min(2).max(MAX_ITEM_CANDIDATES).readonly(),
    })
    .strict(),
  // Kein Gericht heisst so, diese klingen aehnlich („Vesufio“): nur zum Nachfragen, auch bei einem einzigen.
  z
    .object({
      outcome: z.literal('similar'),
      next_step: z.literal('ask_which_item'),
      candidates: z.array(ItemCandidateSchema).min(1).max(MAX_SIMILAR_CANDIDATES).readonly(),
    })
    .strict(),
  // Der Gast nannte nur die Sorte („Pizza“), und es gibt mehr Gerichte davon, als eine Rueckfrage nennen kann.
  z.object({ outcome: z.literal('kind_only'), next_step: z.literal('ask_which_item') }).strict(),
  z.object({ outcome: z.literal('not_found'), next_step: z.literal('offer_alternative') }).strict(),
  // Eine Groessen-, Wahl-, Extra- oder Zutaten-ID gehoert nicht zu diesem Artikel (oder zwei Wahlen zu einer Gruppe): nie
  // raten.
  z
    .object({ outcome: z.literal('part_not_on_item'), next_step: z.literal('hand_to_human') })
    .strict(),
  // Mehrere Treffer, die sich ueber den Namen nicht unterscheiden lassen (gleichnamige Artikel): Eine Rueckfrage nach
  // dem Namen liefe im Kreis.
  z
    .object({ outcome: z.literal('indistinguishable'), next_step: z.literal('hand_to_human') })
    .strict(),
  z
    .object({
      outcome: z.literal('unavailable'),
      next_step: z.literal('offer_alternative'),
      item_id: StoredIdSchema,
      item_name: Name,
    })
    .strict(),
  z
    .object({
      outcome: z.literal('size_unknown'),
      next_step: z.literal('ask_size'),
      item_id: StoredIdSchema,
      item_name: Name,
      sizes: z.array(SizeCandidateSchema).min(1).readonly(),
    })
    .strict(),
  z
    .object({
      outcome: z.literal('choice_needed'),
      next_step: z.literal('ask_choice'),
      item_id: StoredIdSchema,
      variant_id: StoredIdSchema,
      item_name: Name,
      groups: z.array(ChoiceGroupCandidateSchema).min(1).readonly(),
    })
    .strict(),
]);
export type MenuItemCheck = z.infer<typeof MenuItemCheckSchema>;

// Ein Ort zur Auswahl: PLZ und Name der Zone, mit denen die Zuordnung genau diese Zone wieder findet.
// Dieselben Regeln wie ein Ort der Annahme (keine Steuer- oder Formatzeichen).
const DELIVERY_PLACE = DeliveryPlaceSchema.shape;
export const PlaceSchema = z
  .object({ postal_code: DELIVERY_PLACE.postal_code, city_district: DELIVERY_PLACE.name })
  .strict();
export type Place = z.infer<typeof PlaceSchema>;

const AmbiguousPlaceShape = {
  outcome: z.literal('ambiguous'),
  next_step: z.literal('ask_district'),
  candidates: z.array(PlaceSchema).min(2).max(MAX_PLACE_CANDIDATES).readonly(),
} as const;
const OutsideAreaShape = {
  outcome: z.literal('outside_area'),
  next_step: z.literal('offer_alternative'),
} as const;
const ZoneUnavailableShape = {
  outcome: z.literal('zone_unavailable'),
  next_step: z.literal('hand_to_human'),
} as const;

// Paketintern exportiert: ein abgelegtes Angebot nennt seine Positionen in derselben Form (ADR 0070).
export const QuoteCheckLineSchema = z
  .object({
    item_index: ItemIndexSchema,
    item_name: Name,
    variant_name: Name.nullable(),
    quantity: z.number().int().positive(),
    line_total_cents: NonNegativeCentsSchema,
  })
  .strict();

// Eine abgelehnte Position: der naechste Schritt haengt am Fehler. Eine Alternative anbieten, die Wahl erfragen oder an
// eine Person geben (ein Extra ohne Preis ist Fehlpflege).
function rejectedLine<S extends NextStep, E extends z.ZodType>(next_step: S, error: E) {
  return z
    .object({
      outcome: z.literal('item_rejected'),
      next_step: z.literal(next_step),
      error,
      item_index: ItemIndexSchema,
    })
    .strict();
}
const RejectedLineSchema = z.discriminatedUnion('error', [
  // `item_name`: das Gericht, wenn es noch auf der Karte steht; „die 2. Position“ sagt dem Gast am Telefon wenig.
  rejectedLine(
    'offer_alternative',
    OrderLinesErrorSchema.extract(['not_found', 'item_unavailable']),
  ).extend({ item_name: Name.optional() }),
  // Die Gruppen, die noch keine oder mehr als eine Wahl haben, mit den IDs fuer die Antwort.
  z
    .object({
      outcome: z.literal('item_rejected'),
      next_step: z.literal('ask_choice'),
      error: OrderLinesErrorSchema.extract(['choice_missing', 'choice_conflict']),
      item_index: ItemIndexSchema,
      groups: z.array(ChoiceGroupCandidateSchema).min(1).readonly(),
    })
    .strict(),
  rejectedLine('hand_to_human', OrderLinesErrorSchema.extract(['price_missing'])),
]);

// Die Codes des Urteils ohne eigenen Zweig im Angebot: geschlossen, Lieferadresse, Position und Mindestbestellwert
// haben ihre eigene Antwort.
export const QuoteRejectionErrorSchema = OrderPreviewErrorSchema.exclude([
  'closed',
  'outside_delivery_area',
  'delivery_unavailable',
  'below_minimum_order',
  ...OrderLinesErrorSchema.options,
]);

const QuoteTotalsShape = {
  outcome: z.literal('ok'),
  next_step: z.literal('proceed'),
  lines: z.array(QuoteCheckLineSchema).min(1).readonly(),
  subtotal_cents: NonNegativeCentsSchema,
  total_cents: NonNegativeCentsSchema,
} as const;

// Liefergebuehr nur bei Lieferung, dort immer; Abholen und Mitnehmen haben keine.
const QuoteOkSchema = z.discriminatedUnion('order_type', [
  z
    .object({
      ...QuoteTotalsShape,
      order_type: OrderTypeSchema.extract(['delivery']),
      delivery_fee_cents: NonNegativeCentsSchema,
    })
    .strict(),
  z
    .object({
      ...QuoteTotalsShape,
      order_type: OrderTypeSchema.exclude(['delivery']),
      delivery_fee_cents: z.null(),
    })
    .strict(),
]);

// Die Ablehnungen der Rechnung. Eine abgelehnte Lieferadresse unterscheidet die Pruefung wie die Adresspruefung:
// ausserhalb, mehrdeutig (nach dem Ortsteil fragen) oder eine Zone, die nicht liefert.
const QUOTE_REJECTIONS = [
  z
    .object({
      outcome: z.literal('closed'),
      next_step: z.literal('inform_closed'),
      reopens_at: ReopensAt,
      timezone: TimeZoneSchema,
    })
    .strict(),
  RejectedLineSchema,
  // Die Position nennt einen Artikel der Karte, aber eine Groessen- oder Wahl-ID, die nicht zu ihm gehoert: dasselbe
  // Ergebnis wie beim Artikel, nie „gibt es nicht".
  z
    .object({
      outcome: z.literal('part_not_on_item'),
      next_step: z.literal('hand_to_human'),
      item_index: ItemIndexSchema,
    })
    .strict(),
  z.object(OutsideAreaShape).strict(),
  z.object(AmbiguousPlaceShape).strict(),
  z.object(ZoneUnavailableShape).strict(),
  z
    .object({
      outcome: z.literal('below_minimum_order'),
      next_step: z.literal('offer_alternative'),
      subtotal_cents: NonNegativeCentsSchema,
      min_order_cents: NonNegativeCentsSchema,
      shortfall_cents: PositiveCentsSchema,
    })
    .strict(),
  z
    .object({ outcome: z.literal('address_missing'), next_step: z.literal('ask_postal_code') })
    .strict(),
  z
    .object({
      outcome: z.literal('rejected'),
      next_step: z.literal('hand_to_human'),
      error: QuoteRejectionErrorSchema,
    })
    .strict(),
] as const;

// Dieselbe Rechnung und dasselbe Urteil wie die Vorschau der Annahme; `total_cents` ist die berechnete Summe mit
// Gebuehr, die die KI unveraendert nennt.
export const OrderQuoteCheckSchema = z.discriminatedUnion('outcome', [
  QuoteOkSchema,
  ...QUOTE_REJECTIONS,
]);
export type OrderQuoteCheck = z.infer<typeof OrderQuoteCheckSchema>;

// Ergebnis von `quote_order`, das ein Angebot ablegt (ADR 0070): die Rechnung mit Nummer des Angebots, den gewaehlten
// Optionen je Position und der zugesagten Zeit in Minuten (`null`, wenn keine gepflegt ist). Sonst eine Ablehnung wie
// bei der Rechnung, eine Rueckfrage nach Name oder Strasse (die KI hat sie nicht genannt) oder die Obergrenze je
// Gespraech bzw. der abgeschlossene Geschaeftstag, die an einen Menschen uebergeben.
// Wahlen, Extras und weggelassene Zutaten einer Zeile mit dem Namen ihres eingefrorenen Stands, zum Vorlesen.
export const SavedQuoteLineSchema = QuoteCheckLineSchema.extend({
  choice_names: z.array(Name).max(MAX_CHOICE_GROUPS).readonly(),
  option_names: z.array(Name).max(MAX_POSITION_OPTIONS).readonly(),
  // Belaege, die in der Kombi inklusive sind; fehlt ohne solche.
  included_names: z.array(Name).min(1).max(MAX_POSITION_OPTIONS).readonly().optional(),
  removed_names: z.array(Name).max(MAX_POSITION_REMOVALS).readonly(),
}).strict();
// Die zugesagte Zeit in Minuten nach derselben Regel wie die Vorschau der Annahme (`promisedMinutesOf`): bei Abholen
// und Mitnehmen die Abholzeit des Restaurants, bei Lieferung die Lieferzeit der Zone; `null`, wenn die Zone keine hat.
export const PromisedMinutesSchema = z.number().int().positive().nullable();
// Die Kombis eines Angebots zum Vorlesen: der Name und die Stellen der Zeilen, die dazugehoeren. Ohne Kombi fehlt das
// Feld, nie eine leere Liste.
export const SavedQuoteCombosSchema = z
  .array(
    z
      .object({
        name: Name,
        item_indexes: z.array(ItemIndexSchema).min(1).max(MAX_COMBO_PIECES).readonly(),
      })
      .strict(),
  )
  .min(1)
  .max(MAX_ORDER_POSITIONS)
  .readonly();
// Jede Stelle zeigt auf eine Zeile mit Menge 1 und gehoert zu hoechstens einer Kombi. Gelesen wird nach der Stelle im
// Feld; deshalb steht jede Zeile dort, wo ihr `item_index` sagt.
export function refineQuoteCombos(
  quote: {
    readonly lines: readonly { readonly item_index: number; readonly quantity: number }[];
    readonly combos?: z.infer<typeof SavedQuoteCombosSchema> | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  const indexes = (quote.combos ?? []).flatMap((combo) => combo.item_indexes);
  if (new Set(indexes).size !== indexes.length) {
    ctx.addIssue({ code: 'custom', path: ['combos'], message: 'line in two combos' });
  }
  if (indexes.some((index) => quote.lines[index]?.item_index !== index)) {
    ctx.addIssue({ code: 'custom', path: ['combos'], message: 'lines out of order' });
  }
  if (indexes.some((index) => quote.lines[index]?.quantity !== 1)) {
    ctx.addIssue({ code: 'custom', path: ['combos'], message: 'combo without a single line' });
  }
}
const SavedQuoteShape = {
  ...QuoteTotalsShape,
  quote_id: z.uuid(),
  lines: z.array(SavedQuoteLineSchema).min(1).readonly(),
  combos: SavedQuoteCombosSchema.optional(),
  promised_minutes: PromisedMinutesSchema,
} as const;
const SavedQuoteOkSchema = z.discriminatedUnion('order_type', [
  z
    .object({
      ...SavedQuoteShape,
      order_type: OrderTypeSchema.extract(['delivery']),
      delivery_fee_cents: NonNegativeCentsSchema,
    })
    .strict()
    .superRefine(refineQuoteCombos),
  z
    .object({
      ...SavedQuoteShape,
      order_type: OrderTypeSchema.exclude(['delivery']),
      delivery_fee_cents: z.null(),
    })
    .strict()
    .superRefine(refineQuoteCombos),
]);
const ComboIndexSchema = z
  .number()
  .int()
  .min(0)
  .max(MAX_WISHED_COMBOS - 1);
const QUOTE_NOT_SAVED = [
  ...QUOTE_REJECTIONS,
  z.object({ outcome: z.literal('name_missing'), next_step: z.literal('ask_name') }).strict(),
  z.object({ outcome: z.literal('street_missing'), next_step: z.literal('ask_street') }).strict(),
  // Eine Lieferung ohne uebermittelte und ohne brauchbare genannte Rufnummer. Die KI fragt hoechstens zweimal; danach
  // geht die Bestellung ohne Nummer durch.
  z.object({ outcome: z.literal('phone_missing'), next_step: z.literal('ask_phone') }).strict(),
  // Statt des Angebots, hoechstens einmal je Gespraech: Als Kombi kosteten dieselben Gerichte `saving_cents` weniger.
  // Bestellen laesst sich daraus nichts; nach der Antwort des Gastes ruft die KI `quote_order` noch einmal auf.
  z
    .object({
      outcome: z.literal('combo_hint'),
      next_step: z.literal('offer_combo'),
      name: Name,
      saving_cents: PositiveCentsSchema,
    })
    .strict(),
  // Eine gewuenschte Kombi gibt es nicht (unbekannt, fremd, ausgeschaltet oder entfernt), oder sie gilt heute oder fuer
  // diese Bestellart nicht. `combo_index`: die Stelle in `combos`.
  z
    .object({
      outcome: z.literal('combo_unavailable'),
      next_step: z.literal('offer_alternative'),
      combo_index: ComboIndexSchema,
    })
    .strict(),
  // Fuer die gewuenschten Kombis fehlt mindestens ein Gericht.
  z.object({ outcome: z.literal('combo_incomplete'), next_step: z.literal('ask_choice') }).strict(),
  z
    .object({ outcome: z.literal('quote_limit_reached'), next_step: z.literal('hand_to_human') })
    .strict(),
  // Der Geschaeftstag ist abgeschlossen; eine Bestellung fuer heute nimmt der Kern nicht mehr an (Q50).
  z.object({ outcome: z.literal('day_closed'), next_step: z.literal('hand_to_human') }).strict(),
] as const;
const QuoteNotSavedSchema = z.discriminatedUnion('outcome', [...QUOTE_NOT_SAVED]);
export const SavedOrderQuoteCheckSchema = z.discriminatedUnion('outcome', [
  SavedQuoteOkSchema,
  ...QUOTE_NOT_SAVED,
]);
export type SavedOrderQuoteCheck = z.infer<typeof SavedOrderQuoteCheckSchema>;

// Ergebnis von `create_order` (ADR 0070 Punkt 3). `ordered`: die Bestellung ist angelegt oder war es schon (eine
// Wiederholung), mit Bestellart und vorgelesener Zeit, ohne Nummer und ohne Kennung der Bestellung. `total_changed`: der
// Preis hat sich seit dem Vorlesen geaendert; der Server hat schon ein neues Angebot abgelegt, das die KI vorliest und
// neu bestaetigen laesst. Sonst eine Uebergabe: schon bestellt (ein Anruf legt hoechstens eine Bestellung an), das
// Angebot gilt nicht mehr oder ist unbekannt, oder der Tag ist abgeschlossen.
const OrderedCheckSchema = z
  .object({
    outcome: z.literal('ordered'),
    next_step: z.literal('proceed'),
    order_type: OrderTypeSchema,
    quoted_minutes: PromisedMinutesSchema,
  })
  .strict();
// Was ein Kanal nach dem Anlegen aus einem Angebot vorliest, gelesen aus der Bestellung selbst: dieselben Felder wie im
// Ergebnis `ordered`, eine Definition.
export const QuotedTermsSchema = OrderedCheckSchema.pick({
  order_type: true,
  quoted_minutes: true,
});
export type QuotedTerms = z.infer<typeof QuotedTermsSchema>;
const RequoteCheckSchema = z
  .object({
    outcome: z.literal('total_changed'),
    next_step: z.literal('requote'),
    quote_id: z.uuid(),
    total_cents: NonNegativeCentsSchema,
  })
  .strict();
export const ORDER_NOT_CREATED_OUTCOMES = [
  'already_ordered',
  'quote_superseded',
  'quote_unknown',
  'quote_expired',
  'day_closed',
] as const;
const OrderNotCreatedSchema = z
  .object({
    outcome: z.enum(ORDER_NOT_CREATED_OUTCOMES),
    next_step: z.literal('hand_to_human'),
  })
  .strict();
// Der Kern lehnte das Anlegen aus dem Angebot ab, oder nach einer Preisaenderung das neue Angebot: ein Artikel ist seit
// dem Vorlesen nicht mehr verfuegbar, die Zone der Adresse passt nicht mehr, die Grenze der Angebote des Gespraechs ist
// erreicht und Aehnliches. `reason` ist der Code des Kerns; `total_changed` und `day_closed` haben eigene Ergebnisse.
export const ORDER_REJECTION_REASONS = [
  ...CreateOrderErrorSchema.exclude(['total_changed', 'day_closed']).options,
  'quote_limit_reached',
] as const;
export const OrderRejectionReasonSchema = z.enum(ORDER_REJECTION_REASONS);
export type OrderRejectionReason = z.infer<typeof OrderRejectionReasonSchema>;
const OrderRejectedSchema = z
  .object({
    outcome: z.literal('order_rejected'),
    next_step: z.literal('hand_to_human'),
    reason: OrderRejectionReasonSchema,
  })
  .strict();
export const CreateOrderCheckSchema = z.union([
  OrderedCheckSchema,
  RequoteCheckSchema,
  OrderNotCreatedSchema,
  OrderRejectedSchema,
]);
export type CreateOrderCheck = z.infer<typeof CreateOrderCheckSchema>;

const TERMS = DeliveryTermsSchema.shape;

// `postal_code` und `city_district` im Treffer: der Ort, mit dem die Rechnung genau diese Zone wieder findet.
export const AddressCheckSchema = z.discriminatedUnion('outcome', [
  z
    .object({
      outcome: z.literal('in_area'),
      next_step: z.literal('proceed'),
      zone_id: TERMS.zone_id,
      zone_name: TERMS.zone_name,
      delivery_fee_cents: TERMS.delivery_fee_cents,
      min_order_cents: TERMS.min_order_cents,
      delivery_time_minutes: TERMS.delivery_time_minutes,
      ...PlaceSchema.shape,
    })
    .strict(),
  z.object(OutsideAreaShape).strict(),
  z.object(ZoneUnavailableShape).strict(),
  z.object(AmbiguousPlaceShape).strict(),
  z
    .object({ outcome: z.literal('street_not_found'), next_step: z.literal('ask_postal_code') })
    .strict(),
  // Das eigene Liefergebiet kennt die Strasse nur unter anderen PLZ als der genannten: vermutlich falsch verstanden.
  z
    .object({
      outcome: z.literal('street_elsewhere'),
      next_step: z.literal('ask_postal_code'),
      postal_codes: z.array(DELIVERY_PLACE.postal_code).min(1).max(MAX_PLACE_CANDIDATES).readonly(),
    })
    .strict(),
]);
export type AddressCheck = z.infer<typeof AddressCheckSchema>;

// `open_until`: Uhrzeit des Restaurants. `reopens_at`: UTC, gesprochen in `timezone`, der Zeitzone des Restaurants.
export const OpeningCheckSchema = z.discriminatedUnion('outcome', [
  z
    .object({
      outcome: z.literal('open'),
      next_step: z.literal('proceed'),
      open_until: TimeOfDaySchema,
    })
    .strict(),
  z
    .object({
      outcome: z.literal('closed'),
      next_step: z.literal('inform_closed'),
      reopens_at: ReopensAt,
      timezone: TimeZoneSchema,
    })
    .strict(),
]);
export type OpeningCheck = z.infer<typeof OpeningCheckSchema>;

// Was der Kern ueber den gemerkten Kunden zur Nummer des Anrufers sagt: hoechstens die Strasse, fuer den Satz des
// Servers. Name, Nummer, Kennung, Hausnummer, Postleitzahl, Ortsteil und Etage stehen nie darin. Gefunden heisst: mit
// vollstaendiger Adresse (Strasse, Hausnummer, PLZ); ein Kunde ohne sie zaehlt als nicht gefunden. Keine Rufnummer uebermittelt
// ist ein normaler Fall, kein Fehler (Q1).
const withoutDetail = <O extends string>(outcome: O) =>
  z.object({ outcome: z.literal(outcome), next_step: z.literal('proceed') }).strict();
const NoNumberSchema = withoutDetail('no_number');
const NoCustomerSchema = withoutDetail('not_found');
const FoundCustomerSchema = withoutDetail('found');
export const KnownCustomerCheckSchema = z.discriminatedUnion('outcome', [
  NoNumberSchema,
  NoCustomerSchema,
  FoundCustomerSchema.extend({ street: RememberedCustomerSchema.shape.street.unwrap() }).strict(),
]);
export type KnownCustomerCheck = z.infer<typeof KnownCustomerCheckSchema>;

// Was die KI davon bekommt: nur das Ergebnis, die Strasse allein im Satz (ADR 0074 B5). `not_available_yet`: Ob
// geliefert wird, steht noch nicht fest; nachgeschlagen ist dann nichts.
const RememberedAddressOfferSchema = z.discriminatedUnion('outcome', [
  NoNumberSchema,
  NoCustomerSchema,
  FoundCustomerSchema,
  withoutDetail('not_available_yet'),
]);

// --- Antwort an die KI und Meldung ------------------------------------------------------------------

// `say` ist immer ein Satz, den die KI dem Anrufer sagen darf, hoechstens so viele Zeichen. Gibt es fuer den Anrufer
// nichts zu sagen (die KI berichtigt nur ihren Aufruf), ist er leer.
export const MAX_SPOKEN_LENGTH = 200;
const SpokenSchema = z.string().min(1).max(MAX_SPOKEN_LENGTH);

// Die Zusammenfassung eines abgelegten Angebots, die die KI vor dem Ja vorliest: hoechstens so viele Zeichen. Name,
// Adresse und Hinweis passen zusammen immer hinein.
export const MAX_SUMMARY_LENGTH = 900;
const SummarySchema = z.string().min(1).max(MAX_SUMMARY_LENGTH);

// Eine grosse Bestellung liest die KI vor der Zusammenfassung in Teilen vor, damit kein Gericht ungehoert bleibt. Die
// Nummer eines Teils zaehlt herunter: `part_1` ist der letzte vor der Zusammenfassung. So fuehrt im Gespraechsablauf jeder
// Teil fest zum naechsten, ohne zu zaehlen. `start` nennt, womit das Vorlesen beginnt: ein Wort statt einer Zahl, weil der
// Anbieter Werte als Text vergleicht. Alle Felder stehen immer da, ein ungenutztes leer: Der Anbieter behielte sonst den
// Text des vorigen Angebots.
export const SUMMARY_PART_NUMBERS = [1, 2, 3, 4, 5, 6] as const;
export type SummaryPartNumber = (typeof SUMMARY_PART_NUMBERS)[number];
export const SUMMARY_STARTS = [
  'summary',
  'part_1',
  'part_2',
  'part_3',
  'part_4',
  'part_5',
  'part_6',
] as const;
export type SummaryStart = (typeof SUMMARY_STARTS)[number];
export const MAX_SUMMARY_PART_LENGTH = 600;
const SummaryPartSchema = z.string().max(MAX_SUMMARY_PART_LENGTH);
export const SummaryPartsSchema = z
  .object({
    start: z.enum(SUMMARY_STARTS),
    part_1: SummaryPartSchema,
    part_2: SummaryPartSchema,
    part_3: SummaryPartSchema,
    part_4: SummaryPartSchema,
    part_5: SummaryPartSchema,
    part_6: SummaryPartSchema,
  })
  .strict()
  .refine(
    (parts) =>
      SUMMARY_PART_NUMBERS.every(
        (part) => (parts[`part_${part}`] !== '') === part <= SUMMARY_STARTS.indexOf(parts.start),
      ),
    { message: 'exactly the parts from the start on are spoken', path: ['start'] },
  );
export type SummaryParts = z.infer<typeof SummaryPartsSchema>;

// Ein abgelehntes Argument nur mit Pfad und Code, nie mit dem Wert.
const CheckIssueSchema = z
  .object({ path: z.string(), code: z.string() })
  .strict() satisfies z.ZodType<FieldIssue>;

export const MAX_CHECK_ISSUES = 20;

function answered<N extends VoiceFunctionName, R extends z.ZodType>(
  tool: N,
  result: R,
  say: z.ZodType<string> = SpokenSchema,
) {
  return z.object({ ok: z.literal(true), tool: z.literal(tool), result, say }).strict();
}

// `escalate_to_human`: Der Zettel ist angelegt. Die Antwort nennt nur, ob eine Rueckrufnummer dran steht; „ja“ und
// „nein“ vergleicht der Anbieter als Text. Nie Nummer, Grund, Entwurf oder Kennung.
const TicketOpenedSchema = z
  .object({
    outcome: z.literal('ticket_opened'),
    next_step: z.literal('proceed'),
    has_callback_number: z.enum(['ja', 'nein']),
  })
  .strict();

export const OrderCheckAnswerSchema = z.union([
  answered('escalate_to_human', TicketOpenedSchema, z.literal('')),
  // Zu einer gefundenen Kombi gibt es noch nichts zu sagen: Die KI fragt die Gerichte dazu selbst ab.
  answered('check_menu_item', MenuItemCheckSchema, SpokenSchema.or(z.literal(''))).refine(
    (answer) => (answer.say === '') === (answer.result.outcome === 'combo_found'),
    { message: 'only a combo found has nothing to say', path: ['say'] },
  ),
  // Nur ein abgelegtes Angebot traegt die Zusammenfassung und die Teile davor; `say` bleibt ein kurzer Satz.
  z
    .object({
      ok: z.literal(true),
      tool: z.literal('quote_order'),
      result: SavedQuoteOkSchema,
      say: SpokenSchema,
      summary: SummarySchema,
      summary_parts: SummaryPartsSchema,
    })
    .strict(),
  // Genau dann, wenn das Ergebnis an einen Menschen uebergibt (Obergrenze, abgeschlossener Tag, Ablehnung ohne
  // Rueckfrage), nennt die Antwort `next_step` auch oben, wie jede andere Uebergabe.
  z
    .object({
      ok: z.literal(true),
      tool: z.literal('quote_order'),
      result: QuoteNotSavedSchema,
      next_step: z.literal('hand_to_human').optional(),
      say: SpokenSchema,
    })
    .strict()
    .refine(
      (answer) =>
        (answer.next_step !== undefined) === (answer.result.next_step === 'hand_to_human'),
      {
        message: 'next_step at the top belongs to every hand-over and to nothing else',
        path: ['next_step'],
      },
    ),
  // `create_order`: der Abschlusssatz; nach einer Preisaenderung mit der Zusammenfassung des neuen Angebots; sonst die
  // Uebergabe mit `next_step` auch oben.
  z
    .object({
      ok: z.literal(true),
      tool: z.literal('create_order'),
      result: OrderedCheckSchema,
      say: SpokenSchema,
    })
    .strict(),
  z
    .object({
      ok: z.literal(true),
      tool: z.literal('create_order'),
      result: RequoteCheckSchema,
      say: SpokenSchema,
      summary: SummarySchema,
    })
    .strict(),
  z
    .object({
      ok: z.literal(true),
      tool: z.literal('create_order'),
      result: z.union([OrderNotCreatedSchema, OrderRejectedSchema]),
      next_step: z.literal('hand_to_human'),
      say: SpokenSchema,
    })
    .strict(),
  answered('validate_address', AddressCheckSchema),
  answered('get_opening_state', OpeningCheckSchema),
  // Nur zu einer gemerkten Adresse gibt es fuer den Anrufer etwas zu sagen.
  answered(
    'get_customer_by_phone',
    RememberedAddressOfferSchema,
    SpokenSchema.or(z.literal('')),
  ).refine((answer) => (answer.say !== '') === (answer.result.outcome === 'found'), {
    message: 'only a remembered address has something to say',
    path: ['say'],
  }),
  z
    .object({
      ok: z.literal(false),
      error: z.literal('unknown_tool'),
      next_step: z.literal('hand_to_human'),
      say: SpokenSchema,
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      tool: VoiceFunctionNameSchema,
      error: z.literal('invalid_arguments'),
      next_step: z.literal('retry_call'),
      issues: z.array(CheckIssueSchema).max(MAX_CHECK_ISSUES).readonly(),
      say: z.literal(''),
    })
    .strict(),
  // Der naechste ungueltige Aufruf hintereinander: Die KI fragt den Gast, statt still weiter zu wiederholen.
  z
    .object({
      ok: z.literal(false),
      tool: VoiceFunctionNameSchema,
      error: z.literal('invalid_arguments'),
      next_step: z.enum(['ask_which_item', 'ask_street']),
      issues: z.array(CheckIssueSchema).max(MAX_CHECK_ISSUES).readonly(),
      say: SpokenSchema,
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      tool: VoiceFunctionNameSchema,
      error: z.literal('check_failed'),
      next_step: z.literal('hand_to_human'),
      say: SpokenSchema,
    })
    .strict(),
]);
export type OrderCheckAnswer = z.infer<typeof OrderCheckAnswerSchema>;

// Jeder Ergebnis-Code, den eine Meldung nennen kann: die Ergebnisse der Funktionen und die Ablehnungen davor.
const RESULT_OUTCOMES = [
  ...MenuItemCheckSchema.options.map((o) => o.shape.outcome.value),
  ...SavedOrderQuoteCheckSchema.options.flatMap((o) =>
    'options' in o ? o.options.map((ok) => ok.shape.outcome.value) : [o.shape.outcome.value],
  ),
  ...AddressCheckSchema.options.map((o) => o.shape.outcome.value),
  ...OpeningCheckSchema.options.map((o) => o.shape.outcome.value),
  ...RememberedAddressOfferSchema.options.map((o) => o.shape.outcome.value),
  'ordered',
  'total_changed',
  ...ORDER_NOT_CREATED_OUTCOMES,
  'order_rejected',
  'invalid_arguments',
  'check_failed',
  'unknown_tool',
  // `create_order` fand den Anruf belegt oder endete mit unklarem Ausgang (ein unerwarteter Fehler); die Route antwortet
  // 503, damit Retell wiederholt.
  'order_unavailable',
  // `escalate_to_human`: Der Zettel steht, oder der Ausgang ist unklar (503 und eine Wiederholung).
  'ticket_opened',
  'ticket_unavailable',
] as const;
export const OrderCheckOutcomeSchema = z.literal(RESULT_OUTCOMES);
export type OrderCheckOutcome = z.infer<typeof OrderCheckOutcomeSchema>;

// Die Klasse eines unerwarteten Fehlers (`Error`, `TypeError`, `non_error` fuer einen geworfenen Wert, der kein Fehler
// ist, `invalid_answer` fuer eine Antwort, die ihre Form verletzt): ein Bezeichner, nie die Meldung.
export const CheckErrorClassSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,59}$/);

// Der Aufruf gelang, aber nicht alles darin zaehlte. `ticket_incomplete`: Am Zettel fehlt etwas, das die KI schickte.
// `ticket_repeated`: Der Anruf hatte schon einen Zettel, der unveraendert blieb; `ticket_number_added`: Er bekam nur die
// fehlende Rueckrufnummer; `ticket_already_resolved`: Er war schon erledigt, die neue Uebergabe steht auf keiner offenen
// Liste. `consent_ignored`: eine Antwort auf
// „Adresse merken?“, die weder „ja“, „nein“ noch „unklar“ ist, oder ein „ja“ oder „nein“ ohne bekannte Fassung oder ohne
// uebermittelte Rufnummer. `asked_repeatedly`: Das Gespraech kam nicht voran, die Antwort bietet dem Gast einen Ausweg.
export const CheckFlagSchema = z.enum([
  'ticket_incomplete',
  'ticket_repeated',
  'ticket_number_added',
  'ticket_already_resolved',
  'consent_ignored',
  'asked_repeatedly',
]);
export type CheckFlag = z.infer<typeof CheckFlagSchema>;

// Meldung je Aufruf fuers Log: welche Funktion, welcher Ergebnis-Code, wie lange, welcher Anruf, bei einem
// gescheiterten Aufruf die Klasse des Fehlers, bei einer Ablehnung des Kerns (`order_rejected`) dessen Code, bei einem
// 503 nach einem unerwarteten Fehler dessen Klasse, bei ungueltigen Argumenten Feld und Art des Fehlers. Nie
// Argumente, Rufnummer, Adresse, Name oder Fehlermeldung; ein unbekannter Funktionsname erscheint nicht woertlich.
// „Feld:Code“, etwa `items.0.variant_id:invalid_format`. Die Pfade kommen aus unseren strikten Schemas; ein unbekanntes
// Feld der KI steht nur als `unrecognized_keys` da, nie mit seinem Namen.
const InvalidFieldSchema = z.string().regex(/^[a-z0-9_.]*:[a-z_]+$/);
export const OrderCheckReportSchema = z
  .object({
    tool: z.union([VoiceFunctionNameSchema, z.literal('unknown')]),
    outcome: OrderCheckOutcomeSchema,
    ms: z.number().int().nonnegative(),
    call_id: z.string().min(1).max(200),
    error_class: CheckErrorClassSchema.optional(),
    flag: CheckFlagSchema.optional(),
    invalid_fields: z.array(InvalidFieldSchema).min(1).max(MAX_CHECK_ISSUES).readonly().optional(),
  })
  .strict()
  .refine(
    (report) => (report.outcome === 'invalid_arguments') === (report.invalid_fields !== undefined),
    { message: 'invalid_fields belong to invalid arguments only', path: ['invalid_fields'] },
  )
  .refine(
    (report) =>
      report.outcome === 'order_unavailable' ||
      report.outcome === 'ticket_unavailable' ||
      (report.outcome === 'check_failed' || report.outcome === 'order_rejected') ===
        (report.error_class !== undefined),
    { message: 'error_class belongs to a failed or rejected check only', path: ['error_class'] },
  );
export type OrderCheckReport = z.infer<typeof OrderCheckReportSchema>;
