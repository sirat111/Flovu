import { MAX_ORDER_TOTAL_CENTS } from '@fluvo/schemas';
import { formatCents } from '../orders/format';
import {
  categoryChoice,
  cleanName,
  NO_ERRORS,
  priceProblem,
  type FieldKey,
  type FormErrors,
  type OfferForm,
} from './offer-form';
import type { ComboForm, ComboPart } from './combo-form';
import type { PickMenu } from './offer-menu';
import { fieldFocus, itemErrorKey, itemSizeKey, itemSizeMissing, KEYS } from './offer-sheet-text';
import type { ToppingsState } from './use-combo-toppings';

// Prüfen vor dem Senden im Blatt „Kombi“: Es sagt nur, was fehlt oder sich nicht lesen lässt; ob die Kombi so gilt,
// entscheidet der Server. Die Fehler stehen am Feld, die eines Bestandteils an ihm; Ansage und Fokus nennen den ersten
// in der Reihenfolge des Blatts.

export const COMBO_KEYS = {
  newCombo: 'new-combo',
  list: 'combos-list',
  addPart: 'combo-add-part',
  undo: 'combo-undo',
  top: 'combo-top',
  removeAsk: 'combo-remove',
  removeYes: 'combo-remove-yes',
  toggle: 'combo-sheet-toggle',
  retry: 'combos-retry',
} as const;

export const comboEditKey = (offerId: string) => `combo-edit-${offerId}`;
export const comboToggleKey = (offerId: string) => `combo-toggle-${offerId}`;
export const partHeadKey = (index: number) => `combo-part-${index}`;
export const qtyKey = (index: number, dir: 'less' | 'more') => `combo-qty-${dir}-${index}`;
export const inclKey = (index: number, dir: 'less' | 'more') => `combo-incl-${dir}-${index}`;
export const toppingKey = (index: number, key: string) => `combo-topping-${index}-${key}`;

const MISSING = {
  name: 'Bitte einen Namen eingeben, zum Beispiel Familienkombi.',
  price: 'Bitte einen Kombipreis eingeben, zum Beispiel 25,90.',
  days: 'Bitte mindestens einen Tag oder „Feiertag“ wählen.',
  types: 'Bitte mindestens eine Bestellart wählen.',
  parts: 'Bitte mindestens einen Bestandteil hinzufügen.',
  mode: 'Bitte wählen: ganze Kategorie oder einzelne Gerichte.',
  category: 'Bitte eine Kategorie wählen.',
  size: 'Bitte eine Größe wählen.',
  items: 'Bitte mindestens ein Gericht wählen.',
} as const;

const PRICE_TEXT = {
  unreadable:
    'Der Kombipreis lässt sich nicht lesen. Bitte nur Ziffern und ein Komma eingeben, zum Beispiel 25,90.',
  zero: 'Der Kombipreis muss über 0 € liegen.',
  too_high: `Der Kombipreis ist zu hoch: höchstens ${formatCents(MAX_ORDER_TOTAL_CENTS)}.`,
} as const;

const MODE_WITHOUT_MENU = 'Die Karte ist noch nicht da. Bitte „Karte erneut laden“.';
export const TOPPINGS_MISSING =
  'Bitte die Beläge wählen, die inklusive sind, oder 0 inklusive einstellen.';
const TOPPINGS_FIRST_DISHES =
  'Erst die Gerichte wählen, dann die Beläge, oder 0 inklusive einstellen.';

interface Problem {
  readonly text: string;
  readonly missing: boolean;
  // Stelle des Bestandteils; `null`: ein Feld der ganzen Kombi.
  readonly part: number | null;
  // Fokusziele der Reihe nach; das erste, das dasteht, bekommt den Fokus.
  readonly focus: readonly string[];
}

export interface ComboChecked {
  readonly form: ComboForm;
  readonly first: Problem | null;
  readonly say: string | null;
}

// Die Gerichte haben keine Extras und es ist kein Belag gewählt: Es gibt nichts inklusive, gespeichert wird 0.
export function isBare(part: ComboPart, toppings: ToppingsState): boolean {
  return toppings.kind === 'ready' && toppings.toppings.length === 0 && part.toppings.length === 0;
}

