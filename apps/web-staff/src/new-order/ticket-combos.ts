import {
  ComboChoiceErrorSchema,
  type Cents,
  type PreviewComboGroup,
  type ComboChoiceError,
  type ComboSuggestion,
  type OrderType,
  type QuoteLine,
} from '@fluvo/schemas';
import { ORDER_TYPE_LABEL } from '../orders/format';
import type { ComboDropReason, DraftCombo, OrderDraft } from './order-draft';
import { previewRejectionOf, type OrderPreviewState } from './use-order-preview';

// Kombi auf dem Bestellzettel (ADR 0065 Punkt 6, Nachtrag 2026-11-19; Prototyp annahme-bestellung, Zustände kombi bis
// kombiweg): was die Vorschlagszeile und die Gruppen zeigen, als reine Ableitung aus Entwurf und Antwort des Servers.
// Beträge stehen nur da, wenn die Antwort zum Zettel gehört; hier wird nichts gerechnet (Regel 5). Texte nennen nie
// einen Betrag in einer Ansage.

export function isComboError(code: string): code is ComboChoiceError {
  return ComboChoiceErrorSchema.safeParse(code).success;
}

// --- Vorschläge -----------------------------------------------------------------------------------

export interface SuggestionRow {
  readonly suggestion: ComboSuggestion;
  // Je Angebot und Vorkommen („<offer>“, „<offer>-2“): Nach „Kombi lösen“ landet der Fokus auf dem „Wählen“ derselben
  // Kombi, nicht auf dem, was zufällig oben steht.
  readonly key: string;
  // Dieselbe Kombi steht schon weiter oben: „passt noch einmal“.
  readonly again: boolean;
  // „2 von 4 Margherita“, nur für Positionen, von denen die Kombi nicht alle Stücke nimmt; `null`: nichts aufzuteilen.
  readonly split: string | null;
}

// Der größte Vorschlag oben (Prototyp); bei gleicher Ersparnis bleibt die Reihenfolge des Servers.
export function suggestionRowsOf(
  suggestions: readonly ComboSuggestion[],
  draft: OrderDraft,
  itemNameAt: (index: number) => string,
): readonly SuggestionRow[] {
  const sorted = suggestions
    .map((suggestion, at) => ({ suggestion, at }))
    .sort((a, b) => b.suggestion.saving_cents - a.suggestion.saving_cents || a.at - b.at)
    .map(({ suggestion }) => suggestion);
  const seen = new Map<string, number>();
  return sorted.map((suggestion) => {
    const n = (seen.get(suggestion.offer_id) ?? 0) + 1;
    seen.set(suggestion.offer_id, n);
    return {
      suggestion,
      key: n === 1 ? suggestion.offer_id : `${suggestion.offer_id}-${n}`,
      again: n > 1,
      split: splitTextOf(suggestion, draft, itemNameAt),
    };
  });
}

function splitTextOf(
  suggestion: ComboSuggestion,
  draft: OrderDraft,
  itemNameAt: (index: number) => string,
): string | null {
  if (!suggestion.needs_split) return null;
  const taken = new Map<number, number>();
  for (const index of suggestion.item_indexes) taken.set(index, (taken.get(index) ?? 0) + 1);
  const parts = [...taken].flatMap(([index, count]) => {
    const quantity = draft.lines[index]?.quantity ?? 0;
    return quantity > count ? [`${count} von ${quantity} ${itemNameAt(index)}`] : [];
  });
  return parts.length === 0 ? null : parts.join(', ');
}

// Die Vorschläge der stehenden Antwort; ohne Antwort zum Zettel keine.
export function suggestionsOf(preview: OrderPreviewState): readonly ComboSuggestion[] {
  return preview.kind === 'ready' ? preview.preview.combo_suggestions : [];
}

// --- Gewählte Gruppen -----------------------------------------------------------------------------

// `applied`: Der Server rechnet mit der Gruppe; `rejected`: Er lehnt genau diese Wahl ab; `waiting`: Er lehnt eine
// andere ab und rechnet darum die ganze Bestellung ohne Kombi; `open`: noch keine Antwort zu diesem Stand.
export type ComboGroupState =
  | { readonly kind: 'applied'; readonly group: PreviewComboGroup }
  | {
      readonly kind: 'rejected';
      readonly error: ComboChoiceError;
      readonly itemIndex: number | null;
    }
  | { readonly kind: 'waiting' }
  // Beim Ändern eine übernommene Gruppe, während der Server eine neue Wahl ablehnt: Sie rechnet weiter mit ihren
  // eingefrorenen Anteilen, gilt also, nur nennt die Antwort sie nicht.
  | { readonly kind: 'carried' }
  | { readonly kind: 'open' };

