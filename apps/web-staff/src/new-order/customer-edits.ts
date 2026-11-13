import { minutesLabel } from './delivery-format';
import {
  chooseMinutes,
  chooseWhen,
  setAddressField,
  setCustomerField,
  setPreorderField,
  setStep,
  type AddressField,
  type CustomerField,
  type DraftEdit,
  type OrderDraft,
  type PreorderField,
} from './order-draft';
import type { FocusTarget } from './use-draft-focus';

// Einfache Handgriffe im Schritt „Kunde“ der Seite „Neue Bestellung“: Kundenfelder, Zeit, Adressfelder und
// „Artikel ergänzen“. Ohne eigenen Zustand: die Seite ruft das bei jedem Zeichnen auf, die Handler lesen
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

  // „Artikel ergänzen“ (unter dem Mindestwert): zurück zu den Artikeln, Fokus ins Suchfeld.
  const moreItems = () => {
    if (locked) {
      say(lockedText);
      return;
    }
    if (onDraftChange(draft, setStep(draft, 'items'))) requestFocus('search');
  };

  return { changeCustomer, changeWhen, changeMinutes, changePreorder, changeAddress, moreItems };
}
