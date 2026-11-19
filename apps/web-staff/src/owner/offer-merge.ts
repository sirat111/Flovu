import type { OwnerOffer } from '@fluvo/schemas';
import { euroInputText } from '../new-order/money-input';
import { formatCents } from '../orders/format';
import {
  chosenOf,
  cleanName,
  priceOf,
  sameSet,
  sameSizes,
  type ChosenItem,
  type OfferForm,
} from './offer-form';
import { daysText, typesText } from './offers-text';

// Drei-Wege-Vergleich nach dem Neuladen: `opened` ist der Stand, mit dem das Blatt bisher verglichen hat, `current` der
// neu geladene. Was der Inhaber nicht angefasst hat (Formular gleich `opened`), übernimmt das Formular vom neuen
// Stand; so geht danach nur hinaus, was er selbst geändert hat, und nichts, was ein anderes Gerät inzwischen gespeichert
// hat, wird zurückgedreht. Hat er ein Feld geändert, das dort inzwischen anders steht, bleibt seine Eingabe, und das Feld
// trägt den gespeicherten Wert als Hinweis — auch nach einem weiteren Neuladen, solange der Konflikt besteht (`previous`).
// Ob ein Angebot so gilt, rechnet hier niemand.

export type ConflictField = 'name' | 'price' | 'days' | 'types';
const CONFLICT_FIELDS: readonly ConflictField[] = ['name', 'price', 'days', 'types'];
export type FieldConflicts = Readonly<Partial<Record<ConflictField, string>>>;

export interface Conflicts {
  readonly fields: FieldConflicts;
  // Je Gericht (ID), das im Formular steht: der Hinweis an seiner Zeile.
  readonly items: Readonly<Record<string, string>>;
}

export const NO_CONFLICTS: Conflicts = { fields: {}, items: {} };

export interface Merged {
  readonly form: OfferForm;
  readonly conflicts: Conflicts;
  // Was inzwischen an anderer Stelle anders gespeichert ist, als das Blatt es zeigte — in Alltagssprache.
  readonly changed: readonly string[];
  // Gerichte, die der Inhaber herausgenommen hat und die anderswo inzwischen geändert sind: Sie haben keine Zeile mehr.
  readonly removedConflicts: number;
}

// „Gilt an“ ist ein Feld: Wochentage und Feiertag zusammen, wie im Blatt in einer Gruppe.
type Days = { readonly weekdays: readonly number[]; readonly holidays: boolean };
const sameDays = (a: Days, b: Days) => a.holidays === b.holidays && sameSet(a.weekdays, b.weekdays);

const savedNote = (value: string) =>
  `Inzwischen gespeichert: ${value}. Beim Speichern gilt deine Eingabe.`;

// Ein Teil des Angebots im Vergleich: angefasst (Formular ≠ `opened`), anderswo geändert (`current` ≠ `opened`),
// abweichend (`current` ≠ Formular).
interface Compared {
  readonly touched: boolean;
  readonly elsewhere: boolean;
  readonly differs: boolean;
}

const compare = (
  formIsOpened: boolean,
  currentIsOpened: boolean,
  formIsCurrent: boolean,
): Compared => ({
  touched: !formIsOpened,
  elsewhere: !currentIsOpened,
  differs: !formIsCurrent,
});

interface FieldResult {
  readonly form: OfferForm;
  readonly conflicts: FieldConflicts;
  readonly changed: readonly string[];
}

function priceTouched(form: OfferForm, opened: OwnerOffer): boolean {
  const cents = priceOf(form);
  return cents === null
    ? form.price.trim() !== euroInputText(opened.price_cents)
    : cents !== opened.price_cents;
}

