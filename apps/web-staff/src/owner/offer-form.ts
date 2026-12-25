import {
  OrderTypeSchema,
  type CreateOfferBody,
  type OfferSelection,
  type OrderType,
  type OwnerOffer,
  type UpdateOfferBody,
} from '@fluvo/schemas';
import { euroInputText, isEuroShaped, parseEuroInput } from '../new-order/money-input';
import { WEEK } from './offers-text';

// Was im Blatt „Angebot“ steht, als reiner Zustand. Die Auswahl je Kategorie bleibt beim Wechsel der Kategorie
// erhalten, die der anderen Art beim Wechsel der Art; geschickt wird nur die gewählte. Aus dem Zustand entstehen der
// Körper zum Anlegen und beim Ändern ein Patch: nur geänderte Felder, Gerichte als Zugänge und Abgänge. Die App
// wandelt nur (Euro → Cent, Tage → 0 = Sonntag), sie rechnet keinen Preis.

export type PickMode = OfferSelection['mode'];

// `sizes` leer gelassen (`[]`) heißt: noch keine Größe gewählt; `null`: jede Größe.
export interface ChosenItem {
  readonly itemId: string;
  readonly sizes: readonly string[] | null;
}

export interface CategoryChoice {
  readonly sizeId: string | null;
  readonly excluded: readonly string[];
}

export type FieldKey = 'name' | 'price' | 'days' | 'types' | 'mode' | 'category' | 'size' | 'items';

export interface FormErrors {
  readonly fields: Readonly<Partial<Record<FieldKey, string>>>;
  // Je Gericht (ID) ein Hinweis: fehlende Größe oder eine Ablehnung des Servers.
  readonly items: Readonly<Record<string, string>>;
  // Was keinem Feld gehört; steht über „Speichern“.
  readonly form: string | null;
}

export const NO_ERRORS: FormErrors = { fields: {}, items: {}, form: null };

export interface OfferForm {
  // `null`: neues Angebot.
  readonly offerId: string | null;
  readonly name: string;
  readonly price: string;
  readonly weekdays: readonly number[];
  // Gilt zusätzlich an den eingetragenen Feiertagen (ADR 0065, Variante B).
  readonly holidays: boolean;
  readonly orderTypes: readonly OrderType[];
  readonly active: boolean;
  readonly mode: PickMode | null;
  readonly categoryId: string | null;
  readonly byCategory: Readonly<Record<string, CategoryChoice>>;
  readonly items: readonly ChosenItem[];
  readonly errors: FormErrors;
}

const NO_CHOICE: CategoryChoice = { sizeId: null, excluded: [] };
// Gespeichert wird 0 = Sonntag aufsteigend; die Woche im Blatt ist dieselbe wie in der Liste.
const ALL_DAYS: readonly number[] = WEEK.map((entry) => entry.day).sort((a, b) => a - b);

export function emptyForm(): OfferForm {
  return {
    offerId: null,
    name: '',
    price: '',
    weekdays: [],
    holidays: false,
    orderTypes: OrderTypeSchema.options,
    active: true,
    mode: null,
    categoryId: null,
    byCategory: {},
    items: [],
    errors: NO_ERRORS,
  };
}

// Je Gericht ein Eintrag; hat einer „jede Größe“, gilt das für das Gericht. Ebenso für einen Kombi-Bestandteil.
export function chosenOf(offer: Pick<OwnerOffer, 'entries'>): ChosenItem[] {
  const byItem = new Map<string, (string | null)[]>();
  for (const entry of offer.entries.filter((e) => e.role === 'include')) {
    byItem.set(entry.item.id, [...(byItem.get(entry.item.id) ?? []), entry.size?.id ?? null]);
  }
  return [...byItem].map(([itemId, sizes]) => ({
    itemId,
    sizes: sizes.includes(null) ? null : sizes.flatMap((size) => (size === null ? [] : [size])),
  }));
}

