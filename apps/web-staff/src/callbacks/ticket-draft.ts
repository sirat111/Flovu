import {
  normalizeDistrict,
  normalizePostalCode,
  type CallbackTicketView,
  type DeliveryPlace,
} from '@fluvo/schemas';
import { draftPlaceOf, type DraftLine, type OrderDraft } from '../new-order/order-draft';

// Übernahme eines Rückruf-Zettels in eine neue Eingabe: nur, was am Zettel steht. Sonderwünsche stehen nie darauf,
// Beträge auch nicht; beides entsteht beim Rückruf und am Server. „Adresse merken?“ bleibt offen: Gefragt hat noch
// niemand. Die Zone zählt nur, wenn die Karte der Lieferzonen sie heute eindeutig nennt.

// Was aus dem Ort der Adresse wurde. `none`: keine Adresse. `renamed`: Die Postleitzahl hat nur eine Zone, am Zettel
// steht aber ein anderer Ort. Die übrigen wählen nichts: keine Zone zur Postleitzahl (`unlisted`), mehrere oder gar keine
// Postleitzahl (`ambiguous`), Zonen nicht geladen (`unavailable`).
export type FilledPlace = 'none' | 'set' | 'renamed' | 'unlisted' | 'ambiguous' | 'unavailable';

// Verglichen wird wie am Server, der die Zone beim Anlegen maßgeblich bestimmt.
function placeIn(
  places: readonly DeliveryPlace[] | null,
  postalCode: string | undefined,
  district: string | null | undefined,
): { readonly listed: DeliveryPlace | null; readonly place: FilledPlace } {
  if (places === null) return { listed: null, place: 'unavailable' };
  if (postalCode === undefined) return { listed: null, place: 'ambiguous' };
  const code = normalizePostalCode(postalCode);
  const name = normalizeDistrict(district);
  const onCode = places.filter((place) => normalizePostalCode(place.postal_code) === code);
  const named =
    name === null ? undefined : onCode.find((place) => normalizeDistrict(place.name) === name);
  if (named !== undefined) return { listed: named, place: 'set' };
  const [only] = onCode;
  if (only === undefined) return { listed: null, place: 'unlisted' };
  if (onCode.length > 1) return { listed: null, place: 'ambiguous' };
  return { listed: only, place: name === null ? 'set' : 'renamed' };
}

export function fillFromTicket(
  empty: OrderDraft,
  ticket: Pick<CallbackTicketView, 'draft' | 'callback_phone'>,
  places: readonly DeliveryPlace[] | null,
): { readonly draft: OrderDraft; readonly place: FilledPlace } {
  const taken = ticket.draft ?? {};
  const orderType = taken.order_type ?? 'delivery';
  const lines = (taken.items ?? []).map((item, index): DraftLine => ({
    lineId: `p${index + 1}`,
    itemId: item.item_id,
    variantId: item.variant_id,
    quantity: item.quantity,
    choiceIds: item.choice_ids ?? [],
    optionIds: item.option_ids ?? [],
    removedIngredientIds: item.removed_ingredient_ids ?? [],
    note: '',
  }));
  const draft: OrderDraft = {
    ...empty,
    orderType,
    lines,
    nextLineNo: lines.length + 1,
    customer: {
      name: taken.contact_name ?? '',
      // Zum Mitnehmen nimmt die Annahme keine Rufnummer auf.
      phone: orderType === 'takeaway' ? '' : (ticket.callback_phone ?? ''),
      note: '',
    },
  };
  const address = taken.delivery_address;
  if (orderType !== 'delivery' || address === undefined) return { draft, place: 'none' };
  const { listed, place } = placeIn(places, address.postal_code, address.city_district);
  return {
    draft: {
      ...draft,
      address: {
        street: address.street ?? '',
        houseNumber: address.house_number ?? '',
        floor: address.floor ?? '',
        place: listed === null ? null : draftPlaceOf(listed),
      },
    },
    place,
  };
}

const PLACE_TEXT: Readonly<Record<FilledPlace, string | null>> = {
  none: null,
  set: null,
  renamed: 'Ort prüfen.',
  unlisted: 'Die Postleitzahl passt zu keiner Lieferzone. Adresse prüfen.',
  ambiguous: 'Ort wählen.',
  unavailable: 'Die Orte waren nicht geladen. Ort wählen.',
};
const INCOMPLETE_TEXT = 'Angaben unvollständig: alles noch einmal durchgehen.';

function sentences(parts: readonly (string | null)[]): string {
  return parts.filter((part) => part !== null).join(' ');
}

// Was nach der Übernahme noch zu tun ist. Ohne Nummer, Name oder Adresse: Die Meldung wird angesagt. Wer den
// Zettel nicht erledigen darf (Betreiber-Zugriff, ADR 0075), hört den Satz dazu nicht.
export function takenOverText(
  ticket: CallbackTicketView,
  place: FilledPlace,
  canResolve = true,
): string {
  return sentences([
    'Rückruf übernommen.',
    ticket.incomplete ? INCOMPLETE_TEXT : null,
    ticket.draft?.order_type === undefined ? 'Lieferung oder Abholung klären.' : null,
    'Sonderwünsche nachfragen.',
    place !== 'none' && ticket.draft?.delivery_address_remembered === true
      ? 'Gemerkte Adresse abfragen, nicht vorlesen.'
      : null,
    PLACE_TEXT[place],
    canResolve ? 'Nach dem Anruf in der Übersicht auf „Erledigt“ tippen.' : null,
  ]);
}

// Zum zweiten Mal übernommen: Die Eingabe dazu steht noch offen und kommt wieder nach vorn, statt doppelt zu entstehen.
export function takenOverAgainText(ticket: Pick<CallbackTicketView, 'incomplete'>): string {
  return sentences([
    'Dieser Rückruf ist schon übernommen. Hier ist die Eingabe dazu.',
    ticket.incomplete ? INCOMPLETE_TEXT : null,
  ]);
}