function mergeFields(
  form: OfferForm,
  opened: OwnerOffer,
  current: OwnerOffer,
  previous: FieldConflicts,
): FieldResult {
  const name = cleanName(form.name);
  const price = priceOf(form);
  const parts: readonly (readonly [ConflictField, string, Compared, Partial<OfferForm>, string])[] =
    [
      [
        'name',
        'Name',
        compare(name === opened.name, current.name === opened.name, name === current.name),
        { name: current.name },
        `„${current.name}“`,
      ],
      [
        'price',
        'Preis',
        {
          touched: priceTouched(form, opened),
          elsewhere: current.price_cents !== opened.price_cents,
          differs: price !== current.price_cents,
        },
        { price: euroInputText(current.price_cents) },
        formatCents(current.price_cents),
      ],
      [
        'days',
        'Tage',
        compare(sameDays(form, opened), sameDays(current, opened), sameDays(form, current)),
        { weekdays: [...current.weekdays], holidays: current.holidays },
        daysText(current.weekdays, current.holidays),
      ],
      [
        'types',
        'Bestellarten',
        compare(
          sameSet(form.orderTypes, opened.order_types),
          sameSet(current.order_types, opened.order_types),
          sameSet(form.orderTypes, current.order_types),
        ),
        { orderTypes: [...current.order_types] },
        typesText(current.order_types),
      ],
    ];
  let next = form;
  const conflicts: Partial<Record<ConflictField, string>> = {};
  const changed: string[] = [];
  for (const [key, label, part, adopted, saved] of parts) {
    if (!part.touched) next = { ...next, ...adopted };
    if (part.elsewhere && part.differs) changed.push(label);
    const stillConflicting = part.elsewhere || previous[key] !== undefined;
    if (part.touched && part.differs && stillConflicting) conflicts[key] = savedNote(saved);
  }
  return { form: next, conflicts, changed };
}

type Sizes = ChosenItem['sizes'] | undefined;

const sameChoice = (a: Sizes, b: Sizes) =>
  a === undefined || b === undefined ? a === b : sameSizes(a, b);

interface ListResult {
  readonly form: OfferForm;
  readonly changed: readonly string[];
  readonly items: Readonly<Record<string, string>>;
  readonly removedConflicts: number;
}

// Der gespeicherte Stand eines Gerichts für den Hinweis an seiner Zeile.
function savedItemNote(sizes: Sizes, current: OwnerOffer): string {
  if (sizes === undefined) {
    return 'Inzwischen aus dem Angebot genommen. Beim Speichern gilt deine Eingabe.';
  }
  if (sizes === null) return savedNote('jede Größe');
  const names = sizes.map(
    (id) => current.entries.find((entry) => entry.size?.id === id)?.size?.name ?? 'Größe',
  );
  return savedNote(names.length === 1 ? `nur ${names.join('')}` : names.join(', '));
}

const counted = (n: number, one: string, many: string) => (n === 1 ? one : many);

function itemsChanged(added: number, removed: number, resized: number): string[] {
  return [
    ...(added === 0 ? [] : [`${added} ${counted(added, 'Gericht', 'Gerichte')} hinzugefügt`]),
    ...(removed === 0 ? [] : [`${removed} ${counted(removed, 'Gericht', 'Gerichte')} entfernt`]),
    ...(resized === 0 ? [] : [`Größen bei ${resized} ${counted(resized, 'Gericht', 'Gerichten')}`]),
  ];
}

function mergeItems(
  form: OfferForm,
  opened: OwnerOffer,
  current: OwnerOffer,
  previous: Conflicts['items'],
): ListResult {
  const before = new Map(chosenOf(opened).map((item) => [item.itemId, item.sizes]));
  const now = new Map(chosenOf(current).map((item) => [item.itemId, item.sizes]));
  const wanted = new Map(form.items.map((item) => [item.itemId, item.sizes]));
  const ids = new Set([...before.keys(), ...now.keys(), ...wanted.keys()]);
  const result = new Map<string, Sizes>();
  let added = 0;
  let removed = 0;
  let resized = 0;
  let removedConflicts = 0;
  const notes: Record<string, string> = {};
  for (const id of ids) {
    const [o, c, f] = [before.get(id), now.get(id), wanted.get(id)];
    const touched = !sameChoice(f, o);
    result.set(id, touched ? f : c);
    const conflicting = touched && !sameChoice(c, f);
    if (conflicting && f !== undefined && (!sameChoice(c, o) || previous[id] !== undefined)) {
      notes[id] = savedItemNote(c, current);
    }
    if (sameChoice(c, o) || sameChoice(c, f)) continue;
    if (conflicting && f === undefined) removedConflicts += 1;
    if (o === undefined) added += 1;
    else if (c === undefined) removed += 1;
    else resized += 1;
  }
  const keep = (itemId: string): ChosenItem[] => {
    const sizes = result.get(itemId);
    return sizes === undefined ? [] : [{ itemId, sizes }];
  };
  const items = [
    ...form.items.flatMap((item) => keep(item.itemId)),
    ...chosenOf(current)
      .filter((item) => !wanted.has(item.itemId))
      .flatMap((item) => keep(item.itemId)),
  ];
  return {
    form: { ...form, items },
    changed: itemsChanged(added, removed, resized),
    items: notes,
    removedConflicts,
  };
}

