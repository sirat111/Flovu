import { createHash } from 'node:crypto';
import {
  hasSomeDay,
  MAX_COMBO_PIECES,
  type ComboComponentInput,
  type ComboComponentPayload,
  type CreateComboOfferInput,
  type OfferComboComponent,
} from '@fluvo/schemas';
import type { CreateOfferResult } from './offer-commands.js';
import { compareText } from './compare-text.js';
import {
  selectionDraftOf,
  sortedOrderTypes,
  sortedWeekdays,
  type OfferDraft,
  type SelectionDraft,
  type SelectionDraftResult,
} from './offer-maintenance-rule.js';
import type { SelectionRejection } from './offer-selection.js';

// Reine Pflegeregel der Kombi-Angebote (ADR 0065, Nachtrag 2026-11-19), ohne DB und ohne Uhr: aus einer schon
// geprueften Eingabe das, was gespeichert wird. Name und Belag-Namen hat das Schema schon zugeschnitten bzw.
// normalisiert (`normalizeToppingName`).
//  - Geltung wie beim Tagespreis: Wochentage aufsteigend, Bestellarten in der Reihenfolge des Schemas.
//  - Die Bestandteile behalten die Reihenfolge der Eingabe; sie ist ihre Reihenfolge in der Kombi.
//  - Je Bestandteil gilt die Auswahl-Regel des Tagespreises (`selectionDraftOf`); jeder Belag-Name steht einmal, und
//    inklusive Belaege brauchen mindestens einen Namen (mehr Namen als die Zahl sind erlaubt).
//  - Hoechstens `MAX_COMBO_PIECES` Stueck, mindestens ein Bestandteil.

// Ein Bestandteil, wie er gespeichert wird: Stueckzahl und inklusive Belaege wie in der Tabelle, Auswahl wie beim
// Tagespreis, die Belag-Namen sortiert.
export type ComboComponentDraft = Pick<OfferComboComponent, 'quantity' | 'included_topping_count'> &
  SelectionDraft & { readonly toppings: readonly string[] };

// Die Codes kommen aus den Regeln, die auch der Tagespreis nutzt; die Kombi fuegt nur ihre eigenen hinzu.
type SelectionRuleRejection = Exclude<SelectionDraftResult, { readonly ok: true }>;
type WithItems = { readonly item_ids: readonly string[] };
type ComponentItemsError =
  | Extract<SelectionRuleRejection, WithItems>['error']
  | Extract<SelectionRejection, WithItems>['error'];
type NoItemsError = Exclude<SelectionRuleRejection, WithItems>['error'];
// Wie beim Tagespreis, ausser `no_items`: Das betrifft bei der Kombi einen Bestandteil und nennt ihn.
type OfferError = Exclude<
  Exclude<Extract<CreateOfferResult, { readonly ok: false }>, WithItems>['error'],
  NoItemsError
>;
// Kein Bestandteil; mehr Stuecke als `MAX_COMBO_PIECES`.
type ComboShapeError = 'no_components' | 'too_many_pieces';

// Eine Ablehnung, die einen Bestandteil betrifft, nennt seine Stelle in der Eingabe (ab 0). `toppings_missing`:
// inklusive Belaege ohne einen einzigen Belag-Namen, es waere nie ein Belag gratis.
export type ComboComponentRejection =
  | {
      readonly ok: false;
      readonly error: NoItemsError | 'topping_duplicate' | 'toppings_missing';
      readonly component_index: number;
    }
  | {
      readonly ok: false;
      readonly error: ComponentItemsError;
      readonly component_index: number;
      readonly item_ids: readonly string[];
    };

// Alle Ablehnungen beim Anlegen und Aendern einer Kombi.
export type ComboOfferRejection =
  { readonly ok: false; readonly error: OfferError | ComboShapeError } | ComboComponentRejection;

export type ComboComponentsDraftResult =
  | { readonly ok: true; readonly components: readonly ComboComponentDraft[] }
  | { readonly ok: false; readonly error: ComboShapeError }
  | ComboComponentRejection;

