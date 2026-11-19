import { z } from 'zod';
import { NonNegativeCentsSchema, PositiveCentsSchema } from './money.js';
import { isBelowListPrice, OfferNameSchema } from './offer.js';
import { OrderStatusSchema } from './order-status.js';
import { ChannelSchema, OrderTypeSchema } from './order-type.js';
import { TaxRateSchema } from './tax-rate.js';

// Lese-Datenformen der Bestellung. `tenant_id` ist eine reine DB-Spalte und steht hier nicht.

// Bestellung ohne Personenbezug (Klasse b, ADR 0016). Name/Telefon/Notiz stehen getrennt in
// `OrderCustomerDetails` (Klasse a), damit die Loeschung dort greift und der Beleg bleibt.
// `idempotency_key` ist — wie `tenant_id` — bewusst NICHT Teil der Lese-Datenform: Er steuert nur
// das Schreiben (createOrder, „erster gewinnt") und ist fuer Leser der Bestellung ohne Bedeutung.
export const OrderSchema = z
  .object({
    id: z.uuid(),
    // Bestellnummer je Tenant fortlaufend (je-Tenant-Zaehler, nie globaler Serial); als Text, weil sie
    // auf dem Bon steht und ihr Format nicht festgelegt ist.
    order_number: z.string().min(1),
    order_type: OrderTypeSchema,
    status: OrderStatusSchema,
    // Zeigt auf die gueltige Positions-Fassung in order_items; Aenderungen legen Fassungen an, statt zu
    // ueberschreiben (FA-11).
    current_revision: z.number().int().positive(),
    // Geschaeftstag (YYYY-MM-DD), bei der Anlage fest gesetzt (Zeitzone + Tagesgrenze des Tenants).
    business_date: z.iso.date(),
    is_preorder: z.boolean(),
    is_test: z.boolean(),
    channel: ChannelSchema,
    acknowledged: z.boolean(),
    // Warenwert (ohne Gebuehr) und zahlbarer Betrag (ADR 0048): der von Hand gesetzte Gesamtpreis,
    // sonst Warenwert + Gebuehr. Beides kommt vom Server, nie vom Client.
    subtotal_cents: NonNegativeCentsSchema,
    total_cents: NonNegativeCentsSchema,
    created_at: z.iso.datetime(),
  })
  .strict();
export type Order = z.infer<typeof OrderSchema>;

// Pflicht-Auswahl einer Position (ADR 0055): Gruppe, Option und der pauschale Aufpreis, eingefroren. Der Bon zeigt
// nur den Namen der Option.
export const ChoiceSnapshotSchema = z
  .object({
    group: z.string().min(1),
    name: z.string().min(1),
    surcharge_cents: NonNegativeCentsSchema,
  })
  .strict();
export type ChoiceSnapshot = z.infer<typeof ChoiceSnapshotSchema>;

// Gewaehltes Extra mit eingefrorenem Aufpreis, damit `line_total` nachrechenbar bleibt. `included`: ein inklusiver
// Belag einer Kombi (ADR 0065, Nachtrag 2026-11-19), immer zu 0 €; fehlt das Merkmal (alle aelteren Zeilen), ist das
// Extra nicht inklusive. Nur `true` oder fehlend, damit es fuer „nicht inklusive“ genau eine Form gibt.
export const OptionSnapshotSchema = z
  .object({
    name: z.string().min(1),
    surcharge_cents: NonNegativeCentsSchema,
    included: z.literal(true).optional(),
  })
  .strict()
  .refine((option) => option.included !== true || option.surcharge_cents === 0, {
    path: ['surcharge_cents'],
    message: 'included topping with a surcharge',
  });
export type OptionSnapshot = z.infer<typeof OptionSnapshotSchema>;

// Weggelassene Zutat mit dem Ausgleich, den der Inhaber fuer sie festgelegt hat (ADR 0049). Der Wert ist
// ungekappt; was tatsaechlich abgezogen wurde, steht in `credit_cents` der Position.
export const RemovalSnapshotSchema = z
  .object({ name: z.string().min(1), credit_cents: NonNegativeCentsSchema })
  .strict();
export type RemovalSnapshot = z.infer<typeof RemovalSnapshotSchema>;

