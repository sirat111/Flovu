import {
  MAX_COMBO_PIECES,
  MAX_ORDER_POSITIONS,
  type ComboChoice,
  type ComboOffer,
  type CreateOrderItem,
} from '@fluvo/schemas';
import {
  assignPieces,
  bestSlots,
  coversPosition,
  memoizedCosts,
  piecesOf,
  priceCombo,
  type AssignBy,
  type ComboPosition,
  type CostOf,
  type Piece,
  type Slot,
} from './combo-match.js';
import type { ComboAllocationStrategy } from './combo-pricing.js';

// Gewuenschte Kombis ohne Stellen (ADR 0065, Nachtrag zur Akteur-Art `voice`): Wer nur das Angebot nennt, etwa eine KI im
// Gespraech, bekommt die Positionen vom Server zugeordnet. Rein und deterministisch. Das Ergebnis ist eine
// ausdrueckliche Wahl (`ComboChoice`); geprueft und gerechnet wird sie danach wie jede andere (`chooseCombos`).

// So viele Stuecke duerfen alle gewuenschten Kombis zusammen haben; haelt die gemeinsame Zuordnung klein.
export const MAX_WISHED_COMBO_PIECES = MAX_COMBO_PIECES;
// Je Bestandteil so viele beste Plaetze, wie es Stuecke gibt (`bestSlots`): Mehr koennen es nie sein, die Auswahl verliert
// also nichts.
const ENOUGH_SLOTS = MAX_WISHED_COMBO_PIECES * MAX_WISHED_COMBO_PIECES;

export type WishedCombos =
  | {
      readonly ok: true;
      // Je Wunsch die Stellen seiner Stuecke, aufsteigend; eine Position mit Menge n steht bis zu n-mal darin, ueber alle
      // Wuensche zusammen. `null`: Die Kombi kostet nicht weniger als die Kartenpreise ihrer Stuecke und wirkt nicht.
      readonly groups: readonly (readonly number[] | null)[];
    }
  // `mismatch`: Es fehlt mindestens ein Stueck. `over_limit`: mehr als `MAX_WISHED_COMBO_PIECES` Stuecke.
  | { readonly ok: false; readonly error: 'mismatch' | 'over_limit' };

// Ein Wunsch mit der ersten Nummer seiner Bestandteile in der gemeinsamen Zuordnung. Dieselbe Kombi zweimal teilt sich
// die Nummern: Ihre Stuecke sind austauschbar.
interface Wish {
  readonly offer: ComboOffer;
  readonly firstPart: number;
}

// Alle Stuecke aller Wuensche zusammen zugeordnet: Nacheinander naehme die erste Kombi womoeglich ein Gericht, das nur die
// zweite noch braucht. Zuerst nach Ersparnis; wirkt eine Kombi so nicht, nach den hoechsten Kartenpreisen, wie beim
// Vorschlag. Es gilt die Zuordnung, in der mehr Kombis wirken, bei Gleichstand die nach Ersparnis.
export function assignWishedCombos(
  offers: readonly ComboOffer[],
  positions: readonly ComboPosition[],
  strategy: ComboAllocationStrategy,
): WishedCombos {
  const wishes: Wish[] = [];
  const pieces: Piece[] = [];
  let parts = 0;
  for (const offer of offers) {
    const own = piecesOf(offer);
    // Das Schema der Kombi schliesst das aus.
    if (!own.ok) throw new Error('assignWishedCombos: combo out of shape');
    const same = wishes.find((wish) => wish.offer.id === offer.id);
    const firstPart = same?.firstPart ?? parts;
    if (same === undefined) parts += offer.parts.length;
    wishes.push({ offer, firstPart });
    pieces.push(...own.pieces.map((p) => ({ part: p.part, part_index: firstPart + p.part_index })));
  }
  if (pieces.length === 0) return { ok: true, groups: [] };
  if (pieces.length > MAX_WISHED_COMBO_PIECES) return { ok: false, error: 'over_limit' };
  const slots: readonly Slot[] = positions
    .flatMap((position, item_index) =>
      offers.some((offer) => coversPosition(offer, position))
        ? Array.from({ length: Math.min(position.line.quantity, pieces.length) }, () => ({
            item_index,
            position,
            split: position.line.quantity !== 1,
          }))
        : [],
    )
    .map((slot, rank) => ({ ...slot, rank }));
  const costOf = memoizedCosts();
  const groupsBy = (by: AssignBy) =>
    assignedGroups(wishes, pieces, slots, positions, by, strategy, costOf);
  const bySaving = groupsBy('saving');
  if (bySaving === null) return { ok: false, error: 'mismatch' };
  if (effective(bySaving) === bySaving.length) return { ok: true, groups: bySaving };
  const byListPrice = groupsBy('list_price');
  return {
    ok: true,
    groups:
      byListPrice !== null && effective(byListPrice) > effective(bySaving) ? byListPrice : bySaving,
  };
}