function componentDraftOf(
  component: ComboComponentInput,
  index: number,
): { readonly ok: true; readonly component: ComboComponentDraft } | ComboComponentRejection {
  const drafted = selectionDraftOf(component.selection);
  if (!drafted.ok) {
    return drafted.error === 'no_items'
      ? { ok: false, error: 'no_items', component_index: index }
      : { ok: false, error: drafted.error, component_index: index, item_ids: drafted.item_ids };
  }
  if (component.included_topping_count > 0 && component.included_toppings.length === 0) {
    return { ok: false, error: 'toppings_missing', component_index: index };
  }
  const toppings = [...component.included_toppings].sort(compareText);
  if (toppings.some((name, i) => i > 0 && toppings[i - 1] === name)) {
    return { ok: false, error: 'topping_duplicate', component_index: index };
  }
  return {
    ok: true,
    component: {
      ...drafted.selection,
      quantity: component.quantity,
      included_topping_count: component.included_topping_count,
      toppings,
    },
  };
}

export function comboComponentsDraftOf(
  components: readonly ComboComponentInput[],
): ComboComponentsDraftResult {
  if (components.length === 0) return { ok: false, error: 'no_components' };
  const pieces = components.reduce((sum, component) => sum + component.quantity, 0);
  if (pieces > MAX_COMBO_PIECES) return { ok: false, error: 'too_many_pieces' };
  const drafts: ComboComponentDraft[] = [];
  for (const [index, component] of components.entries()) {
    const drafted = componentDraftOf(component, index);
    if (!drafted.ok) return drafted;
    drafts.push(drafted.component);
  }
  return { ok: true, components: drafts };
}

export type ComboDraftInput = Pick<
  CreateComboOfferInput,
  'name' | 'price_cents' | 'weekdays' | 'holidays' | 'order_types' | 'active' | 'components'
>;

export type ComboDraft = Pick<
  OfferDraft,
  'name' | 'price_cents' | 'weekdays' | 'holidays' | 'order_types' | 'active'
> & { readonly components: readonly ComboComponentDraft[] };

export type ComboDraftResult =
  | { readonly ok: true; readonly draft: ComboDraft }
  | { readonly ok: false; readonly error: 'no_days' }
  | Exclude<ComboComponentsDraftResult, { readonly ok: true }>;

// Erst die Geltung, dann die Bestandteile — wie beim Tagespreis erst die Tage, dann die Auswahl.
export function comboDraftOf(input: ComboDraftInput): ComboDraftResult {
  // Ohne Angabe gilt eine Kombi nicht an Feiertagen.
  const holidays = input.holidays ?? false;
  if (!hasSomeDay({ weekdays: input.weekdays, holidays })) return { ok: false, error: 'no_days' };
  const components = comboComponentsDraftOf(input.components);
  if (!components.ok) return components;
  return {
    ok: true,
    draft: {
      name: input.name,
      price_cents: input.price_cents,
      weekdays: sortedWeekdays(input.weekdays),
      holidays,
      order_types: sortedOrderTypes(input.order_types),
      active: input.active,
      components: components.components,
    },
  };
}

// Die Pruefsumme der Belag-Namen fuer das Ereignis: SHA-256 der sortierten, normalisierten Namen als JSON-Liste. So
// erkennt eine Wiederholung andere Namen, ohne dass ein Name im Ereignis steht.
export function toppingsSha256(toppings: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(toppings)).digest('hex');
}

// Ein Bestandteil im Ereignis: nur IDs und Zahlen, von den Belaegen Anzahl und Pruefsumme der Namen (ADR 0052). Feld
// fuer Feld in der Reihenfolge des Schemas, damit eine Wiederholung als Text verglichen werden kann.
export function componentPayloadOf(component: ComboComponentDraft): ComboComponentPayload {
  return {
    quantity: component.quantity,
    included_topping_count: component.included_topping_count,
    included_topping_name_count: component.toppings.length,
    included_toppings_sha256: toppingsSha256(component.toppings),
    category_id: component.category_id,
    size_id: component.size_id,
    items: component.entries.map((e) => ({ item_id: e.item_id, size_id: e.size_id, role: e.role })),
  };
}

// Dieselben Bestandteile in derselben Reihenfolge, samt Belag-Namen: dann aendert ein Ersetzen nichts.
export function sameComponents(
  a: readonly ComboComponentDraft[],
  b: readonly ComboComponentDraft[],
): boolean {
  const canonical = (list: readonly ComboComponentDraft[]) =>
    JSON.stringify(list.map((c) => ({ ...componentPayloadOf(c), toppings: c.toppings })));
  return canonical(a) === canonical(b);
}
