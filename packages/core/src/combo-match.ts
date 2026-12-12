import {
  MAX_COMBO_PIECES,
  MAX_COMBO_SUGGESTIONS,
  type Cents,
  type ComboOffer,
  type ComboPart,
  type ComboSuggestion,
} from '@fluvo/schemas';
import {
  allocateComboPrice,
  isCents,
  priceComboLine,
  type ComboAllocationError,
  type ComboAllocationStrategy,
  type ComboLineInput,
  type ComboLinePrice,
  type ComboPricingError,
  type IncludedToppings,
} from './combo-pricing.js';
import { compareText } from './compare-text.js';
import {
  offerUnavailability,
  selectionCovers,
  type OfferPricing,
  type OfferTarget,
  type OfferUnavailability,
} from './offer-pricing.js';
import { effectiveUnitPriceCents, type OrderLineInput, type PricedPiece } from './order-pricing.js';

// Zuordnung und Vorschlag fuer Kombi-Angebote (ADR 0065 Punkte 5 und 6, Nachtrag 2026-11-19). Rein und
// deterministisch: keine Uhr, kein Zufall, das Ergebnis haengt nicht von der Reihenfolge der Angebote ab. Gewaehlt wird
// eine Kombi nur ausdruecklich; der Vorschlag aendert keinen Preis.

// Ein Bestandteil waehlt seine Gerichte wie ein Tagespreis (Kategorie + Groesse mit Ausnahmen, oder einzelne
// Gerichte). `quantity` Stuecke, `included_topping_count` inklusive Belaege je Stueck aus `included_toppings`. Nur nicht
// entfernte Bestandteile. Die Formen kommen aus dem Schema der Kombi (eine Definition); jeder Bestandteil ist zugleich
// eine Auswahl im Sinn von `selectionCovers`.
const includedToppingsOf = (part: ComboPart): IncludedToppings => ({
  count: part.included_topping_count,
  names: part.included_toppings,
});

// Die Grenze der Vorschlaege steht im Antwort-Schema der Vorschau (eine Definition).
export { MAX_COMBO_SUGGESTIONS };

// Geschaeftstag und Bestellart der Bestellung (Punkt 5) und ob der Tag ein eingetragener Feiertag ist.
export type ComboDay = Pick<OfferPricing, 'on' | 'is_holiday'>;

// Eine aufgeloeste Position: die Variante aus der Karte (Kartenpreis = `target.price_cents`) und die Zeile, wie sie
// ohne Kombi gerechnet wird (Einzelpreis gegebenenfalls schon der Tagespreis).
export interface ComboPosition {
  readonly target: OfferTarget;
  readonly line: PricedPiece & Pick<OrderLineInput, 'quantity'>;
}

// Ein Stueck der Kombi auf einer Position: `part_index` zeigt in `ComboOffer.parts`.
export interface ComboPiece {
  readonly item_index: number;
  readonly part_index: number;
}

// `invalid_count`: eine Stueckzahl oder inklusive Belag-Zahl der Kombi ist keine erlaubte Ganzzahl;
// `invalid_amount`: ein Betrag einer Position ist kein gueltiger Cent-Betrag.
export type ComboMatchError =
  | OfferUnavailability
  | 'position_unknown'
  | 'position_used_twice'
  | 'position_not_single'
  | 'mismatch'
  | ComboPricingError;

// Die Stuecke nach Position geordnet.
export type ComboMatch =
  | { readonly ok: true; readonly pieces: readonly ComboPiece[] }
  | { readonly ok: false; readonly error: ComboMatchError };

export type PricedComboPiece = ComboPiece & {
  readonly list_price_cents: Cents;
  readonly share_cents: Cents;
} & Omit<Extract<ComboLinePrice, { readonly ok: true }>, 'ok'>;

