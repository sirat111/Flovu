import type {
  CreateOfferOutcome,
  OfferConflictCode,
  OfferSaveRejection,
  UpdateOfferOutcome,
} from '../api/owner-offers';
import {
  categoryChoice,
  NO_ERRORS,
  type FieldKey,
  type FormErrors,
  type OfferForm,
} from './offer-form';
import {
  itemErrorKey,
  itemSizeKey,
  KEYS,
  UNCLEAR_CREATE,
  unexcludeKey,
  unpickKey,
} from './offer-sheet-text';

// Was das Blatt „Angebot“ aus einer Antwort des Servers macht: Ablehnungen stehen am Feld bzw. an den betroffenen
// Gerichten, sonst über „Speichern“. Beim Ändern heißen „gibt es nicht“, „steht schon darin“ und ein unklarer Ausgang
// oft nur, dass der gespeicherte Stand ein anderer ist als beim Öffnen: Dann richtet das Blatt sich neu aus
// (`realign`). Nur Zuordnung und Text; gesendet und neu geladen wird im Hook.

export type SaveOutcome = CreateOfferOutcome | UpdateOfferOutcome;

export type SaveAction =
  | { readonly kind: 'saved'; readonly offerId: string; readonly changed: boolean }
  | { readonly kind: 'session_expired' }
  // Nur beim Ändern: Liste neu laden und den Vergleich am neuen Stand ausrichten. `unchanged`: was gilt, wenn das
  // Angebot unverändert dasteht; `null`: dann die Karte prüfen.
  | {
      readonly kind: 'realign';
      readonly cause: 'stale' | 'unclear';
      readonly unchanged: ErrorsAction | null;
    }
  | ErrorsAction;

export interface ErrorsAction {
  readonly kind: 'errors';
  readonly errors: FormErrors;
  // Fokusziele der Reihe nach; das erste, das dasteht, bekommt den Fokus.
  readonly focus: readonly string[];
  // Ansage; `null`: Der Fokus liest den Fehler über „Speichern“ selbst vor.
  readonly say: string | null;
  readonly reloadMenu: boolean;
  // Das Feld, um das es geht: Nach dem Neuladen der Karte steht sein Ziel vielleicht anders da.
  readonly field: FieldKey | null;
}

const INVALID_FIELD: readonly (readonly [path: string, key: FieldKey, text: string])[] = [
  ['name', 'name', 'Dieser Name lässt sich so nicht speichern. Bitte prüfen.'],
  ['price_cents', 'price', 'Dieser Preis lässt sich so nicht speichern. Bitte prüfen.'],
  ['weekdays', 'days', 'Diese Tage lassen sich so nicht speichern. Bitte prüfen.'],
  ['order_types', 'types', 'Diese Bestellarten lassen sich so nicht speichern. Bitte prüfen.'],
  [
    'selection.category_id',
    'category',
    'Diese Kategorie lässt sich so nicht speichern. Bitte neu wählen.',
  ],
  ['selection.size_id', 'size', 'Diese Größe lässt sich so nicht speichern. Bitte neu wählen.'],
];

const ITEM_TEXT: Readonly<Record<OfferConflictCode, string>> = {
  size_not_priced: 'Für diese Größe hat das Gericht keinen Preis. Bitte die Größen prüfen.',
  size_not_in_category:
    'Diese Größe gehört nicht zur Kategorie des Gerichts. Bitte die Größen prüfen.',
  overlapping_sizes: '„Jede Größe“ und eine bestimmte Größe überschneiden sich. Bitte eins wählen.',
  item_duplicate: 'Steht doppelt im Angebot. Bitte einmal entfernen.',
  exclude_outside_category: 'Gehört nicht mehr zur Kategorie. Bitte wieder aufnehmen.',
  no_items: 'Bitte mindestens ein Gericht wählen.',
  no_days: 'Bitte mindestens einen Tag oder „Feiertag“ wählen.',
};

// Ablehnungen, die eine Größe betreffen: Der Fokus geht auf die Größenwahl, nie auf „Entfernen“.
const SIZE_CONFLICTS: readonly OfferConflictCode[] = [
  'size_not_priced',
  'size_not_in_category',
  'overlapping_sizes',
];

const SIZE_GONE =
  'Diese Größe gehört nicht mehr zur Kategorie. Die Karte wird neu geladen; bitte neu wählen.';
const CREATE_GONE = 'Kategorie oder Gericht gibt es nicht mehr — die Karte wird neu geladen.';
export const IN_PROGRESS_GAVE_UP = 'Speichern dauert — bitte gleich noch einmal.';

function formError(text: string, reloadMenu = false): ErrorsAction {
  return {
    kind: 'errors',
    errors: { ...NO_ERRORS, form: text },
    focus: [KEYS.formError],
    say: null,
    reloadMenu,
    field: null,
  };
}

function fieldError(key: FieldKey, text: string, focus: string, reloadMenu = false): ErrorsAction {
  return {
    kind: 'errors',
    errors: { ...NO_ERRORS, fields: { [key]: text } },
    focus: [focus],
    say: text,
    reloadMenu,
    field: key,
  };
}

