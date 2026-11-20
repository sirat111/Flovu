import { MAX_OFFER_ENTRIES, MAX_ORDER_TOTAL_CENTS, type OwnerOffer } from '@fluvo/schemas';
import { formatCents } from '../orders/format';
import {
  categoryChoice,
  cleanName,
  entryCount,
  priceProblem,
  type FieldKey,
  type FormErrors,
  type OfferForm,
  type PriceProblem,
} from './offer-form';
import type { PickMenu } from './offer-menu';

// Texte und Fokusziele des Blatts „Angebot“ (Prototyp inhaber-angebote) und die Prüfung vor dem Senden: Sie sagt nur,
// was fehlt oder sich nicht lesen lässt und was nach dem Neuladen der Karte nicht mehr darauf steht; ob das Angebot so
// gilt, entscheidet der Server.

export const KEYS = {
  newOffer: 'new-offer',
  close: 'sheet-close',
  title: 'sheet-title',
  name: 'offer-name',
  price: 'offer-price',
  allDays: 'day-all',
  holidays: 'day-holidays',
  search: 'offer-search',
  save: 'offer-save',
  remove: 'remove-offer',
  removeYes: 'remove-yes',
  toggle: 'sheet-toggle',
  formError: 'offer-form-error',
  notice: 'offer-notice',
  menuReload: 'menu-reload',
  exceptionsHead: 'exceptions-head',
  chosenHead: 'chosen-head',
} as const;

export const editKey = (offerId: string) => `edit-${offerId}`;
export const unreadableKey = (offerId: string) => `unreadable-${offerId}`;
export const itemSizeKey = (itemId: string) => `isize-${itemId}-any`;
export const itemErrorKey = (itemId: string) => `item-error-${itemId}`;
export const unpickKey = (itemId: string) => `unpick-${itemId}`;
export const unexcludeKey = (itemId: string) => `unexclude-${itemId}`;

export const SAVED_RULE =
  'Gilt ab der nächsten Bestellung. Angenommene Bestellungen behalten ihren Preis.';
export const NAME_HINT = 'Höchstens 40 Zeichen. Der Name steht auf jedem Bon — keine Kundennamen.';
export const NAME_CUT = 'Der eingefügte Text war länger als 40 Zeichen und ist gekürzt.';
export const PRICE_HINT = 'Ersetzt den Kartenpreis. Extras kommen obendrauf.';
export const LOCKED = 'Kategorie und Größe lassen sich nach dem Anlegen nicht ändern.';
export const ONE_SIZE = 'Eine Größe je Angebot. Für eine zweite Größe ein zweites Angebot anlegen.';
export const UNCHANGED_WHY = 'Noch nichts geändert.';

// Was die Teile der Auswahl sagen: beim Tagespreis über ein Angebot, dessen Art und Kategorie nach dem Anlegen fest
// sind; bei einem Kombi-Bestandteil, dessen Auswahl beim Speichern als Ganzes ersetzt wird.
export interface PickWording {
  // Wie die Gruppen der Auswahl benannt sind: eigene Überschrift im Blatt oder Beschriftung unter einer Überschrift.
  readonly heading: 'h3' | 'p';
  readonly modeHint: string | null;
  readonly locked: string | null;
  readonly oneSize: string;
  readonly noSizes: (category: string) => string;
  readonly newDishes: { readonly title: string; readonly detail: string };
  // Status eines Gerichts der Kategorie, das dazugehört.
  readonly inSelection: string;
  readonly chosenTitle: string;
  readonly chosenHint: string | null;
}
export const GONE_TEXT = 'Das Angebot gibt es nicht mehr. Die Liste ist neu geladen.';
export const WAITING = 'Der Server arbeitet noch daran. Es wird kurz gewartet.';
export const MENU_FAILED =
  'Die Karte lädt gerade nicht. Gerichte lassen sich erst wählen, wenn sie da ist.';
