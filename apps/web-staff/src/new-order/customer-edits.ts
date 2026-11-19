import type { DeliveryPlace, RememberedCustomer, StreetSuggestion } from '@fluvo/schemas';
import { minutesLabel } from './delivery-format';
import {
  chooseMinutes,
  chooseWhen,
  setAddressField,
  setCustomerField,
  setPlace,
  setPreorderField,
  setRemember,
  setStep,
  pickStreetSuggestion,
  takeOverCustomer,
  type AddressField,
  type CustomerField,
  type DraftEdit,
  type OrderDraft,
  type PreorderField,
  type RememberChoice,
  type StreetPlaceOutcome,
} from './order-draft';
import type { FocusTarget } from './use-draft-focus';

// Einfache Handgriffe im Schritt „Kunde“ der Seite „Neue Bestellung“: Kundenfelder, Zeit, Adressfelder,
// „Adresse merken?“, die Übernahme eines Straßenvorschlags oder gemerkten Kunden und „Artikel ergänzen“. Ohne eigenen
// Zustand: die Seite ruft das bei jedem Zeichnen auf, die Handler lesen
// die Werte dieses Zeichnens. Gesperrt nennt jeder nur den Grund.
export interface CustomerEditsInput {
  readonly draft: OrderDraft;
  readonly locked: boolean;
  // Grund der Sperre, wie ihn die Seite ansagt.
  readonly lockedText: string;
  readonly today: string;
  readonly say: (text: string) => void;
  readonly apply: (edit: DraftEdit) => OrderDraft | null;
  readonly onDraftChange: (expected: OrderDraft, next: OrderDraft) => boolean;
  readonly requestFocus: (target: FocusTarget) => void;
  // Die geladene Ortsliste; `null`, solange sie nicht geladen ist.
  readonly places: readonly DeliveryPlace[] | null;
  // Eine Übernahme hat den Ort gesetzt oder geändert: gilt wie eine Ortswahl.
  readonly onPlaceChanged: () => void;
  // Die Zone ist zurückgenommen: kein Ergebnis anzusagen.
  readonly onPlaceCleared: () => void;
}

export function customerEditsOf({
  draft,
  locked,
  lockedText,
  today,
  say,
  apply,
  onDraftChange,
  requestFocus,
  places,
  onPlaceChanged,
  onPlaceCleared,
}: CustomerEditsInput) {
  const changeCustomer = (field: CustomerField, value: string) => {
    if (locked) {
      say(lockedText);
      return;
    }
    apply(setCustomerField(draft, field, value));
  };

  const changeWhen = (next: 'minutes' | 'preorder') => {
    if (locked) {
      say(lockedText);
      return;
    }
    apply(chooseWhen(draft, next, today));
    say(next === 'preorder' ? 'Vorbestellung' : 'Dauer');
  };

  const changeMinutes = (minutes: number) => {
    if (locked) {
      say(lockedText);
      return;
    }
    apply(chooseMinutes(draft, minutes));
    say(minutesLabel(minutes));
  };

  const changePreorder = (field: PreorderField, value: string) => {
    if (locked) {
      say(lockedText);
      return;
    }
    apply(setPreorderField(draft, field, value));
  };

  const changeAddress = (field: AddressField, value: string) => {
    if (locked) {
      say(lockedText);
      return;
    }
    apply(setAddressField(draft, field, value));
  };

  // „Adresse merken?“: die Ansage bestätigt nur die Wahl, sie nennt keine Angabe des Kunden.
  const changeRemember = (answer: RememberChoice) => {
    if (locked) {
      say(lockedText);
      return;
    }
    if (apply(setRemember(draft, answer)) === null) return;
    say(answer === 'yes' ? 'Wird gemerkt.' : 'Wird nicht gemerkt.');
  };

  // Zone wählen; ohne Zone („Bitte wählen“) sagt die Seite das ausdrücklich.
  const choosePlace = (place: DeliveryPlace | null) => {
    if (locked) {
      say(lockedText);
      return;
    }
    if (apply(setPlace(draft, place)) === null) return;
    if (place !== null) {
      onPlaceChanged();
      return;
    }
    onPlaceCleared();
    say('Keine Zone gewählt.');
  };

  // Straßenvorschlag übernehmen: Straße und, wenn eindeutig, der Ort aus der Ortsliste. Ändert sich der Ort, gilt
  // dasselbe wie bei der Ortswahl; den Ausgang sagt das Straßenfeld selbst an.
  const pickStreet = (suggestion: StreetSuggestion): StreetPlaceOutcome | null => {
    if (locked) {
      say(lockedText);
      return null;
    }
    const pick = pickStreetSuggestion(draft, suggestion, places);
    if (!pick.ok) {
      apply(pick);
      return null;
    }
    if (apply({ ok: true, draft: pick.draft }) === null) return null;
    if (pick.place === 'set' || pick.place === 'changed') onPlaceChanged();
    return pick.place;
  };

  // Gemerkten Kunden übernehmen: Name, bei Lieferung Adresse und Zone wie bei einem Straßenvorschlag, „merken“ auf
  // Ja. Die Ansage nennt keine Angabe des Kunden, nur die Zone. Der Fokus bleibt in der Rufnummer.
  const takeOver = (customer: RememberedCustomer) => {
    if (locked) {
      say(lockedText);
      return;
    }
    const pick = takeOverCustomer(draft, customer, places);
    if (!pick.ok) {
      apply(pick);
      return;
    }
    if (apply({ ok: true, draft: pick.draft }) === null) return;
    if (pick.place === 'set' || pick.place === 'changed') onPlaceChanged();
    say(takeOverText(pick.place, pick.draft.address.place?.name ?? null));
  };

  // „Artikel ergänzen“ (unter dem Mindestwert): zurück zu den Artikeln, Fokus ins Suchfeld.
  const moreItems = () => {
    if (locked) {
      say(lockedText);
      return;
    }
    if (onDraftChange(draft, setStep(draft, 'items'))) requestFocus('search');
  };

  return {
    changeCustomer,
    changeWhen,
    changeMinutes,
    changePreorder,
    changeAddress,
    changeRemember,
    choosePlace,
    pickStreet,
    takeOver,
    moreItems,
  };
}

// Ansage nach der Übernahme: was mit der Zone geschah, nie eine Angabe des Kunden. `outcome` ist bei Abholung `null`.
export function takeOverText(outcome: StreetPlaceOutcome | null, zoneName: string | null): string {
  const taken = 'Gemerkter Kunde übernommen.';
  switch (outcome) {
    case 'set':
      return zoneName === null ? `${taken} Zone gesetzt.` : `${taken} Zone gesetzt: ${zoneName}.`;
    case 'changed':
      return zoneName === null ? `${taken} Zone geändert.` : `${taken} Zone geändert: ${zoneName}.`;
    case 'missing':
      return `${taken} Bitte Zone wählen.`;
    case 'unlisted':
      return `${taken} Zone prüfen.`;
    case 'kept':
    case 'places_unavailable':
    case null:
      return taken;
    default: {
      const unknown: never = outcome;
      return unknown;
    }
  }
}