type Groups = readonly (readonly number[] | null)[];

const effective = (groups: Groups): number => groups.filter((group) => group !== null).length;

// Eine Zuordnung nach `by`, aufgeteilt auf die Wuensche; `null`, wenn ein Stueck keinen Platz hat.
function assignedGroups(
  wishes: readonly Wish[],
  pieces: readonly Piece[],
  slots: readonly Slot[],
  positions: readonly ComboPosition[],
  by: AssignBy,
  strategy: ComboAllocationStrategy,
  costOf: CostOf,
): Groups | null {
  const candidates = bestSlots(pieces, slots, by, costOf, ENOUGH_SLOTS);
  if (!candidates.ok) throw new Error('assignWishedCombos: menu data out of shape');
  const assigned = assignPieces(pieces, candidates.slots, by, false, costOf);
  if (!assigned.ok) {
    if (assigned.error === 'mismatch') return null;
    throw new Error('assignWishedCombos: menu data out of shape');
  }
  // Die Plaetze je Bestandteil in der Reihenfolge der Positionen; jeder Wunsch nimmt der Reihe nach seine Stueckzahl.
  const placed = new Map<number, number[]>();
  for (const { slot, part_index } of assigned.placements) {
    const own = placed.get(part_index) ?? [];
    own.push(slot.item_index);
    placed.set(part_index, own);
  }
  return wishes.map(({ offer, firstPart }) => {
    const own = offer.parts.flatMap((part, part_index) =>
      (placed.get(firstPart + part_index) ?? [])
        .splice(0, part.quantity)
        .map((item_index) => ({ item_index, part_index })),
    );
    const price = priceCombo(offer, positions, own, strategy);
    // Auch Kartenpreise, die zusammen ueber der Grenze einer Bestellung liegen: Die Kombi wirkt nicht, die Grenze lehnt
    // danach die Rechnung ab.
    if (!price.ok || price.effect === 'not_cheaper') return null;
    return own.map((piece) => piece.item_index).sort((a, b) => a - b);
  });
}

export interface BoundCombos<Item> {
  readonly items: readonly Item[];
  readonly combos: readonly ComboChoice[];
}

// Macht aus zugeordneten Stuecken eine Wahl: Jedes gebundene Stueck wird eine eigene Position mit Menge 1 an der Stelle
// seiner Position, der Rest bleibt als eine Position dahinter. `undefined`: Die Bestellung haette dann mehr Positionen als
// erlaubt. `item_indexes`: eine Position mit Menge n hoechstens n-mal, ueber alle Gruppen zusammen.
export function bindCombos<Item extends Pick<CreateOrderItem, 'quantity'>>(
  items: readonly Item[],
  groups: readonly ComboChoice[],
): BoundCombos<Item> | undefined {
  const split: Item[] = [];
  const indexes: number[][] = groups.map(() => []);
  for (const [itemIndex, item] of items.entries()) {
    const owners = groups.flatMap((group, groupIndex) =>
      group.item_indexes.filter((index) => index === itemIndex).map(() => groupIndex),
    );
    const rest = item.quantity - owners.length;
    if (rest < 0) throw new Error('bindCombos: more pieces than the position has');
    for (const owner of owners) {
      indexes[owner]?.push(split.length);
      split.push(item.quantity === 1 ? item : { ...item, quantity: 1 });
    }
    if (rest > 0) split.push(owners.length === 0 ? item : { ...item, quantity: rest });
  }
  if (split.length > MAX_ORDER_POSITIONS) return undefined;
  return {
    items: split,
    combos: groups.map((group, index) => ({
      offer_id: group.offer_id,
      item_indexes: indexes[index] ?? [],
    })),
  };
}