export interface ComboGroupView {
  readonly combo: DraftCombo;
  readonly name: string;
  // Die gebundenen Zeilen in der Reihenfolge des Zettels.
  readonly lineIds: readonly string[];
  readonly state: ComboGroupState;
}

// Die Gruppen in der Reihenfolge der Wahl. Eine Gruppe des Servers gilt nur, wenn ihre Stellen genau die der gebundenen
// Zeilen sind — sonst stünde ein Kombipreis an der falschen Gruppe; gesucht wird sie darum nach den Stellen, nicht nach
// der Nummer. Beim Ändern stehen übernommene Gruppen vorn und zählen nicht als Wahl: Eine Ablehnung nennt die Wahl
// (`combo_index`) nur unter den neu gewählten.
export function comboGroupsOf(
  draft: OrderDraft,
  preview: OrderPreviewState,
  serverLines: readonly QuoteLine[] | null,
): readonly ComboGroupView[] {
  const chosen = preview.kind === 'ready' ? preview.preview.chosen_combos : null;
  let choiceAt = 0;
  return draft.combos.map((combo) => {
    const at = combo.carriedGroupNo === undefined ? choiceAt++ : null;
    const indexes = draft.lines.flatMap((line, index) =>
      combo.lineIds.includes(line.lineId) ? [index] : [],
    );
    const lineIds = indexes.flatMap((index) => {
      const line = draft.lines[index];
      return line === undefined ? [] : [line.lineId];
    });
    const state = stateOf(chosen, at, indexes, serverLines);
    const serverName = state.kind === 'applied' ? state.group.name : undefined;
    return { combo, name: serverName ?? combo.name ?? '', lineIds, state };
  });
}

// `at`: Stelle unter den neu gewählten Kombis; `null` für eine übernommene Gruppe.
function stateOf(
  chosen: Extract<OrderPreviewState, { kind: 'ready' }>['preview']['chosen_combos'] | null,
  at: number | null,
  indexes: readonly number[],
  serverLines: readonly QuoteLine[] | null,
): ComboGroupState {
  if (chosen === null) return { kind: 'open' };
  if (!chosen.ok) {
    if (at === null) return { kind: 'carried' };
    return chosen.combo_index === at
      ? { kind: 'rejected', error: chosen.error, itemIndex: chosen.item_index }
      : { kind: 'waiting' };
  }
  if (serverLines === null) return { kind: 'open' };
  const group = chosen.groups.find((candidate) => {
    const pieces = candidate.pieces.map((piece) => piece.item_index);
    return pieces.length === indexes.length && pieces.every((index, k) => index === indexes[k]);
  });
  return group === undefined ? { kind: 'open' } : { kind: 'applied', group };
}

// Die abgelehnte Wahl laut stehender Antwort; `null`: keine.
export function rejectedComboOf(
  groups: readonly ComboGroupView[],
): (ComboGroupView & { readonly state: { readonly kind: 'rejected' } }) | null {
  for (const view of groups) {
    if (view.state.kind === 'rejected') return { ...view, state: view.state };
  }
  return null;
}

// Der Kombipreis einer angewandten Gruppe; sonst keiner.
export function comboPriceOf(view: ComboGroupView): Cents | null {
  return view.state.kind === 'applied' ? view.state.group.combo_price_cents : null;
}

// --- Texte ----------------------------------------------------------------------------------------

export function comboTitle(name: string): string {
  return name === '' ? 'Kombi' : `Kombi ${name}`;
}

// Was die Ablehnung für Datum und Bestellart nennt.
export interface ComboTextContext {
  // Tag der Bestellung, kurz („Do 22.10.“) für den Text und ausgeschrieben („Donnerstag, 22. Oktober“) für die Ansage.
  readonly day: string;
  readonly dayLong: string;
  readonly orderType: OrderType;
}

