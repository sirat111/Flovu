import type { ComboConflictCode, ComboSaveRejection } from '../api/owner-offers';
import { categoryChoice, NO_ERRORS, type FieldKey } from './offer-form';
import { MAX_PIECES, type ComboForm, type ComboPart } from './combo-form';
import { COMBO_KEYS, TOPPINGS_MISSING } from './combo-check';
import { KEYS } from './offer-sheet-text';

// Was das Blatt „Kombi“ aus einer Ablehnung des Servers macht: Betrifft sie einen Bestandteil, steht der Grund an ihm
// (an den betroffenen Gerichten, wenn der Server sie nennt) und oben im Blatt ein Hinweis mit „Zur Stelle“; sonst steht
// sie am Feld oder oben. Nur Zuordnung und Text; gesendet und neu geladen wird im Hook.

export type ComboRejectionAction =
  | { readonly kind: 'session_expired' }
  // Die Kombi gibt es nicht mehr (beim Ändern).
  | { readonly kind: 'gone' }
  // Ob es angekommen ist, ist offen.
  | { readonly kind: 'unclear' }
  | {
      readonly kind: 'errors';
      readonly form: ComboForm;
      readonly focus: readonly string[];
      readonly say: string | null;
      readonly reloadMenu: boolean;
    };

// Der Hinweis oben zu einem Bestandteil; die Nummer setzt die Ansicht beim Zeichnen ein.
export function partTopText(index: number, menu: boolean): string {
  return menu
    ? `Die Speisekarte wurde inzwischen geändert. Bestandteil ${index + 1} prüfen.`
    : `Bestandteil ${index + 1} prüfen.`;
}
const CREATE_GONE = 'Kategorie oder Gericht gibt es nicht mehr — die Karte wird neu geladen.';
const TOO_MANY = `Höchstens ${MAX_PIECES} Stück je Kombi. Bitte die Anzahl verringern.`;
const NO_DAYS = 'Bitte mindestens einen Tag oder „Feiertag“ wählen.';
const NO_ITEMS = 'Bitte mindestens ein Gericht wählen.';

// Was an einem Gericht eines Bestandteils nicht passt, in Worten der Kombi.
const ITEM_TEXT: Readonly<
  Record<
    Exclude<
      ComboConflictCode,
      | 'no_days'
      | 'no_components'
      | 'too_many_pieces'
      | 'no_items'
      | 'topping_duplicate'
      | 'toppings_missing'
    >,
    string
  >
> = {
  size_not_priced: 'Für diese Größe hat das Gericht keinen Preis. Bitte die Größen prüfen.',
  size_not_in_category:
    'Diese Größe gehört nicht zur Kategorie des Gerichts. Bitte die Größen prüfen.',
  overlapping_sizes: '„Jede Größe“ und eine bestimmte Größe überschneiden sich. Bitte eins wählen.',
  item_duplicate: 'Steht doppelt in diesem Bestandteil. Bitte einmal entfernen.',
  exclude_outside_category: 'Gehört nicht mehr zur Kategorie. Bitte wieder aufnehmen.',
};

// Ohne ein Gericht, das im Bestandteil steht, gilt der Grund dem ganzen Bestandteil.
const PART_TEXT: Readonly<Record<keyof typeof ITEM_TEXT, string>> = {
  size_not_priced: 'Für diese Größe hat ein Gericht keinen Preis mehr. Bitte die Auswahl prüfen.',
  size_not_in_category:
    'Diese Größe gehört nicht mehr zur Kategorie eines Gerichts. Bitte die Auswahl prüfen.',
  overlapping_sizes:
    '„Jede Größe“ und eine bestimmte Größe überschneiden sich. Bitte die Auswahl prüfen.',
  item_duplicate: 'Ein Gericht steht doppelt in diesem Bestandteil. Bitte die Auswahl prüfen.',
  exclude_outside_category:
    'Eine Ausnahme gehört nicht mehr zur Kategorie. Bitte die Ausnahmen prüfen.',
};
const TOPPING_DUPLICATE = 'Ein Belag ist doppelt gewählt. Bitte einmal abwählen.';
const INVALID = 'So lässt sich das nicht speichern. Bitte die Angaben prüfen.';
export const IN_PROGRESS_GAVE_UP = 'Speichern dauert — bitte gleich noch einmal.';

// Codes, die sagen, dass sich die Karte geändert hat: Sie wird neu geladen.
const MENU_CODES: readonly ComboConflictCode[] = [
  'size_not_priced',
  'size_not_in_category',
  'exclude_outside_category',
];

const HEAD_PATHS: readonly (readonly [path: string, key: FieldKey, text: string, focus: string])[] =
  [
    ['name', 'name', 'Dieser Name lässt sich so nicht speichern. Bitte prüfen.', KEYS.name],
    [
      'price_cents',
      'price',
      'Dieser Preis lässt sich so nicht speichern. Bitte prüfen.',
      KEYS.price,
    ],
    ['weekdays', 'days', 'Diese Tage lassen sich so nicht speichern. Bitte prüfen.', KEYS.allDays],
    [
      'order_types',
      'types',
      'Diese Bestellarten lassen sich so nicht speichern. Bitte prüfen.',
      'type-delivery',
    ],
  ];

