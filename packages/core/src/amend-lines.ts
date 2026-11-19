import { sql, type Tx } from '@fluvo/db';
import {
  OrderComboGroupSchema,
  OrderItemSchema,
  TaxRateSchema,
  type Actor,
  type ChosenComboGroup,
  type ChosenCombos,
  type ComboCarryRejection,
  type ComboChoice,
  type CreateOrderItem,
  type RejectedGoods,
} from '@fluvo/schemas';
import {
  carriedQuantityNeedsDish,
  keepsComboQuantity,
  mayCarryQuantity,
} from './carried-quantity-rule.js';
import { chooseCombosOn } from './combo-choice.js';
import type { OfferDay, OffersOnDay } from './offer-pricing.js';
import { readDailyPriceOffers } from './offer-reads.js';
import { resolveOrderLines, type OrderLinesResult } from './order-lines.js';
import {
  computedTotalOf,
  freezeOrderLines,
  type FrozenOrder,
  type FrozenOrderLine,
} from './order-pricing.js';
import {
  checkRevisionCombos,
  frozenComboOf,
  frozenOfferOf,
  type RevisionComboGroup,
  type RevisionLine,
} from './order-revision-write.js';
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
  combo_group_no: string | number | null;
};

// Die Kombi-Gruppen einer Fassung (ADR 0065, Nachtrag 2026-11-19), nach Nummer. Eine Gruppe, die ihre Form nicht
// haelt, ist eine verletzte Invariante; die Meldung nennt keine Inhalte.
async function readRevisionComboGroups(
  tx: Tx,
  orderId: string,
  revision: number,
): Promise<readonly RevisionComboGroup[]> {
  const res = await tx.execute<Record<string, unknown>>(sql`
    select id, order_id, revision, group_no, offer_id, offer_name_snapshot, combo_price_cents, list_price_sum_cents
      from order_combo_groups
     where tenant_id = ${TENANT} and order_id = ${orderId} and revision = ${revision}
     order by group_no
  `);
  return res.rows.map((row) => {
    const group = OrderComboGroupSchema.safeParse(row);
    if (!group.success) throw new Error('order revision: combo group invalid (invariant)');
    return {
      group_no: group.data.group_no,
      offer_id: group.data.offer_id,
      name: group.data.offer_name_snapshot,
      combo_price_cents: group.data.combo_price_cents,
      list_price_sum_cents: group.data.list_price_sum_cents,
    };
  });
}

// Eine Fassung, wie sie gelesen wird: ihre Zeilen in Reihenfolge und ihre Kombi-Gruppen nach Nummer.
export interface StoredRevision {
  readonly lines: readonly RevisionLine[];
  readonly comboGroups: readonly RevisionComboGroup[];
}

// Tenant, Bestellung und Fassung binden die Abfrage: Eine Zeile einer anderen Bestellung oder eines anderen
// Restaurants ist ueber eine Positionsnummer nie erreichbar (Regel 6, zusaetzlich zur RLS). Die Kombi-Gruppen der
// Fassung muessen zu ihren Zeilen passen (`checkRevisionCombos`); sie kommen mit, damit niemand sie ein zweites Mal
// liest.
export async function readRevision(
  tx: Tx,
  orderId: string,
  revision: number,
): Promise<StoredRevision> {
  const res = await tx.execute<ItemRow>(sql`
    select position_no, item_name_snapshot, item_number_snapshot, variant_name_snapshot, quantity,
           unit_price_cents, tax_rate, tax_cents, choices_snapshot, options_snapshot, removals_snapshot, credit_cents,
           line_total_cents, offer_id, offer_name_snapshot, list_price_cents, combo_group_no
      from order_items
     where tenant_id = ${TENANT} and order_id = ${orderId} and revision = ${revision}
     order by position_no
  `);
  const lines = res.rows.map((r): RevisionLine => {
    const prices = {
      offer_id: r.offer_id,
      offer_name_snapshot: r.offer_name_snapshot,
      list_price_cents: r.list_price_cents,
      unit_price_cents: Number(r.unit_price_cents),
      combo_group_no: r.combo_group_no,
    };
    return {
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
      offer: frozenOfferOf(prices),
      combo: frozenComboOf(prices),
    };
  });
  const comboGroups = await readRevisionComboGroups(tx, orderId, revision);
  checkRevisionCombos(comboGroups, lines);
  return { lines, comboGroups };
}