// Text je Ablehnung an der Gruppe: was los ist und was zu tun ist. Codes, die diese Oberfläche nicht auslöst
// (combo_not_allowed, combo_position_unknown, combo_position_conflict), bekommen den allgemeinen Text.
export function comboWhyText(error: ComboChoiceError, context: ComboTextContext): string {
  switch (error) {
    case 'combo_not_found':
      return 'Diese Kombi gibt es nicht mehr (ausgeschaltet oder entfernt). Kombi lösen, dann gelten die Kartenpreise.';
    case 'combo_not_valid_today':
      return `${sentence(`Gilt nicht am ${context.day}`)} Anderen Tag wählen oder Kombi lösen.`;
    case 'combo_wrong_order_type':
      return `Gilt nicht für ${ORDER_TYPE_LABEL[context.orderType]}. Bestellart ändern oder Kombi lösen.`;
    case 'combo_mismatch':
      return 'Die Teile passen nicht mehr zur Kombi, etwa nach einer anderen Größe. Zurückändern oder Kombi lösen.';
    case 'combo_not_cheaper':
      return 'Der Kombipreis liegt nicht unter dem Kartenpreis der Teile. Kombi lösen; der Inhaber prüft die Kombi.';
    case 'combo_position_not_single':
      return 'Eine Position hat mehr als ein Stück. Kombi lösen und neu wählen, dann wird aufgeteilt.';
    case 'combo_position_carried':
      return 'Übernommene Positionen gehen nicht in eine neue Kombi. Kombi lösen und neu wählen.';
    case 'combo_over_limit':
      return 'Die Teile sind zusammen zu teuer für eine Bestellung. Kombi lösen.';
    case 'combo_not_allowed':
    case 'combo_position_unknown':
    case 'combo_position_conflict':
      return 'Die Kombi lässt sich so nicht wählen. Kombi lösen und neu wählen.';
    default: {
      const unknown: never = error;
      return unknown;
    }
  }
}

// Ansage bei einer Ablehnung: nur der Kern. Was zu tun ist, steht an der Gruppe und hängt an „Kombi lösen“.
export function comboCoreText(
  name: string,
  error: ComboChoiceError,
  context: ComboTextContext,
): string {
  const core = ((): string => {
    switch (error) {
      case 'combo_not_found':
        return 'gibt es nicht mehr';
      case 'combo_not_valid_today':
        return `gilt nicht am ${context.dayLong}`;
      case 'combo_wrong_order_type':
        return `gilt nicht für ${ORDER_TYPE_LABEL[context.orderType]}`;
      case 'combo_mismatch':
        return 'passt nicht mehr zu den Teilen';
      case 'combo_not_cheaper':
        return 'ist nicht billiger als nach Karte';
      default:
        return 'gilt so nicht';
    }
  })();
  return sentence(`${comboTitle(name)} ${core}`);
}

// Ein Satzende, auch wenn der Text mit einem Datum („22.10.“) schon auf einen Punkt endet.
function sentence(text: string): string {
  return text.endsWith('.') ? text : `${text}.`;
}

// Mit abgelehnter Wahl legt `createOrder` nichts an: der Grund am Knopf.
export function comboBlockText(name: string): string {
  return `${comboTitle(name)} gilt so nicht: anpassen oder „Kombi lösen“.`;
}

// An dem Teil, an dem die Wahl scheitert.
export const COMBO_PART_REJECTED_TEXT = 'passt so nicht in die Kombi';

// Beim Ändern an einer übernommenen Gruppe: Sie geht mit ihren eingefrorenen Preisen mit.
export const COMBO_CARRIED_TEXT = 'Übernommen, Preise wie bestellt';

// Eine andere Gruppe ist abgelehnt; diese rechnet der Server darum gerade nach Karte.
export const COMBO_WAITING_TEXT = 'Gerade nach Karte gerechnet: erst die andere Kombi klären.';

// Beim Lösen tat es die Annahme selbst; der Hinweis nennt dann keinen Grund.
const DROP_REASON_TEXT: Readonly<Record<ComboDropReason, string | null>> = {
  line_removed: 'Eine Position der Kombi wurde entfernt.',
  quantity_changed: 'Die Menge einer Position der Kombi wurde geändert.',
  changed: 'Eine Position der Kombi wurde geändert.',
  released: null,
  gone: 'Eine Position der Kombi steht nicht mehr auf der Karte.',
};

// Hinweis auf eine weggefallene Wahl über den Positionen: sichtbar nur der Titel in einer Zeile, damit er Summe und
// Knöpfe nicht unter den Bildrand drückt; Grund und nächster Schritt (`detail`) nur für Vorleser. `again`: Der Server
// schlägt dieselbe Kombi wieder vor; sichtbar sagt das dann die Vorschlagszeile (`COMBO_AGAIN_TEXT`).
export const COMBO_AGAIN_TEXT = 'Nach dem Auflösen: hier neu wählen.';

export function droppedComboTexts(
  dropped: NonNullable<OrderDraft['droppedCombo']>,
  again: boolean,
): { readonly title: string; readonly detail: string } {
  const reason = DROP_REASON_TEXT[dropped.reason];
  const next = again
    ? 'Sie passt noch: über der Summe neu wählen.'
    : 'Neu wählen geht, sobald die Teile wieder passen.';
  return {
    title: `${comboTitle(dropped.name ?? '')} aufgelöst, Preise nach Karte`,
    detail: reason === null ? next : `${reason} ${next}`,
  };
}
