import type { OrderQuoteCheck } from '@fluvo/schemas';
import { speakDistrictChoice } from './district-choice.js';
import { choiceGroupsText } from './choice-groups.js';
import { euro, fitting, FREE_DELIVERY, weekdayAndTime } from './format.js';

type RejectedLine = Extract<OrderQuoteCheck, { readonly outcome: 'item_rejected' }>;

// Die Summe steht im Ergebnis, wie die Rechnung sie nennt; der Satz rechnet nichts nach.
export function speakOrderQuoteCheck(result: OrderQuoteCheck): string {
  switch (result.outcome) {
    case 'ok': {
      const total = `Das macht zusammen ${euro(result.total_cents)}`;
      if (result.delivery_fee_cents === null) return `${total}.`;
      return result.delivery_fee_cents === 0
        ? `${total}. ${FREE_DELIVERY}`
        : `${total}, inklusive ${euro(result.delivery_fee_cents)} Liefergebühr.`;
    }
    case 'closed':
      return result.reopens_at === null
        ? 'Wir haben gerade geschlossen, und es ist noch keine nächste Öffnung eingetragen.'
        : `Wir haben gerade geschlossen und öffnen wieder am ${weekdayAndTime(result.reopens_at, result.timezone)}.`;
    case 'item_rejected':
      return speakRejectedLine(result);
    case 'part_not_on_item':
      return `Die ${result.item_index + 1}. Position kann ich nicht sicher zuordnen. Ich verbinde Sie mit dem Restaurant.`;
    case 'outside_area':
      return 'Die Adresse liegt nicht im Liefergebiet. Haben Sie eine andere Adresse, oder möchten Sie abholen?';
    case 'ambiguous':
      return speakDistrictChoice(result.candidates);
    case 'zone_unavailable':
      return 'Diese Adresse kann ich nicht sicher zuordnen. Ich verbinde Sie mit dem Restaurant.';
    case 'below_minimum_order':
      return `Der Mindestbestellwert ist ${euro(result.min_order_cents)}. Es fehlen noch ${euro(result.shortfall_cents)}. Was darf es noch sein?`;
    case 'address_missing':
      return 'Für die Lieferung brauche ich noch die Postleitzahl.';
    case 'rejected':
      return 'Das kann ich so nicht aufnehmen. Ich verbinde Sie mit dem Restaurant.';
  }
}

// Nach dem Satz wartet die KI auf den Gast; die Frage sagt ihm, dass er am Zug ist.
const INSTEAD = 'Was möchten Sie stattdessen?';

// Die Stelle wird gezaehlt, wie Menschen zaehlen: ab eins.
function speakRejectedLine(result: RejectedLine): string {
  const nth = `${result.item_index + 1}.`;
  switch (result.error) {
    case 'not_found':
      return `Die ${nth} Position gibt es auf der Karte nicht. ${INSTEAD}`;
    case 'item_unavailable':
      return fitting(
        `${result.item_name ?? `Die ${nth} Position`} ist gerade leider nicht verfügbar. ${INSTEAD}`,
        `Die ${nth} Position ist gerade leider nicht verfügbar. ${INSTEAD}`,
      );
    case 'choice_missing':
    case 'choice_conflict': {
      const groups = choiceGroupsText(result.groups);
      return fitting(
        `Für die ${nth} Position bitte noch wählen. ${groups}.`,
        `Für die ${nth} Position fehlt noch eine Auswahl. Was möchten Sie dazu?`,
      );
    }
    case 'price_missing':
      return `Die ${nth} Position kann ich gerade nicht berechnen. Ich verbinde Sie mit dem Restaurant.`;
  }
}