function pickProblems(
  part: ComboPart,
  index: number,
  menu: PickMenu | null,
  labelOf: (itemId: string) => string,
): { readonly errors: FormErrors; readonly problems: Problem[] } {
  const { pick } = part;
  const fields: Partial<Record<FieldKey, string>> = {};
  const items: Record<string, string> = {};
  const problems: Problem[] = [];
  const field = (key: FieldKey, text: string, missing = true) => {
    fields[key] = text;
    problems.push({ text, missing, part: index, focus: [fieldFocus(key, pick, menu)] });
  };
  if (pick.mode === null) {
    field('mode', menu === null ? MODE_WITHOUT_MENU : MISSING.mode, menu !== null);
  } else if (pick.mode === 'category') {
    if (pick.categoryId === null) field('category', MISSING.category);
    else {
      const sizes = menu?.categories.find((c) => c.id === pick.categoryId)?.sizes ?? [];
      if (sizes.length > 0 && categoryChoice(pick).sizeId === null) field('size', MISSING.size);
    }
  } else if (pick.items.length === 0) {
    field('items', MISSING.items);
  } else {
    for (const item of pick.items) {
      if (item.sizes?.length !== 0) continue;
      const text = itemSizeMissing(labelOf(item.itemId));
      items[item.itemId] = text;
      problems.push({
        text,
        missing: true,
        part: index,
        focus: [itemSizeKey(item.itemId), itemErrorKey(item.itemId)],
      });
    }
  }
  return { errors: { fields, items, form: null }, problems };
}

function toppingsProblem(part: ComboPart, index: number, toppings: ToppingsState): Problem | null {
  if (part.included === 0 || part.toppings.length > 0 || isBare(part, toppings)) return null;
  const first = toppings.kind === 'ready' ? toppings.toppings[0] : undefined;
  return {
    text: toppings.kind === 'none' ? TOPPINGS_FIRST_DISHES : TOPPINGS_MISSING,
    missing: true,
    part: index,
    focus: [...(first === undefined ? [] : [toppingKey(index, first.key)]), inclKey(index, 'less')],
  };
}

function headProblems(head: OfferForm): Problem[] {
  const out: Problem[] = [];
  const add = (text: string, focus: string, missing = true) =>
    out.push({ text, missing, part: null, focus: [focus] });
  if (cleanName(head.name) === '') add(MISSING.name, KEYS.name);
  const price = priceProblem(head.price);
  if (price !== null) {
    add(price === 'missing' ? MISSING.price : PRICE_TEXT[price], KEYS.price, price === 'missing');
  }
  if (head.weekdays.length === 0 && !head.holidays) add(MISSING.days, KEYS.allDays);
  if (head.orderTypes.length === 0) add(MISSING.types, 'type-delivery');
  return out;
}

function headErrors(head: OfferForm): FormErrors {
  const fields: Partial<Record<FieldKey, string>> = {};
  if (cleanName(head.name) === '') fields.name = MISSING.name;
  const price = priceProblem(head.price);
  if (price !== null) fields.price = price === 'missing' ? MISSING.price : PRICE_TEXT[price];
  if (head.weekdays.length === 0 && !head.holidays) fields.days = MISSING.days;
  if (head.orderTypes.length === 0) fields.types = MISSING.types;
  return { ...NO_ERRORS, fields };
}

export function spokenProblem(problem: Problem): string {
  return problem.part === null ? problem.text : `Bestandteil ${problem.part + 1}: ${problem.text}`;
}

function summaryText(problems: readonly Problem[]): string | null {
  const [first] = problems;
  if (first === undefined) return null;
  const allMissing = problems.every((p) => p.missing);
  const count = problems.length;
  const head =
    count === 1
      ? allMissing
        ? 'Eine Angabe fehlt'
        : 'Eine Angabe passt nicht'
      : allMissing
        ? `${count} Angaben fehlen`
        : `${count} Angaben fehlen oder passen nicht`;
  return `${head}. ${spokenProblem(first)}`;
}

export function checkCombo(
  form: ComboForm,
  menu: PickMenu | null,
  toppingsOf: (part: ComboPart) => ToppingsState,
  labelOf: (itemId: string) => string,
): ComboChecked {
  const problems = headProblems(form.head);
  if (form.parts.length === 0) {
    problems.push({ text: MISSING.parts, missing: true, part: null, focus: [COMBO_KEYS.addPart] });
  }
  const parts = form.parts.map((part, index) => {
    const pick = pickProblems(part, index, menu, labelOf);
    const toppings = toppingsProblem(part, index, toppingsOf(part));
    problems.push(...pick.problems, ...(toppings === null ? [] : [toppings]));
    return {
      ...part,
      pick: { ...part.pick, errors: pick.errors },
      toppingsError: toppings?.text ?? null,
    };
  });
  const [first] = problems;
  return {
    form: {
      ...form,
      head: { ...form.head, errors: headErrors(form.head) },
      parts,
      partsError: form.parts.length === 0 ? MISSING.parts : null,
      top: null,
      undo: null,
      open: first?.part ?? form.open,
    },
    first: first ?? null,
    say: summaryText(problems),
  };
}