export function formOf(offer: OwnerOffer): OfferForm {
  const { selection } = offer;
  const excluded = offer.entries.filter((e) => e.role === 'exclude').map((e) => e.item.id);
  return {
    ...emptyForm(),
    offerId: offer.id,
    name: offer.name,
    price: euroInputText(offer.price_cents),
    weekdays: [...offer.weekdays],
    holidays: offer.holidays,
    orderTypes: [...offer.order_types],
    active: offer.active,
    mode: selection.mode,
    categoryId: selection.mode === 'category' ? selection.category.id : null,
    byCategory:
      selection.mode === 'category'
        ? { [selection.category.id]: { sizeId: selection.size?.id ?? null, excluded } }
        : {},
    items: selection.mode === 'items' ? chosenOf(offer) : [],
  };
}

export function categoryChoice(form: OfferForm): CategoryChoice {
  return form.categoryId === null ? NO_CHOICE : (form.byCategory[form.categoryId] ?? NO_CHOICE);
}

// --- Ändern im Blatt --------------------------------------------------------------------------------------------

// Was der Inhaber ändert, macht den allgemeinen Fehler über „Speichern“ hinfällig.
export function withoutFormError(form: OfferForm): OfferForm {
  return form.errors.form === null ? form : { ...form, errors: { ...form.errors, form: null } };
}

export function withoutField(errors: FormErrors, key: FieldKey): FormErrors {
  if (errors.fields[key] === undefined) return errors;
  const fields = { ...errors.fields };
  delete fields[key];
  return { ...errors, fields };
}

function withoutItem(errors: FormErrors, itemId: string): FormErrors {
  if (errors.items[itemId] === undefined) return errors;
  const items = { ...errors.items };
  delete items[itemId];
  return { ...errors, items };
}

function toggled<T>(list: readonly T[], value: T, order: readonly T[]): T[] {
  const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  return order.filter((v) => next.includes(v));
}

export function toggleDay(form: OfferForm, day: number): OfferForm {
  return {
    ...form,
    weekdays: toggled(form.weekdays, day, ALL_DAYS),
    errors: withoutField(form.errors, 'days'),
  };
}

// „Jeden Tag“: alle sieben; sind schon alle gewählt, keiner.
export function toggleAllDays(form: OfferForm): OfferForm {
  return {
    ...form,
    weekdays: form.weekdays.length === ALL_DAYS.length ? [] : [...ALL_DAYS],
    errors: withoutField(form.errors, 'days'),
  };
}

// „Feiertag“ an oder ab; zählt wie ein Tag für „mindestens ein Tag“.
export function toggleHolidays(form: OfferForm): OfferForm {
  return { ...form, holidays: !form.holidays, errors: withoutField(form.errors, 'days') };
}

export function toggleType(form: OfferForm, type: OrderType): OfferForm {
  return {
    ...form,
    orderTypes: toggled(form.orderTypes, type, OrderTypeSchema.options),
    errors: withoutField(form.errors, 'types'),
  };
}

// Die Auswahl der anderen Art bleibt stehen, nur die gewählte wird geschickt.
export function chooseMode(form: OfferForm, mode: PickMode): OfferForm {
  return { ...form, mode, errors: withoutField(form.errors, 'mode') };
}

// Größe und Ausnahmen der vorigen Kategorie bleiben unter ihr gespeichert.
export function chooseCategory(form: OfferForm, categoryId: string): OfferForm {
  return { ...form, categoryId, errors: withoutField(form.errors, 'category') };
}

function withChoice(form: OfferForm, change: Partial<CategoryChoice>): OfferForm {
  if (form.categoryId === null) return form;
  return {
    ...form,
    byCategory: { ...form.byCategory, [form.categoryId]: { ...categoryChoice(form), ...change } },
  };
}

export function chooseSize(form: OfferForm, sizeId: string): OfferForm {
  const next = withChoice(form, { sizeId });
  return { ...next, errors: withoutField(next.errors, 'size') };
}

export function exclude(form: OfferForm, itemId: string): OfferForm {
  const { excluded } = categoryChoice(form);
  return excluded.includes(itemId) ? form : withChoice(form, { excluded: [...excluded, itemId] });
}

