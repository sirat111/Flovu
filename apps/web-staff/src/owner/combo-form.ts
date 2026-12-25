import {
  MAX_COMBO_PIECES,
  MAX_INCLUDED_TOPPINGS,
  type CreateComboOfferBody,
  type OwnerCombo,
  type UpdateComboOfferBody,
} from '@fluvo/schemas';
import { euroInputText } from '../new-order/money-input';
import {
  chosenOf,
  cleanName,
  emptyForm,
  isStarted,
  NO_ERRORS,
  priceOf,
  sameSet,
  selectionOf,
  withoutFormError,
  type OfferForm,
} from './offer-form';

// Was im Blatt „Kombi“ steht, als reiner Zustand (ADR 0065, Nachtrag 2026-11-19). Die Grundfelder (Name, Kombipreis,
// Tage, Bestellarten, an/aus) und die Auswahl je Bestandteil haben die Form des Tagespreis-Blatts, damit dessen Teile
// sie bearbeiten. Je Bestandteil kommen Anzahl, inklusive Beläge je Stück und die Belag-Namen (in der Form, in der der
// Server vergleicht) dazu. Speichern ersetzt alle Bestandteile als Ganzes; die App wandelt nur (Euro → Cent), sie
// rechnet keinen Preis.

export interface ComboPart {
  // Bleibt beim Entfernen anderer Bestandteile gleich: React hält damit Eingaben und Fokus an der richtigen Zeile.
  readonly key: number;
  readonly quantity: number;
  readonly included: number;
  // Schlüssel der Beläge, wie der Server sie nennt (`available_toppings[].key`).
  readonly toppings: readonly string[];
  // Nur Art und Auswahl; Fehler der Auswahl in `pick.errors`, ein Fehler des ganzen Bestandteils in `pick.errors.form`.
  readonly pick: OfferForm;
  readonly toppingsError: string | null;
}

export interface ComboForm {
  // `null`: neue Kombi.
  readonly offerId: string | null;
  // Name, Kombipreis, Tage, Bestellarten und an/aus mit ihren Fehlern.
  readonly head: OfferForm;
  readonly parts: readonly ComboPart[];
  // Höchstens ein Bestandteil ist aufgeklappt.
  readonly open: number | null;
  readonly partsError: string | null;
  // Was oben im Blatt steht; `null`: nichts.
  readonly top: ComboTop | null;
  // Der zuletzt entfernte Bestandteil, bis zur nächsten Handlung zurückholbar, mit dem Hinweis oben von vorher.
  readonly undo: {
    readonly index: number;
    readonly part: ComboPart;
    readonly top: ComboTop | null;
  } | null;
  readonly nextKey: number;
}

// Der Hinweis oben: ein Text, der keinem Feld gehört, oder der Verweis auf den ersten Bestandteil mit Fehler. Dessen
// Nummer bildet die Ansicht beim Zeichnen; sie stimmt so auch nach Entfernen und Zurückholen. `menu`: Die Karte hat
// sich inzwischen geändert.
export type ComboTop =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'part'; readonly menu: boolean };

export const MAX_PIECES = MAX_COMBO_PIECES;
export const MAX_INCLUDED = MAX_INCLUDED_TOPPINGS;

function blankPart(key: number): ComboPart {
  return { key, quantity: 1, included: 0, toppings: [], pick: emptyForm(), toppingsError: null };
}

export function emptyCombo(): ComboForm {
  return {
    offerId: null,
    head: emptyForm(),
    parts: [blankPart(0)],
    open: 0,
    partsError: null,
    top: null,
    undo: null,
    nextKey: 1,
  };
}

type Component = OwnerCombo['components'][number];

function pickOf(component: Component): OfferForm {
  const { selection } = component;
  const base = emptyForm();
  if (selection.mode === 'items') return { ...base, mode: 'items', items: chosenOf(component) };
  const excluded = component.entries.filter((e) => e.role === 'exclude').map((e) => e.item.id);
  return {
    ...base,
    mode: 'category',
    categoryId: selection.category.id,
    byCategory: { [selection.category.id]: { sizeId: selection.size?.id ?? null, excluded } },
  };
}

export function comboFormOf(combo: OwnerCombo): ComboForm {
  return {
    offerId: combo.id,
    head: {
      ...emptyForm(),
      offerId: combo.id,
      name: combo.name,
      price: euroInputText(combo.price_cents),
      weekdays: [...combo.weekdays],
      holidays: combo.holidays,
      orderTypes: [...combo.order_types],
      active: combo.active,
    },
    parts: combo.components.map((component, index) => ({
      key: index,
      quantity: component.quantity,
      included: component.included_topping_count,
      toppings: component.included_toppings.map((topping) => topping.name),
      pick: pickOf(component),
      toppingsError: null,
    })),
    open: null,
    partsError: null,
    top: null,
    undo: null,
    nextKey: combo.components.length,
  };
}

