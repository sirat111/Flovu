import type { Tx } from '@fluvo/db';
import {
  actorKindOf,
  ActorSchema,
  type Actor,
  type ChosenComboGroup,
  type ComboChoice,
  type ComboChoiceError,
  type ComboOffer,
  type ComboRejection,
} from '@fluvo/schemas';
import {
  matchCombo,
  priceCombo,
  type ComboDay,
  type ComboMatchError,
  type ComboPosition,
  type PricedComboPiece,
} from './combo-match.js';
import {
  allocateByListPrice,
  type ComboAllocationError,
  type ComboAllocationStrategy,
} from './combo-pricing.js';
import { readComboOffers } from './combo-reads.js';
import {
  freezeReplacing,
  type FrozenOrder,
  type OrderLineInput,
  type OrderLineOption,
} from './order-pricing.js';

// Die ausdrueckliche Wahl einer Kombi (ADR 0065 Punkte 6 und 7, Nachtrag 2026-11-19), rein und deterministisch:
// Je Wahl prueft `matchCombo` Geltung, Bestellart und Zuordnung, `priceCombo` verteilt den Kombipreis nach der
// hereingereichten Methode. Die gebundenen Positionen werden zu Zeilen mit dem Anteil als Einzelpreis, ohne
// Tagespreis, mit den inklusiven Belaegen zu 0 € und allen anderen Aufpreisen obendrauf; das Einfrieren rechnet sie
// danach mit der einen Formel wie jede Zeile. Anlegen, Aendern und beide Vorschauen rufen das hier.

// Waehlen duerfen das Personal, die Telefon-KI und der Betreiber (Akteur-Arten `staff`, `voice` und `operator`), nie
// die Website, das System oder ein Geraet: Eine Kombi ist ein Preis der Karte, kein Rabatt, und der Betreiber handelt
// im Betrieb wie der Inhaber (ADR 0075 Punkt 3). Unterschieden wird nach dem Akteur wie beim Gesamtpreis von Hand, nie
// nach dem Kanal (Regel 3); die Personen-Ausnahmen bleiben trotzdem beim Personal (ADR 0048, `refinePersonExceptions`).
// Ohne Akteur niemand. Geprueft wird der Akteur trotzdem, weil `actorKindOf` nur gepruefte Akteure nimmt. Auch die
// Vorschlaege der Vorschau fragen hier, damit beide dieselbe Regel haben.
const COMBO_ACTOR_KINDS: ReadonlySet<ReturnType<typeof actorKindOf>> = new Set([
  'staff',
  'voice',
  'operator',
]);
export function mayChooseCombos(actor: Actor | undefined): boolean {
  const parsed = ActorSchema.safeParse(actor);
  return parsed.success && COMBO_ACTOR_KINDS.has(actorKindOf(parsed.data));
}

export type ChosenLines =
  | {
      readonly ok: true;
      // Die gebundenen Positionen nach ihrer Stelle, als Zeilen vor dem Einfrieren; alle anderen bleiben, wie sie sind.
      readonly bound: ReadonlyMap<number, OrderLineInput>;
      // In der Reihenfolge der Wahl, nummeriert ab `firstGroupNo`.
      readonly groups: readonly ChosenComboGroup[];
    }
  | ComboRejection;

function rejection(
  error: ComboChoiceError,
  comboIndex: number,
  itemIndex: number | null = null,
): ComboRejection {
  return { ok: false, error, combo_index: comboIndex, item_index: itemIndex };
}

function firstDuplicate(indexes: readonly number[]): number | null {
  const seen = new Set<number>();
  for (const index of indexes) {
    if (seen.has(index)) return index;
    seen.add(index);
  }
  return null;
}

