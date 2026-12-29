import { z } from 'zod';
import { OrderIdSchema } from './order-id.js';
import { ActorSchema, actorKindOf, type HistoryActorKind } from './actor.js';
import { DeliveryAddressWithGapsSchema } from './delivery-address.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { NonNegativeCentsSchema, type Cents } from './money.js';
import { MAX_COMBO_PIECES } from './offer-combo.js';
import { OrderStatusSchema } from './order-status.js';
import { ChannelSchema } from './order-type.js';
import { ConfirmedMinutesSchema, refineOneTime, RequestedTimeSchema } from './order-time.js';
import { RememberCustomerAnswerSchema, RememberCustomerQuestionVersionSchema } from './consent.js';
import { multiLineText, singleLineText } from './street.js';

// Alle Kanaele rufen dieselbe Form auf; `channel` ist nur Information fuers Ereignis.
//
// Die Obergrenzen am Eingang schuetzen gegen Tippfehler und Fehlgriffe der KI. Die Grenzen fuer
// Einzelpreis und Summe greifen erst im Kern nach dem Einfrieren, weil sie von der Karte abhaengen,
// nicht von der Eingabe.
//
// `actor` ist die Audit-ID und wird nie aus `channel` abgeleitet. Die aufrufende Schicht setzt ihn
// serverseitig (Sitzung/Geraet/Voice), nie aus einem Request-Body.

export const MAX_ORDER_POSITIONS = 50;
// Obergrenzen gegen Tippfehler der Annahme und Fehlgriffe der KI, nicht gegen Betrug: Einzelpreis je
// Position (1.000 €) und Summe je Bestellung (10.000 €). Die Summengrenze gilt fuer die berechnete
// Summe und ebenso fuer einen gesetzten Gesamtpreis (ADR 0048).
export const MAX_UNIT_PRICE_CENTS: Cents = 100_000;
export const MAX_ORDER_TOTAL_CENTS: Cents = 1_000_000;
export const MAX_POSITION_QUANTITY = 99;
export const MAX_POSITION_OPTIONS = 10;
// Pflicht-Auswahl am Gericht (ADR 0055): hoechstens so viele Wahlgruppen je Gericht, so viele Optionen je Gruppe.
export const MAX_CHOICE_GROUPS = 5;
export const MAX_CHOICES_PER_GROUP = 20;
export const MAX_POSITION_REMOVALS = 20;

// Begrenzen die Klasse-a-Spalten gegen Aufblaehung durch die KI oder einen fehlerhaften Aufrufer.
export const MAX_CONTACT_NAME_LENGTH = 100;
export const MAX_CONTACT_PHONE_LENGTH = 50;
export const MAX_NOTE_LENGTH = 500;
// Der Name einer Bestellung bzw. eines Angebots: eine Zeile, ohne Steuer- und unsichtbare Zeichen. Die eine Regel,
// auch fuer den Namen, den der Eingang der KI bereinigt.
export const ContactNameSchema = singleLineText(MAX_CONTACT_NAME_LENGTH);
// Positionsnotiz (Sonderwunsch wie „ohne Zwiebeln"). Klasse a: landet nur in
// `order_item_notes`, nie im Ereignis.
export const MAX_POSITION_NOTE_LENGTH = 140;

// Die eine Stelle fuer die Grenzen der Positionsliste (mindestens eine, hoechstens 50), gemeinsam fuer
// Anlegen, Aendern und Vorschau.
export function orderPositionsSchema<T extends z.ZodType>(item: T) {
  return z.array(item).min(1).max(MAX_ORDER_POSITIONS).readonly();
}

const CreateOrderItemSchema = z
  .object({
    item_id: z.uuid(),
    variant_id: z.uuid(),
    quantity: z.number().int().min(1).max(MAX_POSITION_QUANTITY),
    // Nur die Auswahl, nie der Aufpreis: den loest der Server je gewaehlter Variante auf. Dieselbe
    // Option zweimal ist ein Eingabefehler, nicht „Menge 2"; Mengen je Extra sind nicht vorgesehen.
    option_ids: z
      .array(z.uuid())
      .max(MAX_POSITION_OPTIONS)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'option_ids must not contain duplicates',
      })
      .readonly()
      .optional(),
    // Pflicht-Auswahl: je Wahlgruppe des Gerichts genau eine Option, nur die IDs, nie der Aufpreis (ADR 0055).
    choice_ids: z
      .array(z.uuid())
      .max(MAX_CHOICE_GROUPS)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'choice_ids must not contain duplicates',
      })
      .readonly()
      .optional(),
    // „Ohne“: nur die Auswahl, nie der Ausgleich; den rechnet der Server (ADR 0049). Keine Personen-Ausnahme,
    // darum ohne Akteur-Regel. Dieselbe Zutat zweimal waere ein Eingabefehler wie bei den Extras.
    removed_ingredient_ids: z
      .array(z.uuid())
      .max(MAX_POSITION_REMOVALS)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'removed_ingredient_ids must not contain duplicates',
      })
      .readonly()
      .optional(),
    note: multiLineText(MAX_POSITION_NOTE_LENGTH).optional(),
  })
  .strict();