export function piecesOf(parts: readonly { readonly quantity: number }[]): number {
  return parts.reduce((sum, part) => sum + part.quantity, 0);
}

export function partHasErrors(part: ComboPart): boolean {
  const { errors } = part.pick;
  return (
    Object.keys(errors.fields).length > 0 ||
    Object.keys(errors.items).length > 0 ||
    errors.form !== null ||
    part.toppingsError !== null
  );
}

// Der Hinweis oben nach einer Änderung: Ein Text verschwindet, der Verweis auf einen Bestandteil erst, wenn kein
// Bestandteil mehr einen Fehler trägt.
function topAfter(top: ComboTop | null, parts: readonly ComboPart[]): ComboTop | null {
  return top?.kind === 'part' && parts.some(partHasErrors) ? top : null;
}

// Nach jeder Änderung; „Rückgängig“ endet mit jeder Handlung außer Entfernen und Zurückholen.
function settled(form: ComboForm): ComboForm {
  return { ...form, undo: null, top: topAfter(form.top, form.parts) };
}

export function editHead(form: ComboForm, change: (head: OfferForm) => OfferForm): ComboForm {
  return settled({ ...form, head: withoutFormError(change(form.head)) });
}

export function editPart(
  form: ComboForm,
  index: number,
  change: (part: ComboPart) => ComboPart,
): ComboForm {
  return settled({
    ...form,
    parts: form.parts.map((part, at) => (at === index ? change(part) : part)),
  });
}

export function editPick(
  form: ComboForm,
  index: number,
  change: (pick: OfferForm) => OfferForm,
): ComboForm {
  return editPart(form, index, (part) => ({ ...part, pick: withoutFormError(change(part.pick)) }));
}

export function toggleOpen(form: ComboForm, index: number): ComboForm {
  return { ...form, undo: null, open: form.open === index ? null : index };
}

export function openPart(form: ComboForm, index: number): ComboForm {
  return { ...form, undo: null, open: index };
}

export function addPart(form: ComboForm): ComboForm {
  return settled({
    ...form,
    parts: [...form.parts, blankPart(form.nextKey)],
    open: form.parts.length,
    partsError: null,
    nextKey: form.nextKey + 1,
  });
}

// Ohne Rückfrage: Die Fehler des Bestandteils gehen mit ihm und kommen mit „Rückgängig“ zurück; die der folgenden
// rücken mit ihnen eine Stelle vor.
export function removePart(form: ComboForm, index: number): ComboForm {
  const part = form.parts[index];
  if (part === undefined) return form;
  const parts = form.parts.filter((_part, at) => at !== index);
  return {
    ...form,
    parts,
    open: null,
    undo: { index, part, top: form.top },
    top: topAfter(form.top, parts),
  };
}

// Holt mit dem Bestandteil auch den Verweis oben zurück, wenn er mit ihm gegangen war.
export function undoRemove(form: ComboForm): ComboForm {
  if (form.undo === null) return form;
  const { index, part, top } = form.undo;
  const parts = [...form.parts.slice(0, index), part, ...form.parts.slice(index)];
  return { ...form, parts, open: index, undo: null, top: form.top ?? topAfter(top, parts) };
}

export function stepQuantity(form: ComboForm, index: number, step: number): ComboForm {
  const room = MAX_PIECES - piecesOf(form.parts);
  return editPart(form, index, (part) => ({
    ...part,
    quantity: Math.max(1, Math.min(part.quantity + step, part.quantity + room)),
  }));
}

export function stepIncluded(form: ComboForm, index: number, step: number): ComboForm {
  return editPart(form, index, (part) => {
    const included = Math.max(0, Math.min(part.included + step, MAX_INCLUDED));
    return {
      ...part,
      included,
      toppingsError: included === 0 || part.toppings.length > 0 ? null : part.toppingsError,
    };
  });
}

export function toggleTopping(form: ComboForm, index: number, key: string): ComboForm {
  return editPart(form, index, (part) => ({
    ...part,
    toppings: part.toppings.includes(key)
      ? part.toppings.filter((t) => t !== key)
      : [...part.toppings, key],
    toppingsError: null,
  }));
}

// --- Senden -----------------------------------------------------------------------------------------------------

type ComponentBody = CreateComboOfferBody['components'][number];