export type AmendLineRequest =
  | { readonly kind: 'priced'; readonly item: CreateOrderItem }
  | {
      readonly kind: 'carried';
      readonly from_position_no: number;
      readonly quantity: number;
    };

// Was die Positionen einer Aenderung festlegen. Die Wahl neuer Kombis nimmt nur neue Positionen; waehlen darf nur das
// Personal (`actor` aus Sitzung oder Befehl).
export interface AmendLinesRequest {
  readonly lines: readonly AmendLineRequest[];
  readonly combos: readonly ComboChoice[];
  readonly actor: Actor | undefined;
}

// `is_holiday` wie in der Rechnung: der Feiertag am Geschaeftstag der Bestellung. Ohne neu bepreiste Position wird er
// nicht gelesen und ist `false`; dann gibt es nichts, worauf er wirkt. `combos`: alle Gruppen der neuen Fassung,
// zuerst die uebernommenen, dann die neu gewaehlten; ist die neue Wahl abgelehnt, deren Ablehnung, und die Waren
// rechnen ohne sie.
export type AmendLinesResult =
  | {
      readonly ok: true;
      readonly order: FrozenOrder;
      readonly is_holiday: boolean;
      readonly combos: ChosenCombos;
    }
  // Mit Stelle (0-basiert) der ersten abgelehnten Position der Eingabe.
  | RejectedGoods
  // Der Verweis zeigt auf eine Position, die es in der Fassung nicht gibt.
  | { readonly ok: false; readonly error: 'carried_position_missing' }
  // Eine Kombi-Gruppe geht nicht als Ganzes mit.
  | ComboCarryRejection;

const SNAPSHOT = OrderItemSchema.shape;