function topError(form: ComboForm, text: string, reloadMenu = false): ComboRejectionAction {
  return {
    kind: 'errors',
    form: { ...form, top: { kind: 'text', text } },
    focus: [COMBO_KEYS.top],
    say: null,
    reloadMenu,
  };
}

function headError(
  form: ComboForm,
  key: FieldKey,
  text: string,
  focus: string,
): ComboRejectionAction {
  return {
    kind: 'errors',
    form: { ...form, head: { ...form.head, errors: { ...NO_ERRORS, fields: { [key]: text } } } },
    focus: [focus],
    // Der Fokus geht ans Feld, dessen Beschreibung den Grund vorliest; eine Ansage wäre doppelt.
    say: null,
    reloadMenu: false,
  };
}

function invalidAction(form: ComboForm, paths: readonly string[]): ComboRejectionAction {
  const hit = HEAD_PATHS.find(([path]) =>
    paths.some((p) => p === path || p.startsWith(`${path}.`)),
  );
  if (hit === undefined) return topError(form, INVALID);
  const [, key, text, focus] = hit;
  return headError(form, key, text, focus);
}

// Gerichte, die im Bestandteil stehen: in der Liste die gewählten, in der Kategorie die Ausnahmen.
function shownItems(part: ComboPart): readonly string[] {
  const { pick } = part;
  return pick.mode === 'items'
    ? pick.items.map((item) => item.itemId)
    : categoryChoice(pick).excluded;
}

function partRejection(
  form: ComboForm,
  index: number,
  error: ComboConflictCode,
  itemIds: readonly string[],
): ComboRejectionAction {
  const part = form.parts[index];
  if (part === undefined) return topError(form, INVALID);
  const reloadMenu = MENU_CODES.includes(error);
  const withPart = (next: ComboPart): ComboRejectionAction => ({
    kind: 'errors',
    form: {
      ...form,
      parts: form.parts.map((p, at) => (at === index ? next : p)),
      top: { kind: 'part', menu: reloadMenu },
      open: form.open === index ? index : null,
    },
    focus: [COMBO_KEYS.top],
    say: null,
    reloadMenu,
  });
  const errors = { ...NO_ERRORS };
  switch (error) {
    case 'topping_duplicate':
      return withPart({ ...part, toppingsError: TOPPING_DUPLICATE });
    case 'toppings_missing':
      return withPart({ ...part, toppingsError: TOPPINGS_MISSING });
    case 'no_items':
      return withPart({
        ...part,
        pick: {
          ...part.pick,
          errors:
            part.pick.mode === 'items'
              ? { ...errors, fields: { items: NO_ITEMS } }
              : { ...errors, form: NO_ITEMS },
        },
      });
    case 'no_days':
    case 'no_components':
    case 'too_many_pieces':
      return topError(form, INVALID);
    default: {
      const text = ITEM_TEXT[error];
      const shown = itemIds.filter((id) => shownItems(part).includes(id));
      return withPart({
        ...part,
        pick: {
          ...part.pick,
          errors:
            shown.length > 0
              ? { ...errors, items: Object.fromEntries(shown.map((id) => [id, text])) }
              : { ...errors, form: PART_TEXT[error] },
        },
      });
    }
  }
}

export function comboRejectionAction(
  form: ComboForm,
  outcome: ComboSaveRejection,
): ComboRejectionAction {
  const editing = form.offerId !== null;
  switch (outcome.status) {
    case 'session_expired':
      return { kind: 'session_expired' };
    case 'unclear':
      return { kind: 'unclear' };
    case 'not_found':
      return editing ? { kind: 'gone' } : topError(form, CREATE_GONE, true);
    case 'invalid':
      return invalidAction(form, outcome.paths);
    case 'forbidden':
      return topError(form, 'Das darf nur der Inhaber.');
    case 'rate_limited':
      return topError(
        form,
        `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal speichern.`,
      );
    case 'key_reused':
      return topError(
        form,
        'Diese Anfrage wurde schon mit anderem Inhalt gesendet — bitte erneut speichern.',
      );
    case 'in_progress':
      return topError(form, IN_PROGRESS_GAVE_UP);
    case 'conflict': {
      const { error, componentIndex } = outcome;
      if (error === 'no_days') {
        return headError(form, 'days', NO_DAYS, KEYS.allDays);
      }
      if (error === 'no_components') {
        return {
          kind: 'errors',
          form: { ...form, partsError: 'Bitte mindestens einen Bestandteil hinzufügen.' },
          focus: [COMBO_KEYS.addPart],
          say: 'Bitte mindestens einen Bestandteil hinzufügen.',
          reloadMenu: false,
        };
      }
      if (error === 'too_many_pieces') return topError(form, TOO_MANY);
      if (componentIndex === null) return topError(form, INVALID);
      return partRejection(form, componentIndex, error, outcome.itemIds);
    }
  }
}