const excludedOf = (offer: OwnerOffer) =>
  offer.entries.filter((entry) => entry.role === 'exclude').map((entry) => entry.item.id);

// Eine Ausnahme ist da oder nicht: Haben beide Seiten sie geändert, wollen sie dasselbe. Einen Konflikt gibt es hier nicht.
function mergeExclusions(form: OfferForm, opened: OwnerOffer, current: OwnerOffer): ListResult {
  const { categoryId } = form;
  if (categoryId === null) return { form, changed: [], items: {}, removedConflicts: 0 };
  const choice = form.byCategory[categoryId] ?? { sizeId: null, excluded: [] };
  const [before, now] = [excludedOf(opened), excludedOf(current)];
  const wanted = choice.excluded;
  const keep = (id: string) =>
    wanted.includes(id) !== before.includes(id) ? wanted.includes(id) : now.includes(id);
  const excluded = [
    ...wanted.filter(keep),
    ...now.filter((id) => !wanted.includes(id) && keep(id)),
  ];
  const added = now.filter((id) => !before.includes(id) && !wanted.includes(id)).length;
  const removed = before.filter((id) => !now.includes(id) && wanted.includes(id)).length;
  return {
    form: { ...form, byCategory: { ...form.byCategory, [categoryId]: { ...choice, excluded } } },
    changed: [
      ...(added === 0 ? [] : [`${added} ${counted(added, 'Ausnahme', 'Ausnahmen')} hinzugefügt`]),
      ...(removed === 0
        ? []
        : [`${removed} ${counted(removed, 'Ausnahme', 'Ausnahmen')} entfernt`]),
    ],
    items: {},
    removedConflicts: 0,
  };
}

export function mergeWith(
  form: OfferForm,
  opened: OwnerOffer,
  current: OwnerOffer,
  previous: Conflicts = NO_CONFLICTS,
): Merged {
  const fields = mergeFields(form, opened, current, previous.fields);
  const list =
    opened.selection.mode === 'items'
      ? mergeItems(fields.form, opened, current, previous.items)
      : mergeExclusions(fields.form, opened, current);
  return {
    form: list.form,
    conflicts: { fields: fields.conflicts, items: list.items },
    changed: [...fields.changed, ...list.changed],
    removedConflicts: list.removedConflicts,
  };
}

// Nur die Hinweise, die noch stimmen: Entspricht die Eingabe wieder dem gespeicherten Stand (`base`), fällt der Hinweis
// dort weg.
export function liveConflicts(conflicts: Conflicts, form: OfferForm, base: OwnerOffer): Conflicts {
  const differs: Readonly<Record<ConflictField, boolean>> = {
    name: cleanName(form.name) !== base.name,
    price: priceOf(form) !== base.price_cents,
    days: !sameDays(form, base),
    types: !sameSet(form.orderTypes, base.order_types),
  };
  const stored = new Map(chosenOf(base).map((item) => [item.itemId, item.sizes]));
  const wanted = new Map(form.items.map((item) => [item.itemId, item.sizes]));
  const fields: Partial<Record<ConflictField, string>> = {};
  for (const key of CONFLICT_FIELDS) {
    const note = conflicts.fields[key];
    if (note !== undefined && differs[key]) fields[key] = note;
  }
  const items = Object.fromEntries(
    Object.entries(conflicts.items).filter(
      ([id]) => wanted.has(id) && !sameChoice(wanted.get(id), stored.get(id)),
    ),
  );
  return { fields, items };
}

const entryKeys = (offer: OwnerOffer) =>
  offer.entries.map((entry) => `${entry.role}|${entry.item.id}|${entry.size?.id ?? ''}`);

// Gleich in allem, was das Blatt ändern kann.
export function sameStored(a: OwnerOffer, b: OwnerOffer): boolean {
  return (
    a.name === b.name &&
    a.price_cents === b.price_cents &&
    sameDays(a, b) &&
    sameSet(a.order_types, b.order_types) &&
    sameSet(entryKeys(a), entryKeys(b))
  );
}
