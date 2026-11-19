import { sql, type Tx } from '@fluvo/db';
import {
  OrderItemSchema,
  TaxRateSchema,
  type CreateOrderItem,
  type RejectedGoods,
} from '@fluvo/schemas';
import { carriedQuantityNeedsDish, mayCarryQuantity } from './carried-quantity-rule.js';
import type { OfferDay, OffersOnDay } from './offer-pricing.js';
import { readDailyPriceOffers } from './offer-reads.js';
import { resolveOrderLines, type OrderLinesResult } from './order-lines.js';
import {
  computedTotalOf,
  freezeOrderLines,
  type FrozenOrder,
  type FrozenOrderLine,
} from './order-pricing.js';
import { frozenOfferOf, type RevisionLine } from './order-revision-write.js';
import { includedTax, priceLine } from './price.js';
import { TENANT } from './sql-helpers.js';

// Positionen einer geaenderten Bestellung (ADR 0022, Nachtrag 2026-11-13): Eine uebernommene Position ist die
// eingefrorene Zeile der gueltigen Fassung, wortgleich kopiert und nie gegen die Karte aufgeloest; nur Menge und
// Betrag der Zeile folgen der Eingabe. Jede andere Position wird wie beim Anlegen gegen die aktuelle Karte
// aufgeloest, mit dem Tagespreis am Geschaeftstag der Bestellung (ADR 0065 Punkt 5). Speichern (`amendOrder`) und
// Vorschau (`previewAmendment`) rechnen beide hier, damit sie nie verschiedene Summen nennen.

type ItemRow = {
  position_no: string | number;
  item_name_snapshot: string;
  item_number_snapshot: string | null;
  variant_name_snapshot: string | null;
  quantity: string | number;
  unit_price_cents: string | number;
  tax_rate: string;
  tax_cents: string | number | null;
  choices_snapshot: unknown;
  options_snapshot: unknown;
  removals_snapshot: unknown;
  credit_cents: string | number;
  line_total_cents: string | number;
  offer_id: string | null;
  offer_name_snapshot: string | null;
  list_price_cents: string | number | null;
};

// Tenant, Bestellung und Fassung binden die Abfrage: Eine Zeile einer anderen Bestellung oder eines anderen
// Restaurants ist ueber eine Positionsnummer nie erreichbar (Regel 6, zusaetzlich zur RLS).
export async function readRevisionLines(
  tx: Tx,
  orderId: string,
  revision: number,
): Promise<readonly RevisionLine[]> {
  const res = await tx.execute<ItemRow>(sql`
    select position_no, item_name_snapshot, item_number_snapshot, variant_name_snapshot, quantity,
           unit_price_cents, tax_rate, tax_cents, choices_snapshot, options_snapshot, removals_snapshot, credit_cents,
           line_total_cents, offer_id, offer_name_snapshot, list_price_cents
      from order_items
     where tenant_id = ${TENANT} and order_id = ${orderId} and revision = ${revision}
     order by position_no
  `);
  return res.rows.map((r) => ({
    position_no: Number(r.position_no),
    item_name_snapshot: r.item_name_snapshot,
    item_number_snapshot: r.item_number_snapshot,
    variant_name_snapshot: r.variant_name_snapshot,
    quantity: Number(r.quantity),
    unit_price_cents: Number(r.unit_price_cents),
    tax_rate: r.tax_rate,
    tax_cents: r.tax_cents === null ? null : Number(r.tax_cents),
    choices_snapshot: r.choices_snapshot,
    options_snapshot: r.options_snapshot,
    removals_snapshot: r.removals_snapshot,
    credit_cents: Number(r.credit_cents),
    line_total_cents: Number(r.line_total_cents),
    offer: frozenOfferOf({
      offer_id: r.offer_id,
      offer_name_snapshot: r.offer_name_snapshot,
      list_price_cents: r.list_price_cents,
      unit_price_cents: Number(r.unit_price_cents),
    }),
  }));
}

export type AmendLineRequest =
  | { readonly kind: 'priced'; readonly item: CreateOrderItem }
  | { readonly kind: 'carried'; readonly from_position_no: number; readonly quantity: number };