export const MENU_MISSING_WHY = 'Die Karte ist noch nicht da: Anlegen geht erst mit der Karte.';
export const MENU_LOADING_WHY = 'Die Karte wird gerade geladen.';
export const UNCLEAR_CREATE =
  'Keine sichere Antwort vom Server. Unverändert noch einmal anlegen ist gefahrlos. Vor einer Änderung bitte in der Liste prüfen, ob das Angebot schon angelegt ist.';
export const CHANGED_AFTER_UNCLEAR =
  'Die Eingabe ist geändert, nachdem das Anlegen keine sichere Antwort bekam. Bitte erst in der Liste prüfen, ob das Angebot schon da ist. Dann noch einmal „Anlegen“.';

// Reihenfolge im Blatt: In dieser Folge nennt die Ansage die Fehler und bekommt das erste den Fokus.
const FIELD_ORDER: readonly FieldKey[] = [
  'name',
  'price',
  'days',
  'types',
  'mode',
  'category',
  'size',
  'items',
];

const MISSING: Readonly<Record<FieldKey, string>> = {
  name: 'Bitte einen Namen eingeben, zum Beispiel Pizzatag.',
  price: 'Bitte einen Preis eingeben, zum Beispiel 6,50.',
  days: 'Bitte mindestens einen Tag oder „Feiertag“ wählen.',
  types: 'Bitte mindestens eine Bestellart wählen.',
  mode: 'Bitte wählen: ganze Kategorie oder einzelne Gerichte.',
  category: 'Bitte eine Kategorie wählen.',
  size: 'Bitte eine Größe wählen.',
  items: 'Bitte mindestens ein Gericht wählen.',
};

const PRICE_TEXT: Readonly<Record<Exclude<PriceProblem, 'missing'>, string>> = {
  unreadable:
    'Der Preis lässt sich nicht lesen. Bitte nur Ziffern und ein Komma eingeben, zum Beispiel 6,50.',
  zero: 'Der Preis muss über 0 € liegen.',
  too_high: `Der Preis ist zu hoch: höchstens ${formatCents(MAX_ORDER_TOTAL_CENTS)}.`,
};

const MODE_WITHOUT_MENU = 'Die Karte ist noch nicht da. Bitte „Karte erneut laden“.';
const CATEGORY_GONE = 'Diese Kategorie steht nicht mehr auf der Karte. Bitte neu wählen.';
const SIZE_GONE = 'Diese Größe steht nicht mehr auf der Karte. Bitte neu wählen.';
const TOO_MANY = `Höchstens ${MAX_OFFER_ENTRIES} Gerichte und Größen je Angebot. Bitte einige entfernen oder ein zweites Angebot anlegen.`;
export const ITEM_GONE = 'Steht nicht mehr auf der Karte. Bitte entfernen.';
const EXCLUDED_GONE = 'Steht nicht mehr auf der Karte. Bitte wieder aufnehmen.';
const ITEM_SIZE_GONE = 'Diese Größe hat das Gericht nicht mehr. Bitte die Größen prüfen.';

export function itemSizeMissing(label: string): string {
  return `Für ${label} eine Größe wählen oder „Jede Größe“.`;
}

// Ein Feldfehler und ob er nur „fehlt“ sagt (für die Ansage „fehlt“ oder „passt nicht“).
type Problem = { readonly text: string; readonly missing: boolean } | null;

const missing = (key: FieldKey): Problem => ({ text: MISSING[key], missing: true });
const misfit = (text: string): Problem => ({ text, missing: false });

function priceField(form: OfferForm): Problem {
  const problem = priceProblem(form.price);
  if (problem === null) return null;
  return problem === 'missing' ? missing('price') : misfit(PRICE_TEXT[problem]);
}