// `amendOrder` nimmt dieselbe Positions-Form.
export { CreateOrderItemSchema };
export type CreateOrderItem = z.infer<typeof CreateOrderItemSchema>;

// Stelle (0-basiert) einer Position der Eingabe.
export const ItemIndexSchema = z
  .number()
  .int()
  .nonnegative()
  .max(MAX_ORDER_POSITIONS - 1);

// Ausdrueckliche Wahl einer Kombi (ADR 0065 Punkt 6, Nachtrag 2026-11-19): nur das Angebot und je Stueck die Stelle
// einer Position, nie ein Betrag; den Preis rechnet der Server. Ob die Positionen existieren, passen und Menge 1 haben,
// prueft der Kern und nennt es typisiert; hier nur die Form. Jede Wahl braucht ein Stueck, und jedes Stueck eine
// eigene Position, darum gibt es hoechstens so viele Wahlen wie Positionen.
export const ComboChoiceSchema = z
  .object({
    offer_id: z.uuid(),
    item_indexes: z.array(ItemIndexSchema).min(1).max(MAX_COMBO_PIECES).readonly(),
  })
  .strict();
export type ComboChoice = z.infer<typeof ComboChoiceSchema>;
export const ComboChoicesSchema = z.array(ComboChoiceSchema).max(MAX_ORDER_POSITIONS).readonly();

// Warum eine Wahl nicht gilt, je Wahl als typisiertes Ergebnis, nie geworfen:
//  - combo_not_allowed: Waehlen duerfen Personal, Telefon-KI und Betreiber (Akteur-Arten `staff`, `voice` und
//    `operator`), nie System oder ein Geraet; unterschieden wird nach dem Akteur, nie nach dem Kanal (Regel 3),
//  - combo_not_found: Angebot unbekannt, fremd (per RLS wie unbekannt), ausgeschaltet oder entfernt,
//  - combo_not_valid_today / combo_wrong_order_type: gilt nicht am Geschaeftstag der Bestellung (auch nicht als
//    eingetragener Feiertag) oder nicht fuer die Bestellart,
//  - combo_position_unknown: eine Stelle ohne Position in der Bestellung,
//  - combo_position_carried: beim Aendern eine uebernommene Position; eine Wahl nimmt nur neue,
//  - combo_position_conflict: dieselbe Position zweimal, in einer Wahl oder in zwei Wahlen,
//  - combo_position_not_single: eine Position mit Menge ueber 1; sie muss vorher aufgeteilt werden,
//  - combo_mismatch: die Positionen fuellen die Bestandteile nicht genau,
//  - combo_not_cheaper: der Kombipreis liegt nicht unter der Summe der Kartenpreise. Ausdruecklich gewaehlt gilt eine
//    Kombi auch, wenn der Gast ohne sie weniger zahlen wuerde (etwa wegen eines Tagespreises; ADR 0065),
//  - combo_over_limit: die Kartenpreise der Positionen liegen zusammen ueber der Grenze einer ganzen Bestellung.
export const ComboChoiceErrorSchema = z.enum([
  'combo_not_allowed',
  'combo_not_found',
  'combo_not_valid_today',
  'combo_wrong_order_type',
  'combo_position_unknown',
  'combo_position_carried',
  'combo_position_conflict',
  'combo_position_not_single',
  'combo_mismatch',
  'combo_not_cheaper',
  'combo_over_limit',
]);
export type ComboChoiceError = z.infer<typeof ComboChoiceErrorSchema>;

// Eine abgelehnte Wahl nennt nur Codes und Stellen, nie Namen oder Betraege: `combo_index` die Wahl (0-basiert) in
// `combos`, `item_index` die Position, an der es scheitert, `null`, wenn es an keiner einzelnen liegt.
export const ComboRejectionSchema = z
  .object({
    ok: z.literal(false),
    error: ComboChoiceErrorSchema,
    combo_index: z
      .number()
      .int()
      .nonnegative()
      .max(MAX_ORDER_POSITIONS - 1),
    item_index: ItemIndexSchema.nullable(),
  })
  .strict()
  .readonly();