// Die Ablehnung von Zuordnung und Verteilung als Code der Wahl; die Position sucht sie in der Wahl selbst, in derselben
// Reihenfolge der Pruefungen wie `matchCombo`. Ungueltige Betraege oder Stueckzahlen gibt es nur bei kaputten
// Stammdaten, die Schema und Datenbank ausschliessen: Das ist unerwartet und wird geworfen.
function matchRejection(
  error: ComboMatchError | ComboAllocationError,
  choice: ComboChoice,
  lines: readonly OrderLineInput[],
  comboIndex: number,
): ComboRejection {
  switch (error) {
    case 'inactive':
      return rejection('combo_not_found', comboIndex);
    case 'not_valid_today':
      return rejection('combo_not_valid_today', comboIndex);
    case 'wrong_order_type':
      return rejection('combo_wrong_order_type', comboIndex);
    case 'position_unknown':
      return rejection(
        'combo_position_unknown',
        comboIndex,
        choice.item_indexes.find((index) => lines[index] === undefined) ?? null,
      );
    case 'position_used_twice':
      return rejection('combo_position_conflict', comboIndex, firstDuplicate(choice.item_indexes));
    case 'position_not_single':
      return rejection(
        'combo_position_not_single',
        comboIndex,
        choice.item_indexes.find((index) => lines[index]?.quantity !== 1) ?? null,
      );
    case 'mismatch':
      return rejection('combo_mismatch', comboIndex);
    // Gueltige Kartenpreise, die zusammen ueber der Grenze einer ganzen Bestellung liegen.
    case 'list_price_sum_over_limit':
      return rejection('combo_over_limit', comboIndex);
    case 'invalid_amount':
    case 'invalid_count':
    case 'no_components':
    case 'duplicate_component':
      throw new Error('combo choice: menu or combo data out of shape');
    default: {
      const unknown: never = error;
      return unknown;
    }
  }
}

// Ein inklusiver Belag kostet auf dem Beleg 0 € und traegt sein Merkmal; die Liste ordnet das Einfrieren.
function boundOptions(
  piece: Pick<PricedComboPiece, 'free_toppings' | 'paid_toppings' | 'other_extras'>,
): readonly OrderLineOption[] {
  return [...piece.free_toppings, ...piece.paid_toppings, ...piece.other_extras];
}

// Die Positionen mit Kartenbezug an ihrer Stelle. Eine beim Aendern uebernommene Position hat keinen und bleibt eine
// Luecke; eine Wahl, die sie nennt, ist vorher abgelehnt (`combo_position_carried`).
function positionsOf(lines: readonly OrderLineInput[]): readonly ComboPosition[] {
  const positions: ComboPosition[] = [];
  lines.forEach((line, index) => {
    if (line.target !== undefined) positions[index] = { target: line.target, line };
  });
  return positions;
}