// Angebotsstand einer Position (ADR 0065 Punkt 4), als ein Wert eingefroren: Angebot, Kopie seines Namens und der
// Kartenpreis der Variante. Der Einzelpreis der Position ist dann der Angebotspreis. Der Name folgt der Regel der
// Angebote und wird nicht zugeschnitten: der Beleg zeigt ihn, wie er eingefroren wurde.
export const OfferSnapshotSchema = z
  .object({
    offer_id: z.uuid(),
    name: OfferNameSchema,
    list_price_cents: PositiveCentsSchema,
  })
  .strict();
export type OfferSnapshot = z.infer<typeof OfferSnapshotSchema>;

const OFFER = OfferSnapshotSchema.shape;

// Eingefrorener Name einer Kombi-Gruppe: eine Kopie, wie sie gespeichert ist, darum nur die Regel der Spalte
// (`order_combo_groups_offer_name_ck`: nicht nur Leerzeichen), nie die heutige Pflege-Regel fuer Angebotsnamen. Eine
// spaetere strengere Pflege darf einen alten Beleg nicht unlesbar machen.
export const FrozenComboNameSchema = z.string().regex(/[^ ]/, 'name is blank');

// Nummer einer Kombi-Gruppe je Fassung, ab 1 (`order_combo_groups_group_no_ck`). Paketintern, nicht ueber index.ts
// exportiert.
export const ComboGroupNoSchema = z.number().int().positive();

// Ein Ausgleich gleicht nur Extras aus, nie mehr als sie wert sind (Q62, ADR 0049). Geprueft wird die Tatsache,
// nicht die Rechnung: Die Kappung selbst steht allein im Kern. Paketintern, nicht ueber index.ts exportiert.
export function refineCreditWithinExtras(
  surcharges: readonly OptionSnapshot[],
  creditCents: number,
  ctx: z.core.$RefinementCtx,
): void {
  const extras = surcharges.reduce((sum, option) => sum + option.surcharge_cents, 0);
  if (creditCents > extras) {
    ctx.addIssue({ code: 'custom', path: ['credit_cents'], message: 'credit above the extras' });
  }
}

// Der Beleg muss aus sich selbst nachrechenbar sein, ohne die Kappung erneut auszufuehren (ADR 0049 Punkt 5):
// `line_total = (Einzelpreis + Σ Wahl + Σ Extras − Ausgleich) × Menge` (ADR 0055).
export function refineFrozenLineTotal(
  line: {
    readonly quantity: number;
    readonly unit_price_cents: number;
    readonly credit_cents: number;
    readonly line_total_cents: number;
  },
  surcharges: readonly OptionSnapshot[],
  choices: readonly ChoiceSnapshot[],
  ctx: z.core.$RefinementCtx,
): void {
  const extras = surcharges.reduce((sum, option) => sum + option.surcharge_cents, 0);
  const chosen = choices.reduce((sum, choice) => sum + choice.surcharge_cents, 0);
  const expected = (line.unit_price_cents + chosen + extras - line.credit_cents) * line.quantity;
  if (line.line_total_cents !== expected) {
    ctx.addIssue({
      code: 'custom',
      path: ['line_total_cents'],
      message: 'line total does not add up',
    });
  }
}

interface FrozenPriceFields {
  readonly quantity: number;
  readonly unit_price_cents: number;
  readonly offer_id: string | null;
  readonly offer_name_snapshot: string | null;
  readonly list_price_cents: number | null;
  readonly combo_group_no: number | null;
}

// Wie die CHECKs der Zeile (Migration 0046): Ohne Kombi-Gruppe gilt die Regel von Migration 0042 (Angebot, Name und
// Kartenpreis gemeinsam oder keines, ein Angebot liegt unter dem Kartenpreis), mit Gruppe die Regel der Kombi-Zeile.
function refineFrozenPrice(line: FrozenPriceFields, ctx: z.core.$RefinementCtx): void {
  if (line.combo_group_no === null) refineOfferSnapshot(line, ctx);
  else refineComboLine(line, ctx);
}