// `effect` wie bei der Verteilung: `not_cheaper` heisst, der Kombipreis liegt nicht unter der Summe der Kartenpreise
// und die Kombi wirkt nicht. Ob sie auch unter dem Preis ohne Kombi liegt (Tagespreis), sagen die beiden Summen.
export type ComboPrice =
  | {
      readonly ok: true;
      readonly effect: 'cheaper';
      // In der Reihenfolge der uebergebenen Stuecke.
      readonly pieces: readonly PricedComboPiece[];
      // Was die Stuecke mit Kombi kosten: Anteile plus Wahl, bezahlte Belaege und Extras, minus Ausgleich.
      readonly combo_total_cents: Cents;
      // Was dieselben Stuecke ohne Kombi kosten, mit Tagespreis, Extras und Ausgleich.
      readonly regular_total_cents: Cents;
    }
  | { readonly ok: true; readonly effect: 'not_cheaper' }
  | { readonly ok: false; readonly error: ComboAllocationError | ComboPricingError };

// Die Form eines Vorschlags kommt aus dem Antwort-Schema der Vorschau (eine Definition). `item_indexes` je Stueck eine
// Stelle, aufsteigend; eine Position mit mehreren Stuecken steht so oft darin, wie die Kombi Stuecke von ihr nimmt.
// `needs_split`: Eine benutzte Position hat Menge > 1 und muss erst in Positionen mit Menge 1 aufgeteilt werden,
// bevor die Kombi gewaehlt werden kann; ohne Aufteilung ist `item_indexes` die Wahl.
export type { ComboSuggestion };

function present<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

function at<T>(values: readonly T[], index: number): T {
  return present(values[index], 'combo assignment: index out of range');
}

export interface Piece {
  readonly part_index: number;
  readonly part: ComboPart;
}

type Pieces =
  | { readonly ok: true; readonly pieces: readonly Piece[] }
  | { readonly ok: false; readonly error: 'invalid_count' };

export function piecesOf(offer: ComboOffer): Pieces {
  const total = offer.parts.reduce((sum, part) => sum + part.quantity, 0);
  if (
    !offer.parts.every((part) => Number.isSafeInteger(part.quantity) && part.quantity >= 1) ||
    total > MAX_COMBO_PIECES
  ) {
    return { ok: false, error: 'invalid_count' };
  }
  return {
    ok: true,
    pieces: offer.parts.flatMap((part, part_index) =>
      Array.from({ length: part.quantity }, () => ({ part_index, part })),
    ),
  };
}

// Ein Platz fuer ein Stueck: eine Position mit Menge 1 ist ein Platz, eine mit Menge n bis zu n Plaetze. `split`: die
// Position muss vor der Wahl aufgeteilt werden. `rank`: die Platz-Nummer in der Reihenfolge der Positionen; sie bleibt,
// auch wenn die Zuordnung nur einen Teil der Plaetze ansieht (`bestSlots`).
export interface Slot {
  readonly item_index: number;
  readonly position: ComboPosition;
  readonly split: boolean;
  readonly rank: number;
}

interface Placement {
  readonly slot: Slot;
  readonly part_index: number;
}

function comparePlacements(a: Placement, b: Placement): number {
  return a.slot.item_index - b.slot.item_index || a.part_index - b.part_index;
}

function comboLineInput(position: ComboPosition, part: ComboPart, share: Cents): ComboLineInput {
  return {
    share_cents: share,
    choices: position.line.choices ?? [],
    options: position.line.options ?? [],
    removals: position.line.removals ?? [],
    included_toppings: includedToppingsOf(part),
  };
}

type SavingCost =
  | { readonly ok: true; readonly cents: number }
  | { readonly ok: false; readonly error: ComboPricingError };

// Was ein Stueck des Bestandteils auf der Position mit Kombi kostet, ohne seinen Anteil, minus was die Position ohne
// Kombi kostet. Die Anteile summieren sich immer zum Kombipreis, darum ist die Summe dieser Werte plus Kombipreis der
// Preis mit Kombi minus der Preis ohne — je kleiner, desto mehr spart der Gast. Gerechnet mit `priceComboLine`.
function savingCost(position: ComboPosition, part: ComboPart): SavingCost {
  const priced = priceComboLine(comboLineInput(position, part, 0));
  if (!priced.ok) return priced;
  return { ok: true, cents: priced.piece_total_cents - effectiveUnitPriceCents(position.line) };
}

// `savingCost` je Bestandteil und Position, einmal gerechnet: Er haengt nur von beiden ab, nicht von den noch freien
// Stuecken, und der Vorschlag fragt ihn ueber alle Runden immer wieder.
export type CostOf = (part: ComboPart, position: ComboPosition) => SavingCost;

