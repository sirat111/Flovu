import type { Tx } from '@fluvo/db';
import { actorKindOf, ActorSchema, type Actor, type ComboSuggestion } from '@fluvo/schemas';
import { suggestCombos, type ComboPosition } from './combo-match.js';
import { allocateByListPrice } from './combo-pricing.js';
import { readComboOffers } from './combo-reads.js';
import type { OfferDay } from './offer-pricing.js';
import type { QuotedGoods } from './order-quote.js';

// Kombi-Vorschlaege der Vorschau (ADR 0065 Punkt 6, Nachtrag 2026-11-19): ueber dieselben aufgeloesten Positionen, die
// die Rechnung zeigt, am Geschaeftstag und fuer die Bestellart der Rechnung. Welche Gerichte eine Position meint und ob
// der Tag ein Feiertag ist, steht schon in den Waren der Rechnung; die Karte wird dafuer nicht noch einmal gelesen.
// Nur lesend und nur ein Hinweis; die Rechnung bleibt die ohne Kombi.
//
// Vorgeschlagen wird nur dem Personal (Akteur-Art `staff`), weil vorerst nur das Personal eine Kombi waehlen darf;
// KI, System und Geraete bekommen eine leere Liste. Unterschieden wird nach dem Akteur wie beim Gesamtpreis von Hand
// (ADR 0048), nie nach dem Kanal (Regel 3).

export interface ComboSuggestionRequest {
  // Wer fragt; ohne Akteur gibt es keine Vorschlaege.
  readonly actor: Actor | undefined;
  readonly goods: QuotedGoods;
  // Geschaeftstag der Bestellung und Bestellart (ADR 0065 Punkt 5).
  readonly on: OfferDay;
}

// Der Akteur kommt aus der Sitzung; geprueft wird er trotzdem, weil `actorKindOf` nur gepruefte Akteure nimmt.
function asksStaff(actor: Actor | undefined): boolean {
  const parsed = ActorSchema.safeParse(actor);
  return parsed.success && actorKindOf(parsed.data) === 'staff';
}

export async function comboSuggestionsFor(
  tx: Tx,
  request: ComboSuggestionRequest,
): Promise<readonly ComboSuggestion[]> {
  const { goods, on } = request;
  if (!asksStaff(request.actor) || !goods.ok) return [];
  // Eine Kombi nimmt nur Positionen mit Kartenbezug: beim Aendern nur neue, nie uebernommene (ADR 0065, Nachtrag
  // 2026-11-19: `combos` verweist nur auf neue Positionen).
  const candidates = goods.order.lines.flatMap((line, itemIndex) =>
    line.target === undefined ? [] : [{ itemIndex, position: { target: line.target, line } }],
  );
  if (candidates.length === 0) return [];
  const offers = await readComboOffers(tx);
  if (offers.length === 0) return [];
  const positions: readonly ComboPosition[] = candidates.map((c) => c.position);
  const day = { on, is_holiday: goods.is_holiday };
  return suggestCombos(offers, positions, day, allocateByListPrice).map((suggestion) => ({
    ...suggestion,
    // Zurueck auf die Stellen der Eingabe; die Ordnung bleibt aufsteigend.
    item_indexes: suggestion.item_indexes.map((index) => {
      const candidate = candidates[index];
      if (candidate === undefined) {
        throw new Error('comboSuggestionsFor: suggestion outside the positions');
      }
      return candidate.itemIndex;
    }),
  }));
}