export function unexclude(form: OfferForm, itemId: string): OfferForm {
  const next = withChoice(form, {
    excluded: categoryChoice(form).excluded.filter((id) => id !== itemId),
  });
  return { ...next, errors: withoutItem(next.errors, itemId) };
}

export function addItem(form: OfferForm, itemId: string): OfferForm {
  if (form.items.some((item) => item.itemId === itemId)) return form;
  return {
    ...form,
    items: [...form.items, { itemId, sizes: null }],
    errors: withoutField(form.errors, 'items'),
  };
}

export function removeItem(form: OfferForm, itemId: string): OfferForm {
  return {
    ...form,
    items: form.items.filter((item) => item.itemId !== itemId),
    errors: withoutItem(form.errors, itemId),
  };
}

// `null`: jede Größe; sonst eine Größe an- oder abwählen, in der Reihenfolge der Kategorie.
export function setItemSize(
  form: OfferForm,
  itemId: string,
  sizeId: string | null,
  order: readonly string[],
): OfferForm {
  return {
    ...form,
    items: form.items.map((item) => {
      if (item.itemId !== itemId) return item;
      if (sizeId === null) return { itemId, sizes: null };
      return { itemId, sizes: toggled(item.sizes ?? [], sizeId, order) };
    }),
    errors: withoutItem(form.errors, itemId),
  };
}

// --- Senden -----------------------------------------------------------------------------------------------------

export function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

// Ein Preis zählt nur über 0 Cent.
export function priceOf(form: OfferForm): number | null {
  const cents = parseEuroInput(form.price);
  return cents === null || cents === 0 ? null : cents;
}

export type PriceProblem = 'missing' | 'unreadable' | 'zero' | 'too_high';

// Warum der Preis nicht zählt; `null`: Er zählt. Nur Lesen der Eingabe, keine Preisregel.
export function priceProblem(text: string): PriceProblem | null {
  if (text.trim() === '') return 'missing';
  const cents = parseEuroInput(text);
  if (cents === null) return isEuroShaped(text) ? 'too_high' : 'unreadable';
  return cents === 0 ? 'zero' : null;
}

// Ein Eintrag der Liste in der Form des Befehls.
type Entry = Extract<OfferSelection, { readonly mode: 'items' }>['items'][number];

function entriesOf(items: readonly ChosenItem[]): Entry[] {
  return items.flatMap((item): Entry[] =>
    item.sizes === null
      ? [{ item_id: item.itemId, size_id: null }]
      : item.sizes.map((size) => ({ item_id: item.itemId, size_id: size })),
  );
}

// `null`, solange die Art oder die Kategorie fehlt.
export function selectionOf(form: OfferForm): OfferSelection | null {
  if (form.mode === 'items') return { mode: 'items', items: entriesOf(form.items) };
  if (form.mode !== 'category' || form.categoryId === null) return null;
  const choice = categoryChoice(form);
  return {
    mode: 'category',
    category_id: form.categoryId,
    size_id: choice.sizeId,
    excluded_item_ids: [...choice.excluded],
  };
}

// Der Körper ohne Schlüssel; `null`, solange Pflichtangaben fehlen (das sagt `validate`).
export function createBodyOf(form: OfferForm): Omit<CreateOfferBody, 'idempotency_key'> | null {
  const price = priceOf(form);
  const selection = selectionOf(form);
  if (price === null || selection === null) return null;
  return {
    name: cleanName(form.name),
    price_cents: price,
    weekdays: [...form.weekdays],
    // Ohne Angabe gilt es nicht an Feiertagen; genannt wird es nur, wenn es gilt.
    ...(form.holidays ? { holidays: true } : {}),
    order_types: [...form.orderTypes],
    active: form.active,
    selection,
  };
}

export type OfferPatch = Omit<UpdateOfferBody, 'idempotency_key'>;

export const sameSet = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((value) => b.includes(value));

const pairKey = (entry: Entry) => `${entry.item_id}|${entry.size_id ?? ''}`;

// Wie viele Einträge die gewählte Art schickt: Gerichte je Größe bzw. Ausnahmen.
export function entryCount(form: OfferForm): number {
  return form.mode === 'items'
    ? entriesOf(form.items).length
    : categoryChoice(form).excluded.length;
}