// Kategorie und Größe wählt nur, wer anlegt; nach dem Neuladen der Karte kann die Wahl verschwunden sein.
function categoryFields(form: OfferForm, menu: PickMenu | null) {
  if (form.offerId !== null || form.mode !== 'category') return { category: null, size: null };
  if (form.categoryId === null) return { category: missing('category'), size: null };
  const category = menu?.categories.find((c) => c.id === form.categoryId);
  if (menu !== null && category === undefined) {
    return { category: misfit(CATEGORY_GONE), size: null };
  }
  const sizes = category?.sizes ?? [];
  const { sizeId } = categoryChoice(form);
  if (sizes.length === 0) return { category: null, size: null };
  if (sizeId === null) return { category: null, size: missing('size') };
  return { category: null, size: sizes.some((s) => s.id === sizeId) ? null : misfit(SIZE_GONE) };
}

function itemsField(form: OfferForm): Problem {
  if (form.mode === 'items' && form.items.length === 0) return missing('items');
  return entryCount(form) > MAX_OFFER_ENTRIES ? misfit(TOO_MANY) : null;
}

function fieldProblems(form: OfferForm, menu: PickMenu | null): Record<FieldKey, Problem> {
  return {
    name: cleanName(form.name) === '' ? missing('name') : null,
    price: priceField(form),
    days: form.weekdays.length === 0 && !form.holidays ? missing('days') : null,
    types: form.orderTypes.length === 0 ? missing('types') : null,
    mode: form.mode === null ? (menu === null ? misfit(MODE_WITHOUT_MENU) : missing('mode')) : null,
    ...categoryFields(form, menu),
    items: itemsField(form),
  };
}

interface ItemProblem {
  readonly id: string;
  readonly text: string;
  readonly missing: boolean;
  // Fokusziele der Reihe nach; das erste, das dasteht, bekommt den Fokus.
  readonly focus: readonly string[];
}

// Was dieses Angebot neu aufnimmt: Nur dafür zählt, ob es noch auf der Karte steht.
function storedPairs(base: OwnerOffer | null): Set<string> {
  return new Set(base?.entries.map((e) => `${e.role}|${e.item.id}|${e.size?.id ?? ''}`) ?? []);
}

function chosenProblems(
  form: OfferForm,
  menu: PickMenu | null,
  stored: Set<string>,
  labelOf: (itemId: string) => string,
): ItemProblem[] {
  return form.items.flatMap((item): ItemProblem[] => {
    const id = item.itemId;
    const sizeFocus = [itemSizeKey(id), itemErrorKey(id)];
    if (item.sizes?.length === 0) {
      return [{ id, text: itemSizeMissing(labelOf(id)), missing: true, focus: sizeFocus }];
    }
    if (menu === null) return [];
    const onMenu = menu.byId.get(id);
    const isNew = (size: string | null) => !stored.has(`include|${id}|${size ?? ''}`);
    if (onMenu === undefined) {
      const fresh = item.sizes === null ? isNew(null) : item.sizes.some(isNew);
      return fresh ? [{ id, text: ITEM_GONE, missing: false, focus: [unpickKey(id)] }] : [];
    }
    const priced = onMenu.sizes.map((size) => size.id);
    const lost = (item.sizes ?? []).some((size) => isNew(size) && !priced.includes(size));
    return lost ? [{ id, text: ITEM_SIZE_GONE, missing: false, focus: sizeFocus }] : [];
  });
}

function exceptionProblems(
  form: OfferForm,
  menu: PickMenu | null,
  stored: Set<string>,
): ItemProblem[] {
  if (menu === null) return [];
  return categoryChoice(form)
    .excluded.filter((id) => !stored.has(`exclude|${id}|`) && !menu.byId.has(id))
    .map((id) => ({ id, text: EXCLUDED_GONE, missing: false, focus: [unexcludeKey(id)] }));
}

export interface Checked {
  readonly errors: FormErrors;
  readonly count: number;
  // Fokusziele der Reihe nach (das erste, das dasteht) und was die Ansage zuerst nennt; `null`: nichts fehlt.
  readonly focus: readonly string[] | null;
  readonly say: string | null;
}