export function memoizedCosts(): CostOf {
  const costs = new Map<ComboPart, Map<ComboPosition, SavingCost>>();
  return (part, position) => {
    const byPosition = costs.get(part) ?? new Map<ComboPosition, SavingCost>();
    costs.set(part, byPosition);
    const cost = byPosition.get(position) ?? savingCost(position, part);
    byPosition.set(position, cost);
    return cost;
  };
}

// Wonach zuerst zugeordnet wird: `saving` nach der Ersparnis; `list_price` nach der hoechsten Summe der Kartenpreise
// (damit liegt der Kombipreis am ehesten darunter und die Kombi wirkt), bei gleicher Summe nach der Ersparnis.
export type AssignBy = 'saving' | 'list_price';

function magnitudeOf(value: bigint): bigint {
  return value < 0n ? -value : value;
}

// Ungarische Methode (Kuhn-Munkres mit Potentialen) fuer `cost.length` Zeilen <= `columns` Spalten: je Zeile eine
// eigene Spalte, Summe minimal. Rechnet mit BigInt, damit die gestaffelten Gleichstands-Stufen exakt bleiben. Bei
// gleicher Summe entscheidet die feste Reihenfolge der Zeilen und Spalten.
function minCostColumns(cost: readonly (readonly bigint[])[], columns: number): number[] {
  const rows = cost.length;
  const magnitude = cost.flat().reduce((sum, value) => sum + magnitudeOf(value), 0n);
  // Groesser als jeder reduzierte Kostenwert.
  const infinity = (magnitude + 1n) << 64n;
  const u = Array<bigint>(rows + 1).fill(0n);
  const v = Array<bigint>(columns + 1).fill(0n);
  const owner = Array<number>(columns + 1).fill(0);
  const way = Array<number>(columns + 1).fill(0);
  for (let row = 1; row <= rows; row++) {
    owner[0] = row;
    let j0 = 0;
    const minv = Array<bigint>(columns + 1).fill(infinity);
    const used = Array<boolean>(columns + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = at(owner, j0);
      let delta = infinity;
      let j1 = 0;
      for (let j = 1; j <= columns; j++) {
        if (at(used, j)) continue;
        const reduced = at(at(cost, i0 - 1), j - 1) - at(u, i0) - at(v, j);
        if (reduced < at(minv, j)) {
          minv[j] = reduced;
          way[j] = j0;
        }
        if (at(minv, j) < delta) {
          delta = at(minv, j);
          j1 = j;
        }
      }
      for (let j = 0; j <= columns; j++) {
        if (at(used, j)) {
          const r = at(owner, j);
          u[r] = at(u, r) + delta;
          v[j] = at(v, j) - delta;
        } else {
          minv[j] = at(minv, j) - delta;
        }
      }
      j0 = j1;
    } while (at(owner, j0) !== 0);
    do {
      const previous = at(way, j0);
      owner[j0] = at(owner, previous);
      j0 = previous;
    } while (j0 !== 0);
  }
  const columnOf = Array<number>(rows).fill(0);
  for (let j = 1; j <= columns; j++) {
    const r = at(owner, j);
    if (r !== 0) columnOf[r - 1] = j - 1;
  }
  return columnOf;
}

type Assignment =
  | { readonly ok: true; readonly placements: readonly Placement[] }
  | { readonly ok: false; readonly error: 'mismatch' | ComboPricingError };