function refineOfferSnapshot(line: FrozenPriceFields, ctx: z.core.$RefinementCtx): void {
  const set = [line.offer_id, line.offer_name_snapshot, line.list_price_cents].filter(
    (value) => value !== null,
  ).length;
  if (set !== 0 && set !== 3) {
    ctx.addIssue({ code: 'custom', path: ['offer_id'], message: 'offer snapshot incomplete' });
  }
  refineOfferBelowListPrice(
    line.unit_price_cents,
    line.list_price_cents,
    ['list_price_cents'],
    ctx,
  );
}

// Eine Kombi-Zeile (ADR 0065, Nachtrag 2026-11-19): Menge 1, Kartenpreis gesetzt, Angebot und Name nur an der Gruppe;
// ihr Anteil am Kombipreis kann nach Rundung den Kartenpreis erreichen, nie uebersteigen.
function refineComboLine(line: FrozenPriceFields, ctx: z.core.$RefinementCtx): void {
  if (line.quantity !== 1) {
    ctx.addIssue({ code: 'custom', path: ['quantity'], message: 'combo line quantity is not 1' });
  }
  if (line.offer_id !== null || line.offer_name_snapshot !== null) {
    ctx.addIssue({ code: 'custom', path: ['offer_id'], message: 'combo line carries an offer' });
  }
  if (line.list_price_cents === null) {
    ctx.addIssue({
      code: 'custom',
      path: ['list_price_cents'],
      message: 'combo line without menu price',
    });
  } else if (line.unit_price_cents > line.list_price_cents) {
    ctx.addIssue({
      code: 'custom',
      path: ['unit_price_cents'],
      message: 'combo share above the menu price',
    });
  }
}

// Ein Angebot liegt unter dem Kartenpreis (`order_items_offer_price_ck`). Eine Regel fuer die gespeicherte Zeile und
// jede Lese-Form der Position, damit keine Form einen Stand zeigt, den die Datenbank nie annimmt. `path` zeigt auf den
// Kartenpreis in der jeweiligen Form. Paketintern, nicht ueber index.ts exportiert.
export function refineOfferBelowListPrice(
  unitPriceCents: number,
  listPriceCents: number | null,
  path: readonly string[],
  ctx: z.core.$RefinementCtx,
): void {
  if (listPriceCents !== null && !isBelowListPrice(unitPriceCents, listPriceCents)) {
    ctx.addIssue({
      code: 'custom',
      path: [...path],
      message: 'offer price not below the menu price',
    });
  }
}

// Eingefrorene Position (Klasse b). Text, Variante, Einzelpreis, Steuersatz und USt haengen nie an
// der aktuellen Karte. `revision`/`position_no` bilden die Fassung (append-only, FA-11).
export const OrderItemSchema = z
  .object({
    id: z.uuid(),
    order_id: z.uuid(),
    revision: z.number().int().positive(),
    position_no: z.number().int().positive(),
    item_name_snapshot: z.string().min(1),
    // Leer bei variantenlosem Artikel (Standardvariante) — der Preis kommt trotzdem aus der Variante.
    variant_name_snapshot: z.string().nullable().optional(),
    quantity: z.number().int().positive(),
    unit_price_cents: NonNegativeCentsSchema,
    tax_rate: TaxRateSchema,
    // Enthaltene USt je Position (Bauannahme brutto, offene Frage S1, siehe price.ts).
    tax_cents: NonNegativeCentsSchema.nullable().optional(),
    // Pflicht (leer erlaubt) wie die Spalte: die Wahl je Gruppe mit ihrem Aufpreis (ADR 0055).
    choices_snapshot: z.array(ChoiceSnapshotSchema),
    // Pflicht (leer erlaubt), wie die Spalte `NOT NULL DEFAULT '[]'`: Schema und Zeile haben denselben
    // Zustandsraum, und `line_total` ist aus Einzelpreis + Extras immer nachrechenbar.
    options_snapshot: z.array(OptionSnapshotSchema),
    // Pflicht wie `options_snapshot`: Ein fehlender Ausgleich wuerde sonst still zu 0. Mit ihm bleibt
    // `line_total = (unit_price + Σ Aufpreis − credit) × quantity` nachrechenbar (ADR 0049).
    removals_snapshot: z.array(RemovalSnapshotSchema),
    credit_cents: NonNegativeCentsSchema,
    line_total_cents: NonNegativeCentsSchema,
    // Angebotsstand (ADR 0065 Punkt 4): Pflicht ohne Vorgabewert, ohne Angebot alle drei `null`. `unit_price_cents`
    // ist dann der Angebotspreis, `list_price_cents` der Kartenpreis; `line_total` rechnet nur mit dem Einzelpreis.
    // Dieselben Feldregeln wie `OfferSnapshotSchema`, flach wie die Spalten.
    offer_id: OFFER.offer_id.nullable(),
    offer_name_snapshot: OFFER.name.nullable(),
    // Ohne Gruppe liegt ein Angebot unter dem Kartenpreis, der ist also mindestens 1 Cent (`refineFrozenPrice`). Eine
    // Kombi-Zeile darf ein Gericht mit Kartenpreis 0 tragen; ihr Anteil ist dann 0.
    list_price_cents: NonNegativeCentsSchema.nullable(),
    // Kombi-Gruppe derselben Fassung (ADR 0065, Nachtrag 2026-11-19): Pflicht ohne Vorgabewert, `null` ohne Kombi.
    // Mit Gruppe ist `unit_price_cents` der Anteil am Kombipreis und `list_price_cents` der Kartenpreis.
    combo_group_no: ComboGroupNoSchema.nullable(),
  })
  .strict()
  .superRefine((line, ctx) => {
    refineCreditWithinExtras(line.options_snapshot, line.credit_cents, ctx);
    refineFrozenLineTotal(line, line.options_snapshot, line.choices_snapshot, ctx);
    refineFrozenPrice(line, ctx);
  });