// `is_holiday` wie in der Rechnung: der Feiertag am Geschaeftstag der Bestellung. Ohne neu bepreiste Position wird er
// nicht gelesen und ist `false`; dann gibt es nichts, worauf er wirkt.
export type AmendLinesResult =
  | { readonly ok: true; readonly order: FrozenOrder; readonly is_holiday: boolean }
  // Mit Stelle (0-basiert) der ersten abgelehnten Position der Eingabe.
  | RejectedGoods
  // Der Verweis zeigt auf eine Position, die es in der Fassung nicht gibt.
  | { readonly ok: false; readonly error: 'carried_position_missing' };

const SNAPSHOT = OrderItemSchema.shape;

// Die eingefrorene Zeile mit der gewuenschten Menge. Der Stueckpreis kommt aus der Zeile selbst, nie aus der Karte;
// bei gleicher Menge bleibt auch die Steuer wortgleich, sonst wird sie auf den neuen Zeilenbetrag gerechnet.
function carriedLineOf(row: RevisionLine, quantity: number): FrozenOrderLine {
  if (row.line_total_cents % row.quantity !== 0) {
    throw new Error('amend: eingefrorene Zeile ohne ganzzahligen Stueckpreis (Invariante)');
  }
  const pieceTotal = row.line_total_cents / row.quantity;
  const lineTotal = priceLine(pieceTotal, quantity);
  const taxRate = TaxRateSchema.parse(row.tax_rate);
  const unchanged = quantity === row.quantity && row.tax_cents !== null;
  return {
    item_name: row.item_name_snapshot,
    item_number: row.item_number_snapshot,
    variant_name: row.variant_name_snapshot,
    quantity,
    unit_price_cents: row.unit_price_cents,
    tax_rate: taxRate,
    piece_total_cents: pieceTotal,
    line_total_cents: lineTotal,
    tax_cents: unchanged ? row.tax_cents : includedTax(lineTotal, taxRate),
    // Die eigenen Belegdaten: Halten sie ihre Form nicht, ist das eine verletzte Invariante und wird geworfen.
    choices_snapshot: SNAPSHOT.choices_snapshot.parse(row.choices_snapshot),
    options_snapshot: SNAPSHOT.options_snapshot.parse(row.options_snapshot),
    removals_snapshot: SNAPSHOT.removals_snapshot.parse(row.removals_snapshot),
    credit_cents: row.credit_cents,
    // Der Angebotsstand bleibt wortgleich (ADR 0065 Punkt 5).
    ...(row.offer === null ? {} : { offer: row.offer }),
  };
}

// Steht das Gericht der eingefrorenen Zeile heute eindeutig auf der Karte und ist zu haben? Die Zeile traegt keine
// Karten-ID, nur Texte: gesucht wird ueber die Nummer, ohne Nummer ueber den Namen, wie die Annahme es beim Oeffnen
// der Bestellung tut. Kein oder mehr als ein Treffer zaehlt als nicht zu haben; geraten wird nie.
async function dishAvailable(tx: Tx, row: RevisionLine): Promise<boolean> {
  const res =
    row.item_number_snapshot === null
      ? await tx.execute<{ available: boolean }>(sql`
          select available from menu_items
           where tenant_id = ${TENANT} and archived_at is null and name = ${row.item_name_snapshot}
           limit 2
        `)
      : await tx.execute<{ available: boolean }>(sql`
          select available from menu_items
           where tenant_id = ${TENANT} and archived_at is null
             and item_number = ${row.item_number_snapshot}
           limit 2
        `);
  return res.rows.length === 1 && res.rows[0]?.available === true;
}

type Carried = Extract<AmendLineRequest, { kind: 'carried' }>;

// Die uebernommenen Zeilen je Stelle der Eingabe, oder die Stelle der ersten, deren Menge die Regel nicht zulaesst.
async function carryLines(
  tx: Tx,
  requests: readonly AmendLineRequest[],
  frozen: ReadonlyMap<number, RevisionLine>,
): Promise<
  | { readonly ok: true; readonly lines: ReadonlyMap<number, FrozenOrderLine> }
  | { readonly ok: false; readonly item_index: number }