// Jede Wahl der Reihe nach; die erste abgelehnte zaehlt. `lines`: die Positionen der Bestellung in der Reihenfolge der
// Eingabe; nur eine mit Kartenbezug (`target`) kann eine Kombi nehmen, beim Aendern also nur eine neue. Eine Position
// gehoert hoechstens zu einer Wahl. `firstGroupNo`: die Nummer der ersten neuen Gruppe, beim Aendern hinter den
// uebernommenen.
export function chooseCombos(
  lines: readonly OrderLineInput[],
  choices: readonly ComboChoice[],
  offers: readonly ComboOffer[],
  day: ComboDay,
  strategy: ComboAllocationStrategy,
  firstGroupNo = 1,
): ChosenLines {
  const positions = positionsOf(lines);
  const bound = new Map<number, OrderLineInput>();
  const groups: ChosenComboGroup[] = [];
  for (const [comboIndex, choice] of choices.entries()) {
    const carried = choice.item_indexes.find((index) => {
      const line = lines[index];
      return line !== undefined && line.target === undefined;
    });
    if (carried !== undefined) return rejection('combo_position_carried', comboIndex, carried);
    const taken = choice.item_indexes.find((index) => bound.has(index));
    if (taken !== undefined) return rejection('combo_position_conflict', comboIndex, taken);
    // Gespeichert sind die IDs klein geschrieben; eine UUID in Grossbuchstaben meint dasselbe Angebot.
    const offerId = choice.offer_id.toLowerCase();
    const offer = offers.find((candidate) => candidate.id === offerId);
    if (offer === undefined) return rejection('combo_not_found', comboIndex);
    const match = matchCombo(offer, positions, choice.item_indexes, day);
    if (!match.ok) return matchRejection(match.error, choice, lines, comboIndex);
    const price = priceCombo(offer, positions, match.pieces, strategy);
    if (!price.ok) return matchRejection(price.error, choice, lines, comboIndex);
    // Ausdruecklich gewaehlt gilt eine Kombi, sobald ihr Preis unter der Summe der Kartenpreise liegt, auch wenn der
    // Gast ohne sie weniger zahlen wuerde (ADR 0065, Nachtrag 2026-11-19). Vorgeschlagen wird sie dann nicht.
    if (price.effect === 'not_cheaper') return rejection('combo_not_cheaper', comboIndex);
    const groupNo = firstGroupNo + groups.length;
    for (const piece of price.pieces) {
      const line = lines[piece.item_index];
      if (line === undefined) throw new Error('combo choice: piece outside the order');
      // Ohne `offer`: Ein Tagespreis wirkt auf einer gebundenen Zeile nicht, sie rechnet ab dem Kartenpreis.
      const { offer: _dailyPrice, options: _options, ...rest } = line;
      bound.set(piece.item_index, {
        ...rest,
        unit_price_cents: piece.share_cents,
        options: boundOptions(piece),
        combo: { group_no: groupNo, list_price_cents: piece.list_price_cents },
      });
    }
    const pieces = [...price.pieces]
      .sort((a, b) => a.item_index - b.item_index)
      .map((piece) => ({
        item_index: piece.item_index,
        list_price_cents: piece.list_price_cents,
        share_cents: piece.share_cents,
      }));
    groups.push({
      group_no: groupNo,
      offer_id: offer.id,
      name: offer.name,
      combo_price_cents: offer.price_cents,
      list_price_sum_cents: pieces.reduce((sum, piece) => sum + piece.list_price_cents, 0),
      pieces,
    });
  }
  return { ok: true, bound, groups };
}

export interface ComboChoiceRequest {
  readonly choices: readonly ComboChoice[];
  // Wer waehlt, aus Sitzung oder Befehl, nie aus dem Body.
  readonly actor: Actor | undefined;
  // Geschaeftstag und Bestellart der Bestellung, dazu ob der Tag ein eingetragener Feiertag ist (ADR 0065 Punkt 5).
  readonly day: ComboDay;
  // Beim Aendern die uebernommenen Gruppen (Nummer ab 1); die neuen bekommen die Nummern dahinter.
  readonly carried: readonly ChosenComboGroup[];
}

export type ChosenOrder =
  | {
      readonly ok: true;
      readonly order: FrozenOrder;
      // Alle Gruppen der Fassung: die uebernommenen, dann die neu gewaehlten.
      readonly groups: readonly ChosenComboGroup[];
    }
  | ComboRejection;

// Die Wahl auf einer schon eingefrorenen Bestellung: nur die gebundenen Zeilen werden neu eingefroren
// (`freezeReplacing`), alle anderen bleiben wortgleich. Ohne Wahl wird keine Kombi gelesen. Wer waehlen
// darf, sagt `mayChooseCombos`; verteilt wird mit der einen Methode `allocateByListPrice`.
export async function chooseCombosOn(
  tx: Tx,
  order: FrozenOrder,
  request: ComboChoiceRequest,
): Promise<ChosenOrder> {
  if (request.choices.length === 0) return { ok: true, order, groups: request.carried };
  if (!mayChooseCombos(request.actor)) {
    return { ok: false, error: 'combo_not_allowed', combo_index: 0, item_index: null };
  }
  const chosen = chooseCombos(
    order.lines,
    request.choices,
    await readComboOffers(tx),
    request.day,
    allocateByListPrice,
    request.carried.length + 1,
  );
  if (!chosen.ok) return chosen;
  return {
    ok: true,
    order: freezeReplacing(order, chosen.bound),
    groups: [...request.carried, ...chosen.groups],
  };
}