export type OrderItem = z.infer<typeof OrderItemSchema>;

// Kombi-Gruppe je Fassung (ADR 0065, Nachtrag 2026-11-19), eingefroren wie die Positionen: Angebot, Kopie seines
// Namens, Kombipreis und die Summe der Kartenpreise der gebundenen Zeilen (ohne Wahl und Extras). Eine Kombi wirkt nur
// unter dieser Summe, wie `order_combo_groups_combo_below_list_ck`. Dass die Anteile der Zeilen zusammen den Kombipreis
// ergeben, sichert der Kern; diese Form sieht nur die Gruppe.
export const OrderComboGroupSchema = z
  .object({
    id: z.uuid(),
    order_id: z.uuid(),
    revision: z.number().int().positive(),
    group_no: ComboGroupNoSchema,
    offer_id: z.uuid(),
    offer_name_snapshot: FrozenComboNameSchema,
    combo_price_cents: PositiveCentsSchema,
    list_price_sum_cents: PositiveCentsSchema,
  })
  .strict()
  .refine((group) => isBelowListPrice(group.combo_price_cents, group.list_price_sum_cents), {
    path: ['combo_price_cents'],
    message: 'combo price not below the sum of menu prices',
  });
export type OrderComboGroup = z.infer<typeof OrderComboGroupSchema>;

// Personendaten einer Bestellung (Klasse a, ADR 0016) — 1:0..1 zu `orders`. Die Zeile existiert NUR,
// wenn irgendein Feld gesetzt ist (Mitnehmen ohne Angaben → keine Zeile, nichts zu loeschen). Alle
// Felder nullable: ein Name wird je Bestellart/Einstellung nur erwartet, nie erzwungen (Q62).
// Nie in Ereignissen, Logs, Fehlermeldungen oder URLs.
// Die `delivery_*`-Spalten fehlen hier bewusst: diese Form bleibt adressfrei. Der Lesepfad der
// Uebersicht hat sein eigenes Detail-Schema mit Adresse (`OrderDetailSchema` in http/order-reads.ts);
// die Eingabeformen sind `DeliveryAddressSchema` und, nur beim Anlegen, `DeliveryAddressWithGapsSchema`.
export const OrderCustomerDetailsSchema = z
  .object({
    order_id: z.uuid(),
    contact_name: z.string().min(1).nullable().optional(),
    contact_phone: z.string().min(1).nullable().optional(),
    note: z.string().min(1).nullable().optional(),
  })
  .strict();
export type OrderCustomerDetails = z.infer<typeof OrderCustomerDetailsSchema>;