// Jedes Stueck auf einen eigenen passenden Platz nach `by`. Mit `saving` zahlt der Gast am
// wenigsten (ADR 0065, Nachtrag 2026-11-19): Passt eine Position auf Bestandteile mit verschiedenen inklusiven
// Belaegen, entscheidet der Preis, nicht die Suchreihenfolge. Nach den beiden Kosten-Stufen gilt bei Gleichstand:
// moeglichst wenige Positionen mit Menge > 1 (keine Aufteilung noetig), dann die kleinste Summe der Platz-Nummern (eine
// Vorliebe fuer fruehere Plaetze), dann mit `orderParts` je Platz in Reihenfolge der kleinere Bestandteil.
// Die Stufen sind so gestaffelt, dass keine untere eine obere ueberstimmt; die letzte waechst mit der Zahl der Plaetze
// hoch, darum nur bei der Wahl (hoechstens `MAX_COMBO_PIECES` Plaetze).
export function assignPieces(
  pieces: readonly Piece[],
  slots: readonly Slot[],
  by: AssignBy,
  orderParts: boolean,
  costOf: CostOf,
): Assignment {
  if (pieces.length === 0 || slots.length < pieces.length) return { ok: false, error: 'mismatch' };
  const n = BigInt(pieces.length);
  const m = BigInt(Math.max(...slots.map((slot) => slot.rank)) + 1);
  // Je Platz eine Ziffer: der Teil-Index zur Basis der Teil-Zahl, fruehere Plaetze an hoeheren Stellen.
  const partBase = BigInt(Math.max(...pieces.map((piece) => piece.part_index)) + 1);
  const rankScale = orderParts ? partBase ** m : 1n;
  const splitScale = (n * m + 1n) * rankScale;
  // Alle Gleichstands-Stufen zusammen bleiben unter `tieScale`.
  const tieScale = (n + 1n) * splitScale;
  const allowed: boolean[][] = [];
  const cells: { primary: bigint; secondary: bigint; tie: bigint }[][] = [];
  for (const piece of pieces) {
    const allowedRow: boolean[] = [];
    const row: { primary: bigint; secondary: bigint; tie: bigint }[] = [];
    for (const slot of slots) {
      const { rank } = slot;
      const covered = selectionCovers(piece.part, slot.position.target);
      allowedRow.push(covered);
      if (!covered) {
        row.push({ primary: 0n, secondary: 0n, tie: 0n });
        continue;
      }
      // Einzel- und Kartenpreis prueft `priceComboLine` nicht; BigInt nimmt nur ganze Zahlen.
      const { position } = slot;
      if (!isCents(position.line.unit_price_cents) || !isCents(position.target.price_cents)) {
        return { ok: false, error: 'invalid_amount' };
      }
      const cost = costOf(piece.part, position);
      if (!cost.ok) return cost;
      const partDigit = orderParts
        ? BigInt(piece.part_index) * partBase ** (m - 1n - BigInt(rank))
        : 0n;
      row.push({
        primary: BigInt(by === 'saving' ? cost.cents : -position.target.price_cents),
        secondary: by === 'saving' ? 0n : BigInt(cost.cents),
        tie: (slot.split ? splitScale : 0n) + BigInt(rank) * rankScale + partDigit,
      });
    }
    allowed.push(allowedRow);
    cells.push(row);
  }
  // Zwei Zuordnungen unterscheiden sich in der Summe der zweiten Stufe um hoechstens 2 n mal deren groessten Betrag;
  // darueber liegt die erste Stufe.
  const secondaryMax = cells.flat().reduce((max, cell) => {
    const size = magnitudeOf(cell.secondary);
    return size > max ? size : max;
  }, 0n);
  const primaryScale = (2n * n * secondaryMax + 1n) * tieScale;
  const matrix = cells.map((row) =>
    row.map((cell) => cell.primary * primaryScale + cell.secondary * tieScale + cell.tie),
  );
  // Ein verbotenes Paar ist teurer als jede Zuordnung ohne: Es wird nur genommen, wenn es keine solche gibt.
  const magnitude = matrix.flat().reduce((sum, value) => sum + magnitudeOf(value), 0n);
  const forbidden = 2n * magnitude + 1n;
  const priced = matrix.map((row, i) =>
    row.map((value, j) => (at(at(allowed, i), j) ? value : forbidden)),
  );
  const columns = minCostColumns(priced, slots.length);
  if (columns.some((column, i) => !at(at(allowed, i), column))) {
    return { ok: false, error: 'mismatch' };
  }
  return {
    ok: true,
    placements: columns
      .map((column, i) => ({ slot: at(slots, column), part_index: at(pieces, i).part_index }))
      .sort(comparePlacements),
  };
}