export type ComboRejection = z.infer<typeof ComboRejectionSchema>;

// Diskriminierte Union statt superRefine, damit der Typ je Bestellart genau die erlaubten Felder traegt.
const CreateOrderBaseShape = {
  channel: ChannelSchema,
  actor: ActorSchema,
  // Je Tenant: gleicher Schluessel → dieselbe Bestellung, „erster gewinnt" (FA-01).
  idempotency_key: IdempotencyKeySchema,
  // `.readonly()`: der Befehl aendert die Eingabe nie; so sind auch `as const`-Eingaben der Aufrufer
  // zuweisbar.
  items: orderPositionsSchema(CreateOrderItemSchema),
  // Klasse-a-Felder (ADR 0016) — landen nur in order_customer_details, nie im Ereignis. Rand-Leerraum
  // wird abgeschnitten, nur Leerraum ist keine Angabe (wie bei der Positionsnotiz). Die Rufnummer bleibt
  // sonst wie eingegeben; daneben speichert der Kern ihren Suchschluessel (ADR 0066, kein E.164, Q70).
  // Steuer- und unsichtbare Zeichen wie bei den Adressfeldern; die Notiz darf Zeilenumbrueche tragen.
  contact_name: ContactNameSchema.optional(),
  contact_phone: singleLineText(MAX_CONTACT_PHONE_LENGTH).optional(),
  note: multiLineText(MAX_NOTE_LENGTH).optional(),
  // Tatsache der Eingangsschicht (die manuelle Annahme hat die Bestellung gesehen), nie aus `channel`
  // abgeleitet. Fehlt sie, ist die Bestellung nicht quittiert. Optional statt `.default(false)`, damit
  // das Feld im Eingabetyp nicht Pflicht wird.
  acknowledged: z.boolean().optional(),
  // Gesamtpreis von Hand (ADR 0046): was der Kunde zahlt, bei Lieferung mit Gebuehr. Wer ihn setzen
  // darf, prueft die Union unten; ob er zur Rechnung passt, der Kern.
  manual_total_cents: NonNegativeCentsSchema.optional(),
  // Zugesagte Dauer aus dem Raster der Bestellart (FA-05 Schritt 5); ob sie passt, prueft der Kern. Fehlt sie,
  // traegt die Bestellung keine Zeit.
  confirmed_minutes: ConfirmedMinutesSchema.optional(),
  // Wunschzeit einer Vorbestellung (FA-05 1c): Wanduhr des Restaurants; schliesst die Dauer aus.
  requested_time: RequestedTimeSchema.optional(),
  // Antwort auf „Adresse merken?" (ADR 0066); fehlend = nicht gefragt. Bei jeder Bestellart erlaubt, damit ein
  // Wechsel der Bestellart in der Oberflaeche nicht am Eingang scheitert; gemerkt wird nur bei einer Lieferung.
  remember_customer: RememberCustomerAnswerSchema.optional(),
  // Fassung der gestellten Frage fuer den Nachweis; ohne Angabe die der Annahme. Setzt die aufrufende Schicht.
  remember_customer_question_version: RememberCustomerQuestionVersionSchema.optional(),
  // Eine schon gemerkte, andere Adresse bleibt bei „ja" stehen (ADR 0074 B7): fuer einen Eingang, an dem niemand prueft,
  // ob die Rufnummer dem Gast gehoert. Ohne Angabe ersetzt die neue Adresse die alte. Setzt die aufrufende Schicht.
  keep_known_address: z.boolean().optional(),
  // Gewaehlte Kombis (ADR 0065 Punkt 6); fehlt das Feld, ist nichts gewaehlt. Wer waehlen darf,
  // prueft der Kern nach dem Akteur und lehnt typisiert ab (`combo_not_allowed`), wie die Vorschau.
  combos: ComboChoicesSchema.optional(),
  // Die Summe, die dem Kunden vorgelesen wurde (ADR 0070): Weicht der zahlbare Betrag der Rechnung ab, legt der Kern
  // nichts an (`total_changed`). Keine Personen-Ausnahme, sie kostet kein Geld; die Annahme von Hand kennt sie nicht.
  expected_total_cents: NonNegativeCentsSchema.optional(),
} as const;

// `.strict()` lehnt bei Abholen/Mitnehmen ein mitgeschicktes `delivery_address` ab.
// Paketintern exportiert (nicht ueber index.ts), damit `http/` die engere Route-Form daraus ableitet
// statt sie neu zu definieren.
export const CreateOrderPickupInputSchema = z
  .object({ ...CreateOrderBaseShape, order_type: z.literal('pickup') })
  .strict();