export function validate(
  form: OfferForm,
  menu: PickMenu | null,
  base: OwnerOffer | null,
  labelOf: (itemId: string) => string,
): Checked {
  const problems = fieldProblems(form, menu);
  const shownKeys = FIELD_ORDER.filter((key) => problems[key] !== null);
  const stored = storedPairs(base);
  const itemProblems =
    form.mode === 'items'
      ? chosenProblems(form, menu, stored, labelOf)
      : form.mode === 'category'
        ? exceptionProblems(form, menu, stored)
        : [];
  const fields: Partial<Record<FieldKey, string>> = {};
  for (const key of shownKeys) {
    const problem = problems[key];
    if (problem !== null) fields[key] = problem.text;
  }
  const items = Object.fromEntries(itemProblems.map((p) => [p.id, p.text]));
  const count = shownKeys.length + itemProblems.length;
  const [firstKey] = shownKeys;
  const [firstItem] = itemProblems;
  const allMissing =
    shownKeys.every((key) => problems[key]?.missing === true) &&
    itemProblems.every((p) => p.missing);
  const first = firstKey !== undefined ? (fields[firstKey] ?? null) : (firstItem?.text ?? null);
  return {
    errors: { fields, items, form: null },
    count,
    focus:
      firstKey !== undefined
        ? [fieldFocus(firstKey, form, menu)]
        : firstItem === undefined
          ? null
          : firstItem.focus,
    say: count === 0 ? null : summaryText(count, first, allMissing),
  };
}

// Die gewählte Option, wenn sie noch dasteht, sonst die erste.
function stopOf(options: readonly { readonly id: string }[], chosen: string | null): string {
  return (options.some((o) => o.id === chosen) ? chosen : null) ?? options[0]?.id ?? '';
}

// Das Fokusziel eines Feldes; bei einer Gruppe ihr Tab-Halt — eine Wahl, die nicht mehr auf der Karte steht, hat keinen.
export function fieldFocus(key: FieldKey, form: OfferForm, menu: PickMenu | null): string {
  switch (key) {
    case 'name':
      return KEYS.name;
    case 'price':
      return KEYS.price;
    case 'days':
      return KEYS.allDays;
    case 'types':
      return 'type-delivery';
    case 'mode':
      return menu === null ? KEYS.menuReload : `mode-${form.mode ?? 'category'}`;
    case 'category':
      return `category-${stopOf(menu?.categories ?? [], form.categoryId)}`;
    case 'size': {
      const sizes = menu?.categories.find((c) => c.id === form.categoryId)?.sizes ?? [];
      return `size-${stopOf(sizes, categoryChoice(form).sizeId)}`;
    }
    case 'items':
      return KEYS.search;
  }
}

function summaryText(count: number, first: string | null, allMissing: boolean): string {
  const head =
    count === 1
      ? allMissing
        ? 'Eine Angabe fehlt'
        : 'Eine Angabe passt nicht'
      : allMissing
        ? `${count} Angaben fehlen`
        : `${count} Angaben fehlen oder passen nicht`;
  return `${head}. ${first ?? ''}`.trim();
}

export const OFFER_WORDING: PickWording = {
  heading: 'h3',
  modeHint: 'Nur beim Anlegen wählbar, danach fest.',
  locked: LOCKED,
  oneSize: ONE_SIZE,
  noSizes: (category) =>
    `${category} hat keine Größen: Das Angebot gilt für jedes Gericht der Kategorie.`,
  newDishes: {
    title: 'Neue Gerichte sind automatisch dabei',
    detail:
      'Gerichte, die später in dieser Kategorie angelegt werden, sind automatisch im Angebot.',
  },
  inSelection: 'im Angebot',
  chosenTitle: 'Gewählte Gerichte',
  chosenHint: null,
};