// Prueft eine gewaehlte Zuordnung: Kombi aktiv, am Geschaeftstag und fuer die Bestellart freigegeben; jede genannte
// Position genau einmal, mit Menge 1, und alle zusammen fuellen jedes Stueck jedes Bestandteils genau einmal. Die
// Reihenfolge der genannten Positionen spielt keine Rolle; welches Stueck auf welche Position kommt, bestimmt der
// geringste Preis fuer den Gast, bei Gleichstand der kleinere Bestandteil auf der frueheren Position. Den Preis selbst
// rechnet `priceCombo`.
export function matchCombo(
  offer: ComboOffer,
  positions: readonly ComboPosition[],
  itemIndexes: readonly number[],
  day: ComboDay,
): ComboMatch {
  const unavailable = offerUnavailability(offer, day);
  if (unavailable !== null) return { ok: false, error: unavailable };
  if (itemIndexes.length > MAX_COMBO_PIECES) return { ok: false, error: 'mismatch' };
  const sorted = [...itemIndexes].sort((a, b) => a - b);
  // Eine Stelle ausserhalb der Bestellung (auch negativ oder gebrochen) findet keine Position.
  // Ohne fehlende Position ist die Platz-Nummer die Stelle in `sorted`.
  const slots = sorted.flatMap((item_index, rank) => {
    const position = positions[item_index];
    return position === undefined ? [] : [{ item_index, position, split: false, rank }];
  });
  if (slots.length !== sorted.length) return { ok: false, error: 'position_unknown' };
  if (new Set(sorted).size !== sorted.length) return { ok: false, error: 'position_used_twice' };
  if (slots.some((slot) => slot.position.line.quantity !== 1)) {
    return { ok: false, error: 'position_not_single' };
  }
  const pieces = piecesOf(offer);
  if (!pieces.ok) return pieces;
  if (pieces.pieces.length !== slots.length) return { ok: false, error: 'mismatch' };
  const assigned = assignPieces(pieces.pieces, slots, 'saving', true, memoizedCosts());
  if (!assigned.ok) return assigned;
  return {
    ok: true,
    pieces: assigned.placements.map((p) => ({
      item_index: p.slot.item_index,
      part_index: p.part_index,
    })),
  };
}

// Feste Breite, damit die Textordnung der Kennungen der Ordnung der Positionen entspricht; sie entscheidet einen
// Gleichstand beim Rundungsrest der Verteilung. Das zweite Feld trennt die Stuecke einer Position mit Menge > 1.
const KEY_WIDTH = 6;
function pieceKey(itemIndex: number, occurrence: number): string {
  return `${String(itemIndex).padStart(KEY_WIDTH, '0')}/${String(occurrence).padStart(KEY_WIDTH, '0')}`;
}

// Was die Kombi auf die Stuecke bringt, ueber genau die Bausteine aus `combo-pricing.ts`: Verteilung nach der
// hereingereichten Methode, je Stueck `priceComboLine` mit den inklusiven Belaegen seines Bestandteils. Ein Tagespreis
// wirkt auf gebundenen Stuecken nicht; verteilt wird nach Kartenpreisen. Erwartet Stuecke aus `matchCombo` (oder vom
// Vorschlag); ein Stueck ausserhalb der Bestellung oder der Kombi ist ein Programmierfehler.
export function priceCombo(
  offer: Pick<ComboOffer, 'price_cents' | 'parts'>,
  positions: readonly ComboPosition[],
  pieces: readonly ComboPiece[],
  strategy: ComboAllocationStrategy,
): ComboPrice {
  const occurrences = new Map<number, number>();
  const bound = pieces.map((piece) => {
    const outside = 'priceCombo: piece outside the order or the combo';
    const position = present(positions[piece.item_index], outside);
    const part = present(offer.parts[piece.part_index], outside);
    const occurrence = occurrences.get(piece.item_index) ?? 0;
    occurrences.set(piece.item_index, occurrence + 1);
    return { piece, position, part, key: pieceKey(piece.item_index, occurrence) };
  });
  // Den Kartenpreis prueft die Verteilung, den Einzelpreis ohne Kombi niemand sonst.
  if (!bound.every((b) => isCents(b.position.line.unit_price_cents))) {
    return { ok: false, error: 'invalid_amount' };
  }
  const allocation = allocateComboPrice(
    offer.price_cents,
    bound.map((b) => ({ key: b.key, list_price_cents: b.position.target.price_cents })),
    strategy,
  );
  if (!allocation.ok || allocation.effect === 'not_cheaper') return allocation;
  const byKey = new Map(bound.map((b) => [b.key, b]));
  const priced: PricedComboPiece[] = [];
  for (const share of allocation.shares) {
    const b = present(byKey.get(share.key), 'priceCombo: allocation lost a piece');
    const line = priceComboLine(comboLineInput(b.position, b.part, share.share_cents));
    if (!line.ok) return line;
    priced.push({
      item_index: b.piece.item_index,
      part_index: b.piece.part_index,
      list_price_cents: share.list_price_cents,
      share_cents: share.share_cents,
      piece_total_cents: line.piece_total_cents,
      credit_cents: line.credit_cents,
      free_toppings: line.free_toppings,
      paid_toppings: line.paid_toppings,
      other_extras: line.other_extras,
      paid_extras_cents: line.paid_extras_cents,
    });
  }
  return {
    ok: true,
    effect: 'cheaper',
    pieces: priced,
    combo_total_cents: priced.reduce((sum, p) => sum + p.piece_total_cents, 0),
    regular_total_cents: bound.reduce(
      (sum, b) => sum + effectiveUnitPriceCents(b.position.line),
      0,
    ),
  };
}