export const sameSizes = (a: ChosenItem['sizes'], b: ChosenItem['sizes']) =>
  a === null || b === null ? a === b : sameSet(a, b);

// Zugänge und Abgänge nur für Gerichte, deren Auswahl im Blatt sich geändert hat. Abgänge kommen aus den gespeicherten
// Einträgen, nicht aus der zusammengefassten Anzeige: Steht ein Gericht aus älterem Bestand mit „jede Größe“ und einer
// bestimmten Größe da, gehen beim Herausnehmen beide.
function itemsPatch(form: OfferForm, base: OwnerOffer): OfferPatch {
  const shown = new Map(chosenOf(base).map((item) => [item.itemId, item.sizes]));
  const wanted = new Map(form.items.map((item) => [item.itemId, item.sizes]));
  const changed = (id: string) => {
    const before = shown.get(id);
    const after = wanted.get(id);
    return before === undefined || after === undefined || !sameSizes(before, after);
  };
  const touched = new Set([...shown.keys(), ...wanted.keys()].filter(changed));
  const before = base.entries
    .filter((entry) => entry.role === 'include' && touched.has(entry.item.id))
    .map((entry): Entry => ({ item_id: entry.item.id, size_id: entry.size?.id ?? null }));
  const after = entriesOf(form.items.filter((item) => touched.has(item.itemId)));
  const add = after.filter((entry) => !before.some((b) => pairKey(b) === pairKey(entry)));
  const remove = before.filter((entry) => !after.some((a) => pairKey(a) === pairKey(entry)));
  return {
    ...(add.length === 0 ? {} : { add_items: add }),
    ...(remove.length === 0 ? {} : { remove_items: remove }),
  };
}

function exclusionsPatch(form: OfferForm, base: OwnerOffer): OfferPatch {
  const before = base.entries.filter((e) => e.role === 'exclude').map((e) => e.item.id);
  const after = categoryChoice(form).excluded;
  const add = after.filter((id) => !before.includes(id));
  const remove = before.filter((id) => !after.includes(id));
  return {
    ...(add.length === 0 ? {} : { add_excluded_item_ids: add }),
    ...(remove.length === 0 ? {} : { remove_excluded_item_ids: remove }),
  };
}

// Nur, was sich gegenüber `base` geändert hat: dem Stand beim Öffnen bzw. nach dem Neuladen dem neuen Stand, dessen
// nicht angefasste Teile das Formular vorher übernommen hat (`mergeWith`). Ein Preis, der sich nicht lesen lässt,
// fehlt hier; ob er trotzdem als Änderung zählt, sagt `isDirty`.
export function patchOf(form: OfferForm, base: OwnerOffer): OfferPatch {
  const name = cleanName(form.name);
  const price = priceOf(form);
  return {
    ...(name === base.name ? {} : { name }),
    ...(price === null || price === base.price_cents ? {} : { price_cents: price }),
    ...(sameSet(form.weekdays, base.weekdays) ? {} : { weekdays: [...form.weekdays] }),
    ...(form.holidays === base.holidays ? {} : { holidays: form.holidays }),
    ...(sameSet(form.orderTypes, base.order_types) ? {} : { order_types: [...form.orderTypes] }),
    ...(base.selection.mode === 'items' ? itemsPatch(form, base) : exclusionsPatch(form, base)),
  };
}

// Neues Angebot: Ist schon etwas eingetragen oder anders gewählt als im leeren Blatt?
export function isStarted(form: OfferForm): boolean {
  return (
    cleanName(form.name) !== '' ||
    form.price.trim() !== '' ||
    form.weekdays.length > 0 ||
    form.holidays ||
    !sameSet(form.orderTypes, OrderTypeSchema.options) ||
    !form.active ||
    form.mode !== null ||
    form.items.length > 0
  );
}

export function isDirty(form: OfferForm, base: OwnerOffer): boolean {
  if (Object.keys(patchOf(form, base)).length > 0) return true;
  return priceOf(form) === null && form.price.trim() !== euroInputText(base.price_cents);
}