// Die eingefrorene Zeile mit der gewuenschten Menge. Der Stueckpreis kommt aus der Zeile selbst, nie aus der Karte;
// bei gleicher Menge bleibt auch die Steuer wortgleich, sonst wird sie auf den neuen Zeilenbetrag gerechnet. `groupNo`:
// die Nummer ihrer Kombi-Gruppe in der neuen Fassung.
function carriedLineOf(
  row: RevisionLine,
  quantity: number,
  groupNo: number | undefined,
): FrozenOrderLine {
  if (row.line_total_cents % row.quantity !== 0) {
    throw new Error('amend: eingefrorene Zeile ohne ganzzahligen Stueckpreis (Invariante)');
  }
  const pieceTotal = row.line_total_cents / row.quantity;
  const lineTotal = priceLine(pieceTotal, quantity);
  const taxRate = TaxRateSchema.parse(row.tax_rate);
  const unchanged = quantity === row.quantity && row.tax_cents !== null;
  if ((row.combo === null) !== (groupNo === undefined)) {
    throw new Error('amend: Kombi-Zeile ohne uebernommene Gruppe (Invariante)');
  }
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
    // Der Angebotsstand bleibt wortgleich (ADR 0065 Punkt 5), ebenso Anteil und Kartenpreis einer Kombi-Zeile.
    ...(row.offer === null ? {} : { offer: row.offer }),
    ...(row.combo === null || groupNo === undefined
      ? {}
      : {
          combo: {
            group_no: groupNo,
            list_price_cents: row.combo.list_price_cents,
          },
        }),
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

type CarriedGroups =
  | {
      readonly ok: true;
      // Die uebernommenen Gruppen, neu nummeriert ab 1 in der Ordnung ihrer alten Nummer, mit ihren Stuecken an den
      // Stellen der Eingabe.
      readonly groups: readonly ChosenComboGroup[];
      // Alte Nummer → neue Nummer.
      readonly renumbered: ReadonlyMap<number, number>;
    }
  | ComboCarryRejection;

function partiallyCarried(itemIndex: number): ComboCarryRejection {
  return { ok: false, error: 'combo_partially_carried', item_index: itemIndex };
}

// Eine Kombi-Gruppe geht nur als Ganzes mit (ADR 0065, Nachtrag 2026-11-19): jede ihrer Zeilen per Verweis und mit
// unveraenderter Menge (`keepsComboQuantity`). Dann wird sie eingefroren kopiert, gleich ob die Kombi inzwischen aus,
// entfernt oder geaendert ist: Die Gruppe traegt nur Kopien. Eine Gruppe ohne einen einzigen Verweis ist aufgeloest
// oder entfernt.
function carriedGroupsOf(
  requests: readonly AmendLineRequest[],
  frozen: ReadonlyMap<number, RevisionLine>,
  groups: readonly RevisionComboGroup[],
): CarriedGroups {
  const pieces = new Map<number, ChosenComboGroup['pieces'][number][]>();
  for (const [index, request] of requests.entries()) {
    if (request.kind !== 'carried') continue;
    const row = frozen.get(request.from_position_no);
    if (row === undefined) throw new Error('amend: uebernommene Zeile fehlt (Invariante)');
    if (row.combo === null) continue;
    const facts = { frozenQuantity: row.quantity, requestedQuantity: request.quantity };
    if (!keepsComboQuantity(facts)) return partiallyCarried(index);
    const ofGroup = pieces.get(row.combo.group_no) ?? [];
    ofGroup.push({
      item_index: index,
      list_price_cents: row.combo.list_price_cents,
      share_cents: row.unit_price_cents,
    });
    pieces.set(row.combo.group_no, ofGroup);
  }
  const sizes = new Map<number, number>();
  for (const row of frozen.values()) {
    if (row.combo !== null) sizes.set(row.combo.group_no, (sizes.get(row.combo.group_no) ?? 0) + 1);
  }
  const carried: ChosenComboGroup[] = [];
  const renumbered = new Map<number, number>();
  for (const group of groups) {
    const ofGroup = pieces.get(group.group_no);
    if (ofGroup === undefined) continue;
    if (ofGroup.length !== sizes.get(group.group_no)) {
      return partiallyCarried(Math.min(...ofGroup.map((piece) => piece.item_index)));
    }
    const groupNo = carried.length + 1;
    renumbered.set(group.group_no, groupNo);
    carried.push({
      ...group,
      group_no: groupNo,
      pieces: [...ofGroup].sort((a, b) => a.item_index - b.item_index),
    });
  }
  return { ok: true, groups: carried, renumbered };
}

// Die uebernommenen Zeilen je Stelle der Eingabe, oder die Stelle der ersten, deren Menge die Regel nicht zulaesst.
async function carryLines(
  tx: Tx,
  requests: readonly AmendLineRequest[],
  frozen: ReadonlyMap<number, RevisionLine>,
  renumbered: ReadonlyMap<number, number>,
): Promise<
  | { readonly ok: true; readonly lines: ReadonlyMap<number, FrozenOrderLine> }
  | { readonly ok: false; readonly item_index: number }
> {
  const lines = new Map<number, FrozenOrderLine>();
  for (const [index, request] of requests.entries()) {
    if (request.kind !== 'carried') continue;
    const row = frozen.get(request.from_position_no);
    if (row === undefined) throw new Error('amend: uebernommene Zeile fehlt (Invariante)');
    const facts = {
      frozenQuantity: row.quantity,
      requestedQuantity: request.quantity,
    };
    // Die Karte wird nur gelesen, wenn die Regel danach fragt: unveraendert und weniger nie.
    const available = carriedQuantityNeedsDish(facts) ? await dishAvailable(tx, row) : true;
    if (mayCarryQuantity({ ...facts, dishAvailable: available }) !== 'allowed') {
      return { ok: false, item_index: index };
    }
    const groupNo = row.combo === null ? undefined : renumbered.get(row.combo.group_no);
    lines.set(index, carriedLineOf(row, request.quantity, groupNo));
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
    rejections.push({
      ok: false,
      error: 'item_unavailable',
      item_index: kept.item_index,
    });
  }
  const [first] = rejections.sort((a, b) => a.item_index - b.item_index);
  if (first === undefined) throw new Error('amend: Ablehnung ohne abgelehnte Position');
  return first;
}

// `on`: der gespeicherte Geschaeftstag der Bestellung (`orders.business_date`, nie die Uhr) und die Bestellart nach
// der Aenderung. So kostet eine nachgereichte Pizza, was sie am Tag der Bestellung gekostet haette, gleich wann
// geaendert wird; ebenso gilt eine neu gewaehlte Kombi an diesem Tag.
export async function resolveAmendLines(
  tx: Tx,
  orderId: string,
  revision: number,
  request: AmendLinesRequest,
  on: OfferDay,
): Promise<AmendLinesResult> {
  const requests = request.lines;
  const carried = requests.filter((line): line is Carried => line.kind === 'carried');
  const frozen = new Map<number, RevisionLine>();
  let storedGroups: readonly RevisionComboGroup[] = [];
  if (carried.length > 0) {
    const stored = await readRevision(tx, orderId, revision);
    for (const row of stored.lines) frozen.set(row.position_no, row);
    storedGroups = stored.comboGroups;
  }
  if (carried.some((line) => !frozen.has(line.from_position_no))) {
    return { ok: false, error: 'carried_position_missing' };
  }
  const carriedGroups = carriedGroupsOf(requests, frozen, storedGroups);
  if (!carriedGroups.ok) return carriedGroups;

  // Die vollen Positionen behalten ihre Stelle in der Eingabe, damit eine Ablehnung die richtige nennt.
  const pricedAt: number[] = [];
  const pricedItems: CreateOrderItem[] = [];
  requests.forEach((line, index) => {
    if (line.kind !== 'priced') return;
    pricedAt.push(index);
    pricedItems.push(line.item);
  });
  // Einmal je Rechnung gelesen, nicht je Position, und gar nicht, wenn nichts neu bepreist wird. Uebernommene Zeilen
  // fragen die Angebote nie: Sie behalten ihren eingefrorenen Preis, auch wenn das Angebot inzwischen aus, teurer oder
  // entfernt ist oder die neue Bestellart nicht mehr erlaubt.
  const offers: OffersOnDay =
    pricedItems.length === 0
      ? { offers: [], is_holiday: false }
      : await readDailyPriceOffers(tx, on.business_date);
  const priced = await resolveOrderLines(tx, pricedItems, { ...offers, on });
  const kept = await carryLines(tx, requests, frozen, carriedGroups.renumbered);

  if (!priced.ok || !kept.ok) return firstRejectionOf(priced, pricedAt, kept);

  const fresh = freezeOrderLines(priced.lines).lines;
  const lines = requests.map((_, index) => {
    const line = kept.lines.get(index) ?? fresh[pricedAt.indexOf(index)];
    if (line === undefined) throw new Error('amend: Position ohne Zeile (Invariante)');
    return line;
  });
  const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
  const order: FrozenOrder = {
    lines,
    subtotal_cents: subtotal,
    total_cents: computedTotalOf({
      subtotal_cents: subtotal,
      delivery_fee_cents: null,
    }),
    tax_cents: lines.reduce((sum, line) => sum + line.tax_cents, 0),
  };
  // Neue Kombis hinter den uebernommenen Gruppen, auf den neuen Positionen.
  const chosen = await chooseCombosOn(tx, order, {
    choices: request.combos,
    actor: request.actor,
    day: { on, is_holiday: offers.is_holiday },
    carried: carriedGroups.groups,
  });
  return chosen.ok
    ? {
        ok: true,
        order: chosen.order,
        is_holiday: offers.is_holiday,
        combos: { ok: true, groups: chosen.groups },
      }
    : { ok: true, order, is_holiday: offers.is_holiday, combos: chosen };
}