function indexesKey(indexes: readonly number[]): string {
  return indexes.map((index) => String(index).padStart(KEY_WIDTH, '0')).join(',');
}

// Groesste Ersparnis, dann Name und ID nach Code-Unit, zuletzt die Positionen: eine totale Ordnung, auf jedem Rechner
// gleich.
function compareSuggestions(a: ComboSuggestion, b: ComboSuggestion): number {
  return (
    b.saving_cents - a.saving_cents ||
    compareText(a.name, b.name) ||
    compareText(a.offer_id, b.offer_id) ||
    compareText(indexesKey(a.item_indexes), indexesKey(b.item_indexes))
  );
}

export function coversPosition(offer: ComboOffer, position: ComboPosition): boolean {
  return offer.parts.some((part) => selectionCovers(part, position.target));
}

type SlotChoice =
  | { readonly ok: true; readonly slots: readonly Slot[] }
  | { readonly ok: false; readonly error: 'invalid_amount' | ComboPricingError };

// Hoechstens so viele Plaetze sieht eine Zuordnung des Vorschlags an. Die Zuordnung rechnet etwa Stuecke mal Stuecke
// mal Plaetze; `bestSlots` beschraenkt die Plaetze ohne Verlust auf (Zahl der Bestandteile) x (Zahl der Stuecke), bei
// zwanzig verschiedenen Bestandteilen also bis zu 400. Die Grenze haelt jede Zuordnung unabhaengig von der Form der
// Kombi klein. Bis (Zahl der Bestandteile) x (Zahl der Stuecke) <= 40 greift sie nie, etwa bei „2 Pizzen, Salat, Cola"
// (3 x 4) oder „20 Pizzen" (1 x 20). Nur bei groesseren Kombis kann ein Vorschlag fehlen oder weniger sparen als
// moeglich; gewaehlt wird ohnehin ausdruecklich, und die Wahl (`matchCombo`) prueft der Server ohne diese Grenze.
const MAX_COMBO_SUGGESTION_SLOTS = 2 * MAX_COMBO_PIECES;