// `bare(i)`: Die Gerichte von Bestandteil i haben keine Extras und es ist kein Belag gewählt; dann ist nichts inklusive
// und es wird 0 geschickt (der Server lehnte sonst ab, weil ein Belag-Name fehlt).
export function componentsOf(
  parts: readonly ComboPart[],
  bare: (index: number) => boolean,
): ComponentBody[] | null {
  const out: ComponentBody[] = [];
  for (const [index, part] of parts.entries()) {
    const selection = selectionOf(part.pick);
    if (selection === null) return null;
    out.push({
      quantity: part.quantity,
      included_topping_count: bare(index) ? 0 : part.included,
      included_toppings: [...part.toppings],
      selection,
    });
  }
  return out;
}

export function createComboBodyOf(
  form: ComboForm,
  bare: (index: number) => boolean,
): Omit<CreateComboOfferBody, 'idempotency_key'> | null {
  const price = priceOf(form.head);
  const components = componentsOf(form.parts, bare);
  if (price === null || components === null) return null;
  const { head } = form;
  return {
    name: cleanName(head.name),
    price_cents: price,
    weekdays: [...head.weekdays],
    // Ohne Angabe gilt sie nicht an Feiertagen; genannt wird es nur, wenn sie gilt.
    ...(head.holidays ? { holidays: true } : {}),
    order_types: [...head.orderTypes],
    active: head.active,
    components,
  };
}

export type ComboPatch = Omit<UpdateComboOfferBody, 'idempotency_key'>;

// Nur, was sich gegenüber dem gespeicherten Stand geändert hat; die Bestandteile als Ganzes oder gar nicht.
export function comboPatchOf(
  form: ComboForm,
  base: OwnerCombo,
  bare: (index: number) => boolean,
): ComboPatch {
  const { head } = form;
  const name = cleanName(head.name);
  const price = priceOf(head);
  const components = componentsOf(form.parts, bare);
  const saved = componentsOf(comboFormOf(base).parts, () => false);
  const same = JSON.stringify(components) === JSON.stringify(saved);
  return {
    ...(name === base.name ? {} : { name }),
    ...(price === null || price === base.price_cents ? {} : { price_cents: price }),
    ...(sameSet(head.weekdays, base.weekdays) ? {} : { weekdays: [...head.weekdays] }),
    ...(head.holidays === base.holidays ? {} : { holidays: head.holidays }),
    ...(sameSet(head.orderTypes, base.order_types) ? {} : { order_types: [...head.orderTypes] }),
    ...(components === null || same ? {} : { components }),
  };
}

// Neue Kombi: Ist schon etwas eingetragen oder anders gewählt als im leeren Blatt?
export function isComboStarted(form: ComboForm): boolean {
  return (
    isStarted(form.head) ||
    form.parts.length !== 1 ||
    form.parts.some(
      (part) =>
        part.quantity !== 1 ||
        part.included !== 0 ||
        part.toppings.length > 0 ||
        isStarted(part.pick),
    )
  );
}

export function isComboDirty(
  form: ComboForm,
  base: OwnerCombo,
  bare: (index: number) => boolean,
): boolean {
  if (Object.keys(comboPatchOf(form, base, bare)).length > 0) return true;
  if (componentsOf(form.parts, bare) === null) return true;
  return priceOf(form.head) === null && form.head.price.trim() !== euroInputText(base.price_cents);
}

// Nach einem unklaren Ändern: der neu geladene Stand, und darauf, was der Inhaber gegenüber dem alten geändert hat.
export function realignCombo(form: ComboForm, before: OwnerCombo, after: OwnerCombo): ComboForm {
  const fresh = comboFormOf(after);
  const old = comboFormOf(before);
  const { head } = form;
  const kept = <K extends keyof OfferForm>(key: K): OfferForm[K] =>
    JSON.stringify(head[key]) === JSON.stringify(old.head[key]) ? fresh.head[key] : head[key];
  const partsChanged =
    JSON.stringify(componentsOf(form.parts, () => false)) !==
    JSON.stringify(componentsOf(old.parts, () => false));
  return {
    ...form,
    head: {
      ...head,
      name: kept('name'),
      price: kept('price'),
      weekdays: kept('weekdays'),
      holidays: kept('holidays'),
      orderTypes: kept('orderTypes'),
      active: after.active,
      errors: NO_ERRORS,
    },
    parts: partsChanged ? form.parts : fresh.parts,
    open: partsChanged ? form.open : null,
    nextKey: Math.max(form.nextKey, fresh.nextKey),
    top: null,
    undo: null,
  };
}