export interface ResultContext {
  readonly form: OfferForm;
  // Fokusziel eines Feldes (bei Gruppen ihr Tab-Halt).
  readonly focusOf: (key: FieldKey) => string;
  readonly labelOf: (itemId: string) => string;
  // Nummer und Name, soweit Karte oder Angebot das Gericht kennen; `null`: unbekannt.
  readonly knownLabelOf: (itemId: string) => string | null;
}

function invalidAction(paths: readonly string[], context: ResultContext): SaveAction {
  const hit = INVALID_FIELD.find(([path]) =>
    paths.some((p) => p === path || p.startsWith(`${path}.`)),
  );
  if (hit === undefined) {
    return formError('So lässt sich das nicht speichern. Bitte die Angaben prüfen.');
  }
  const [, key, text] = hit;
  return fieldError(key, text, context.focusOf(key));
}

// Gerichte, die im Blatt stehen: in der Liste die gewählten, in der Kategorie die Ausnahmen.
function shownItems(form: OfferForm): readonly string[] {
  return form.mode === 'items'
    ? form.items.map((item) => item.itemId)
    : categoryChoice(form).excluded;
}

function rowFocus(form: OfferForm, itemId: string, error: OfferConflictCode): string[] {
  if (form.mode !== 'items') return [unexcludeKey(itemId), itemErrorKey(itemId)];
  // Ohne Größenwahl (Gericht ohne Größen, Karte nicht geladen) der Fehler selbst: Ein reflexhaftes Enter löscht nichts.
  if (SIZE_CONFLICTS.includes(error)) return [itemSizeKey(itemId), itemErrorKey(itemId)];
  return [unpickKey(itemId)];
}

function unshownText(text: string, itemIds: readonly string[], context: ResultContext): string {
  const labels = itemIds.flatMap((id) => {
    const label = context.knownLabelOf(id);
    return label === null ? [] : [label];
  });
  return labels.length === 0 ? text : `${labels.join(', ')}: ${text}`;
}

function conflictAction(
  error: OfferConflictCode,
  itemIds: readonly string[],
  context: ResultContext,
): SaveAction {
  const editing = context.form.offerId !== null;
  // Beim Ändern heißt das: Der Zugang ist inzwischen schon gespeichert.
  if (error === 'item_duplicate' && editing) {
    return { kind: 'realign', cause: 'stale', unchanged: null };
  }
  const shown = conflictErrors(error, itemIds, context);
  // Beim Ändern kann die Überschneidung von Größen kommen, die ein anderes Gerät inzwischen gespeichert hat; steht das
  // Angebot unverändert da, gilt der Fehler am Gericht.
  if (error === 'overlapping_sizes' && editing) {
    return { kind: 'realign', cause: 'stale', unchanged: shown };
  }
  return shown;
}

function conflictErrors(
  error: OfferConflictCode,
  itemIds: readonly string[],
  context: ResultContext,
): ErrorsAction {
  const { form } = context;
  const editing = form.offerId !== null;
  const text = ITEM_TEXT[error];
  const reloadMenu = SIZE_CONFLICTS.includes(error);
  const shown = itemIds.filter((id) => shownItems(form).includes(id));
  const [first] = shown;
  if (first !== undefined) {
    return {
      kind: 'errors',
      errors: { ...NO_ERRORS, items: Object.fromEntries(shown.map((id) => [id, text])) },
      focus: rowFocus(form, first, error),
      say: `${context.labelOf(first)}: ${text}`,
      reloadMenu,
      field: null,
    };
  }
  if (error === 'no_days') return fieldError('days', text, KEYS.allDays);
  if (error === 'no_items' && form.mode === 'items') {
    return fieldError('items', text, KEYS.search);
  }
  if (error === 'size_not_in_category' && !editing && form.mode === 'category') {
    return fieldError('size', SIZE_GONE, context.focusOf('size'), true);
  }
  return formError(unshownText(text, itemIds, context), reloadMenu);
}

function rejectedAction(outcome: OfferSaveRejection, context: ResultContext): SaveAction {
  const editing = context.form.offerId !== null;
  switch (outcome.status) {
    case 'session_expired':
      return { kind: 'session_expired' };
    case 'not_found':
      return editing
        ? { kind: 'realign', cause: 'stale', unchanged: null }
        : formError(CREATE_GONE, true);
    case 'invalid':
      return invalidAction(outcome.paths, context);
    case 'conflict':
      return conflictAction(outcome.error, outcome.itemIds, context);
    case 'forbidden':
      return formError('Das darf nur der Inhaber.');
    case 'rate_limited':
      return formError(
        `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal speichern.`,
      );
    case 'key_reused':
      return formError(
        'Diese Anfrage wurde schon mit anderem Inhalt gesendet — bitte erneut speichern.',
      );
    case 'in_progress':
      return formError(IN_PROGRESS_GAVE_UP);
    case 'unclear':
      return editing
        ? { kind: 'realign', cause: 'unclear', unchanged: null }
        : formError(UNCLEAR_CREATE);
  }
}

export function actionOf(outcome: SaveOutcome, context: ResultContext): SaveAction {
  if (outcome.status !== 'ok') return rejectedAction(outcome, context);
  return 'offerId' in outcome
    ? { kind: 'saved', offerId: outcome.offerId, changed: true }
    : { kind: 'saved', offerId: context.form.offerId ?? '', changed: outcome.changed };
}