> {
  const lines = new Map<number, FrozenOrderLine>();
  for (const [index, request] of requests.entries()) {
    if (request.kind !== 'carried') continue;
    const row = frozen.get(request.from_position_no);
    if (row === undefined) throw new Error('amend: uebernommene Zeile fehlt (Invariante)');
    const facts = { frozenQuantity: row.quantity, requestedQuantity: request.quantity };
    // Die Karte wird nur gelesen, wenn die Regel danach fragt: unveraendert und weniger nie.
    const available = carriedQuantityNeedsDish(facts) ? await dishAvailable(tx, row) : true;
    if (mayCarryQuantity({ ...facts, dishAvailable: available }) !== 'allowed') {
      return { ok: false, item_index: index };
    }
    lines.set(index, carriedLineOf(row, request.quantity));
  }
  return { ok: true, lines };
}

// Die erste abgelehnte Position der Eingabe zaehlt, gleich welcher Art sie ist.
function firstRejectionOf(
  priced: OrderLinesResult,
  pricedAt: readonly number[],
  kept: { readonly ok: true } | { readonly ok: false; readonly item_index: number },
): RejectedGoods {
  const rejections: RejectedGoods[] = [];
  if (!priced.ok) {
    const at = pricedAt[priced.item_index];
    if (at === undefined) throw new Error('amend: Ablehnung ohne Stelle (Invariante)');
    rejections.push({ ok: false, error: priced.error, item_index: at });
  }
  if (!kept.ok) {
    rejections.push({ ok: false, error: 'item_unavailable', item_index: kept.item_index });
  }
  const [first] = rejections.sort((a, b) => a.item_index - b.item_index);
  if (first === undefined) throw new Error('amend: Ablehnung ohne abgelehnte Position');
  return first;
}

// `on`: der gespeicherte Geschaeftstag der Bestellung (`orders.business_date`, nie die Uhr) und die Bestellart nach
// der Aenderung. So kostet eine nachgereichte Pizza, was sie am Tag der Bestellung gekostet haette, gleich wann
// geaendert wird.
export async function resolveAmendLines(
  tx: Tx,
  orderId: string,
  revision: number,
  requests: readonly AmendLineRequest[],
  on: OfferDay,
): Promise<AmendLinesResult> {
  const carried = requests.filter((request): request is Carried => request.kind === 'carried');
  const frozen = new Map<number, RevisionLine>();
  if (carried.length > 0) {
    for (const row of await readRevisionLines(tx, orderId, revision)) {
      frozen.set(row.position_no, row);
    }
  }
  if (carried.some((request) => !frozen.has(request.from_position_no))) {
    return { ok: false, error: 'carried_position_missing' };
  }

  // Die vollen Positionen behalten ihre Stelle in der Eingabe, damit eine Ablehnung die richtige nennt.
  const pricedAt: number[] = [];
  const pricedItems: CreateOrderItem[] = [];
  requests.forEach((request, index) => {
    if (request.kind !== 'priced') return;
    pricedAt.push(index);
    pricedItems.push(request.item);
  });
  // Einmal je Rechnung gelesen, nicht je Position, und gar nicht, wenn nichts neu bepreist wird. Uebernommene Zeilen
  // fragen die Angebote nie: Sie behalten ihren eingefrorenen Preis, auch wenn das Angebot inzwischen aus, teurer oder
  // entfernt ist oder die neue Bestellart nicht mehr erlaubt.
  const offers: OffersOnDay =
    pricedItems.length === 0
      ? { offers: [], is_holiday: false }
      : await readDailyPriceOffers(tx, on.business_date);
  const priced = await resolveOrderLines(tx, pricedItems, { ...offers, on });
  const kept = await carryLines(tx, requests, frozen);

  if (!priced.ok || !kept.ok) return firstRejectionOf(priced, pricedAt, kept);

  const fresh = freezeOrderLines(priced.lines).lines;
  const lines = requests.map((_, index) => {
    const line = kept.lines.get(index) ?? fresh[pricedAt.indexOf(index)];
    if (line === undefined) throw new Error('amend: Position ohne Zeile (Invariante)');
    return line;
  });
  const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
  return {
    ok: true,
    order: {
      lines,
      subtotal_cents: subtotal,
      total_cents: computedTotalOf({ subtotal_cents: subtotal, delivery_fee_cents: null }),
      tax_cents: lines.reduce((sum, line) => sum + line.tax_cents, 0),
    },
    is_holiday: offers.is_holiday,
  };
}