// Welche Plaetze die Zuordnung nach `by` ansehen muss. Jeder Bestandteil ordnet seine Plaetze wie `assignPieces`
// (Kosten-Stufen, dann Aufteilung, dann Platz-Nummer). Reihum nimmt jedes Stueck den besten noch nicht genommenen
// Platz seines Bestandteils, bis von jedem Bestandteil so viele beste Plaetze in der Auswahl liegen, wie die Kombi
// Stuecke hat, oder `limit` erreicht ist. Ohne die Grenze aendert das die Zuordnung nicht: Laege
// ein Stueck auf einem schlechteren Platz, waere einer dieser besten frei (die uebrigen Stuecke belegen hoechstens
// einen weniger), und der Wechsel dorthin waere billiger. Die erste Runde gibt jedem Stueck einen eigenen Platz, solange
// sein Bestandteil noch einen hat. Ein ungueltiger Betrag auf irgendeinem abgedeckten Paar scheitert wie in
// `assignPieces`. Nur (`assignPieces` mit `orderParts = false`): Mit `orderParts` haengt die letzte
// Gleichstands-Stufe an der Ziffer je Platz und damit an der Zahl der Plaetze, das Tauschargument traegt dort nicht.
// `matchCombo` nutzt diese Auswahl darum nie; es sieht ohnehin nur die gewaehlten Positionen. Die Zuordnung gewuenschter
// Kombis (`combo-assign.ts`) setzt die Grenze so hoch, dass sie nie greift.
export function bestSlots(
  pieces: readonly Piece[],
  slots: readonly Slot[],
  by: AssignBy,
  costOf: CostOf,
  limit = MAX_COMBO_SUGGESTION_SLOTS,
): SlotChoice {
  const byPosition = new Map<number, Slot[]>();
  for (const slot of slots) {
    const group = byPosition.get(slot.item_index);
    if (group === undefined) byPosition.set(slot.item_index, [slot]);
    else group.push(slot);
  }
  // Je Bestandteil seine Plaetze vom besten an; gleiche Stuecke teilen sich die Liste und ihren Zeiger.
  const ranked = new Map<number, { readonly slots: readonly Slot[]; next: number }>();
  for (const { part_index, part } of pieces) {
    if (ranked.has(part_index)) continue;
    const candidates: { readonly slots: readonly Slot[]; readonly key: readonly number[] }[] = [];
    for (const group of byPosition.values()) {
      const { position, split, rank } = at(group, 0);
      if (!selectionCovers(part, position.target)) continue;
      if (!isCents(position.line.unit_price_cents) || !isCents(position.target.price_cents)) {
        return { ok: false, error: 'invalid_amount' };
      }
      const cost = costOf(part, position);
      if (!cost.ok) return cost;
      const primary = by === 'saving' ? cost.cents : -position.target.price_cents;
      const secondary = by === 'saving' ? 0 : cost.cents;
      candidates.push({ slots: group, key: [primary, secondary, split ? 1 : 0, rank] });
    }
    candidates.sort((a, b) => {
      for (const [index, value] of a.key.entries()) {
        const difference = value - at(b.key, index);
        if (difference !== 0) return difference;
      }
      return 0;
    });
    ranked.set(part_index, { slots: candidates.flatMap((c) => c.slots), next: 0 });
  }
  const keep = new Set<number>();
  for (let round = 0; round < pieces.length; round++) {
    for (const piece of pieces) {
      if (keep.size === limit) break;
      const list = present(ranked.get(piece.part_index), 'bestSlots: part without a list');
      while (list.next < list.slots.length && keep.has(at(list.slots, list.next).rank)) list.next++;
      // Liegen seine so vielen besten Plaetze, wie die Kombi Stuecke hat, schon alle in der Auswahl, ist der
      // Bestandteil fertig.
      if (list.next < Math.min(list.slots.length, pieces.length)) {
        keep.add(at(list.slots, list.next).rank);
      }
    }
  }
  return { ok: true, slots: slots.filter((slot) => keep.has(slot.rank)) };
}

// Eine Auswahl nach `by`: der Vorschlag, `null` ohne Ersparnis oder ohne passende Auswahl, oder `not_effective`,
// wenn der Kombipreis fuer diese Auswahl nicht unter ihren Kartenpreisen liegt.
function suggestionBy(
  offer: ComboOffer,
  positions: readonly ComboPosition[],
  pieces: readonly Piece[],
  slots: readonly Slot[],
  by: AssignBy,
  strategy: ComboAllocationStrategy,
  costOf: CostOf,
): ComboSuggestion | 'not_effective' | null {
  const candidates = bestSlots(pieces, slots, by, costOf);
  if (!candidates.ok) return null;
  const assigned = assignPieces(pieces, candidates.slots, by, false, costOf);
  if (!assigned.ok) return null;
  const chosen = assigned.placements.map((p) => ({
    item_index: p.slot.item_index,
    part_index: p.part_index,
  }));
  const price = priceCombo(offer, positions, chosen, strategy);
  // Ungueltige Betraege hat `assignPieces` schon fuer jedes abgedeckte Paar abgelehnt; eine dennoch scheiternde
  // Rechnung wirkt wie eine Kombi, die nicht wirkt, und ergibt so keinen Vorschlag.
  if (!price.ok || price.effect === 'not_cheaper') return 'not_effective';
  const saving = price.regular_total_cents - price.combo_total_cents;
  if (saving <= 0) return null;
  return {
    offer_id: offer.id,
    name: offer.name,
    item_indexes: chosen.map((p) => p.item_index),
    needs_split: assigned.placements.some((p) => p.slot.split),
    combo_total_cents: price.combo_total_cents,
    regular_total_cents: price.regular_total_cents,
    saving_cents: saving,
  };
}