export const CreateOrderTakeawayInputSchema = z
  .object({ ...CreateOrderBaseShape, order_type: z.literal('takeaway') })
  .strict();
export const CreateOrderDeliveryInputSchema = z
  .object({
    ...CreateOrderBaseShape,
    order_type: z.literal('delivery'),
    delivery_address: DeliveryAddressWithGapsSchema,
    // FA-05 Ausnahme 4b: Eine Person der Annahme legt die Lieferung trotz unterschrittenem
    // Mindestbestellwert an. Nur `true` oder fehlend; wer es darf, prueft die Union unten.
    waive_minimum_order: z.literal(true).optional(),
  })
  .strict();

// Die Felder, nach denen die Akteur-Regel fragt: die Eingabe von `createOrder` und ebenso ein gespeicherter Entwurf.
type PersonExceptionFields =
  | Pick<z.infer<typeof CreateOrderPickupInputSchema>, 'order_type' | 'manual_total_cents'>
  | Pick<z.infer<typeof CreateOrderTakeawayInputSchema>, 'order_type' | 'manual_total_cents'>
  | Pick<
      z.infer<typeof CreateOrderDeliveryInputSchema>,
      'order_type' | 'manual_total_cents' | 'waive_minimum_order' | 'delivery_address'
    >;

// Personen-Ausnahmen (FA-01 9a, FA-03, [FEST 11]): Gesamtpreis von Hand, erlassener Mindestbestellwert, offene Strasse
// oder Hausnummer (ADR 0040, Nachtrag 2026-11-04). Je Ausnahme der Ort in der Eingabe und die Meldung.
const PERSON_EXCEPTION_ISSUES = {
  waived_minimum: {
    path: ['waive_minimum_order'],
    message: 'only a staff member may waive the minimum order value',
  },
  manual_total: {
    path: ['manual_total_cents'],
    message: 'only a staff member may set the total by hand',
  },
  open_street: {
    path: ['delivery_address', 'street'],
    message: 'only a staff member may leave out the street',
  },
  open_house_number: {
    path: ['delivery_address', 'house_number'],
    message: 'only a staff member may leave out the house number',
  },
} as const satisfies Readonly<
  Record<string, { readonly path: readonly string[]; readonly message: string }>
>;
export type PersonException = keyof typeof PERSON_EXCEPTION_ISSUES;

// Welche Personen-Ausnahmen eine Eingabe nutzt. Ein ausdrueckliches `undefined` zaehlt als fehlend, darum prueft die
// Regel den Wert, nicht den Schluessel. Auch die Oberflaeche fragt hier, damit sie nichts anbietet oder schickt, was der
// Server ablehnen wuerde (ADR 0075).
export function personExceptionsOf(input: PersonExceptionFields): readonly PersonException[] {
  const used: PersonException[] = [];
  if (input.order_type === 'delivery' && input.waive_minimum_order === true) {
    used.push('waived_minimum');
  }
  if (input.manual_total_cents !== undefined) used.push('manual_total');
  if (input.order_type === 'delivery') {
    if (input.delivery_address.street === undefined) used.push('open_street');
    if (input.delivery_address.house_number === undefined) used.push('open_house_number');
  }
  return used;
}

// Eine Personen-Ausnahme gibt nur eine Person des Restaurants, nie die KI, die Website, das System, ein Geraet oder der
// Betreiber.
// Gefragt wird nach dem Akteur, nie nach dem Kanal (Regel 3).
export function mayGivePersonExceptions(kind: HistoryActorKind): boolean {
  return kind === 'staff';
}

// Die Akteur-Regel steht an der Union, nicht an den Objekten: Zod 4 erlaubt `.omit()` nicht auf
// verfeinerten Objekten, und der Route-Body leitet per `.omit()` aus den Objekten ab. Paketintern exportiert, damit das
// Ablegen eines Angebots (ADR 0070) dieselbe Regel an seinem Entwurf prueft; `path` ist der Ort der Felder in der Eingabe.
export function refinePersonExceptions(
  input: PersonExceptionFields,
  actorInput: unknown,
  ctx: z.core.$RefinementCtx,
  path: readonly string[] = [],
): void {
  const used = personExceptionsOf(input);
  if (used.length === 0) return;
  // Zod 4 ruft die Verfeinerung auch auf, wenn `actor` schon am Muster gescheitert ist; dann gibt
  // es dort bereits einen Fehler, und `actorKindOf` darf nur gepruefte Akteure sehen.
  const actor = ActorSchema.safeParse(actorInput);
  if (!actor.success || mayGivePersonExceptions(actorKindOf(actor.data))) return;
  for (const exception of used) {
    const issue = PERSON_EXCEPTION_ISSUES[exception];
    ctx.addIssue({ code: 'custom', path: [...path, ...issue.path], message: issue.message });
  }
}