// Eine Kombi auf den noch freien Stuecken der Positionen, mit der groessten Ersparnis fuer den Gast. Wirkt die Kombi
// auf dieser Auswahl nicht (Kombipreis nicht unter ihren Kartenpreisen), wird die Auswahl mit den hoechsten
// Kartenpreisen geprueft. Grenze: Eine dritte Auswahl, die wirkt und mehr spart als diese, kann fehlen.
// Nur Positionen, die ein Bestandteil abdeckt, werden zu Plaetzen; so haengt das Ergebnis nur von ihnen ab.
function suggestionFor(
  offer: ComboOffer,
  positions: readonly ComboPosition[],
  remaining: readonly number[],
  strategy: ComboAllocationStrategy,
  costOf: CostOf,
): ComboSuggestion | null {
  const pieces = piecesOf(offer);
  if (!pieces.ok) return null;
  const slots = positions
    .flatMap((position, item_index) =>
      coversPosition(offer, position)
        ? Array.from({ length: Math.min(at(remaining, item_index), pieces.pieces.length) }, () => ({
            item_index,
            position,
            split: position.line.quantity !== 1,
          }))
        : [],
    )
    .map((slot, rank) => ({ ...slot, rank }));
  const cheapest = suggestionBy(offer, positions, pieces.pieces, slots, 'saving', strategy, costOf);
  if (cheapest !== 'not_effective') return cheapest;
  const highest = suggestionBy(
    offer,
    positions,
    pieces.pieces,
    slots,
    'list_price',
    strategy,
    costOf,
  );
  return highest === 'not_effective' ? null : highest;
}

// Vorschlaege fuer die aufgeloesten Positionen einer Bestellung (ADR 0065 Punkt 6): nur geltende Kombis, nur wenn die
// Stuecke mit Kombi weniger kosten als ohne (mit Tagespreis, Extras und Ausgleich). Schrittweise die beste Kombi auf
// den noch freien Stuecken, bis keine mehr passt oder `MAX_COMBO_SUGGESTIONS` erreicht ist. Die Vorschlaege teilen sich
// kein Stueck; eine Position mit Menge n kann ihre Stuecke auf mehrere Vorschlaege verteilen, insgesamt hoechstens n.
// Neu gerechnet wird eine Kombi nur, wenn die Runde eine Position verbraucht hat, die sie abdeckt. Geordnet nach
// `compareSuggestions`.
export function suggestCombos(
  offers: readonly ComboOffer[],
  positions: readonly ComboPosition[],
  day: ComboDay,
  strategy: ComboAllocationStrategy,
): readonly ComboSuggestion[] {
  const valid = offers.filter((offer) => offerUnavailability(offer, day) === null);
  const remaining = positions.map((position) => position.line.quantity);
  const costOf = memoizedCosts();
  const current = new Map(
    valid.map((offer) => [offer, suggestionFor(offer, positions, remaining, strategy, costOf)]),
  );
  const suggestions: ComboSuggestion[] = [];
  while (suggestions.length < MAX_COMBO_SUGGESTIONS) {
    const [best] = [...current.values()]
      .flatMap((suggestion) => (suggestion === null ? [] : [suggestion]))
      .sort(compareSuggestions);
    if (best === undefined) break;
    suggestions.push(best);
    for (const index of best.item_indexes) remaining[index] = at(remaining, index) - 1;
    const touched = best.item_indexes.map((index) => at(positions, index));
    for (const offer of current.keys()) {
      if (touched.some((position) => coversPosition(offer, position))) {
        current.set(offer, suggestionFor(offer, positions, remaining, strategy, costOf));
      }
    }
  }
  return suggestions.sort(compareSuggestions);
}