export const CreateOrderInputSchema = z
  .discriminatedUnion('order_type', [
    CreateOrderPickupInputSchema,
    CreateOrderTakeawayInputSchema,
    CreateOrderDeliveryInputSchema,
  ])
  .superRefine((input, ctx) => {
    refineOneTime(input, ctx);
    refinePersonExceptions(input, input.actor, ctx);
  });
export type CreateOrderInput = z.infer<typeof CreateOrderInputSchema>;

// Erwartbare Faelle als typisiertes Ergebnis, nie geworfen. Nicht selbsterklaerend sind:
//  - not_found: Artikel/Variante unbekannt, fremd (per RLS wie unbekannt), archiviert oder Variante
//    gehoert nicht zum Artikel,
//  - outside_delivery_area: keine oder mehrdeutige Zone zur Adresse (nichts raten, FA-17),
//  - below_minimum_order: Warenwert ohne Gebuehr unter dem Mindestbestellwert der Zone (FA-01),
//  - delivery_unavailable: Zone ohne Gebuehr oder Mindestbestellwert (FA-17),
//  - price_missing: fuer die gewaehlte Variante fehlt der Aufpreissatz eines Extras; abgelehnt statt
//    still 0 EUR zu berechnen.
//  - manual_total_exceeds_limit: der gesetzte Gesamtpreis liegt ueber der Summengrenze je Bestellung
//    (ADR 0048); die Form des Betrags prueft das Schema (`invalid_input`).
//  - requested_time_past: die Wunschzeit liegt nicht in der Zukunft (FA-05 1c).
//  - choice_missing / choice_conflict: einer Wahlgruppe des Gerichts fehlt die Wahl, oder zwei Optionen derselben
//    Gruppe sind gewaehlt (ADR 0055).
export const CreateOrderErrorSchema = z.enum([
  'invalid_input',
  'not_found',
  'item_unavailable',
  'outside_delivery_area',
  'below_minimum_order',
  'closed',
  'delivery_unavailable',
  'price_missing',
  'manual_total_exceeds_limit',
  'requested_time_past',
  'choice_missing',
  'choice_conflict',
  // Der Geschaeftstag der Bestellung ist schon abgeschlossen (Q50); derselbe Code wie beim Storno.
  'day_closed',
  // Der zahlbare Betrag weicht von der erwarteten Summe ab; die Ablehnung nennt den neuen (`TotalChangedSchema`).
  'total_changed',
  ...ComboChoiceErrorSchema.options,
]);
export type CreateOrderError = z.infer<typeof CreateOrderErrorSchema>;

const CreateOrderOkSchema = z
  .object({
    ok: z.literal(true),
    order_id: OrderIdSchema,
    order_number: z.string(),
    // Neu angelegt ist sie `received`; ein spaeter Replay liefert den aktuellen Status.
    status: OrderStatusSchema,
  })
  .strict()
  .readonly();
// Paketintern exportiert: das Ablegen eines Angebots lehnt mit denselben Codes ab (ADR 0070).
export const CreateOrderErrSchema = z
  .object({
    ok: z.literal(false),
    error: CreateOrderErrorSchema.exclude([...ComboChoiceErrorSchema.options, 'total_changed']),
  })
  .strict()
  .readonly();
// Die erwartete Summe passt nicht mehr: `total_cents` ist der neu gerechnete zahlbare Betrag, damit der Aufrufer ihn
// vorlesen und mit demselben Idempotenz-Schluessel erneut anlegen kann. Beim Weg ueber ein Angebot braucht es dafuer ein
// neues Angebot: Dessen Summe ist die erwartete, und die Anlage aus dem alten traefe wieder dieselbe (ADR 0070 Punkt 3).
const TotalChangedSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('total_changed'),
    total_cents: NonNegativeCentsSchema,
  })
  .strict()
  .readonly();
export const CreateOrderResultSchema = z.union([
  CreateOrderOkSchema,
  CreateOrderErrSchema,
  ComboRejectionSchema,
  TotalChangedSchema,
]);
export type CreateOrderResult = z.infer<typeof CreateOrderResultSchema>;
