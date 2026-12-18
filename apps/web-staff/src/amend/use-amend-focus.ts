import { useEffect, useLayoutEffect, type RefObject } from 'react';
import type { DraftStep } from '../new-order/order-draft';
import { focusInOwnArea, stopKeepingInView } from '../new-order/reveal-line';
import { isCovered } from '../new-order/use-draft-focus';

// Wohin der Fokus nach dem nächsten Zeichnen der Ansicht „Bestellung ändern“ geht.
export type FocusTarget =
  | { readonly line: string }
  | { readonly edit: string }
  | { readonly tab: DraftStep }
  // „Kombi lösen“ einer Kombi oder „Wählen“ eines Vorschlags, wie auf „Neue Bestellung“.
  | { readonly combo: string; readonly button: 'release' | 'pick' }
  | 'ticket'
  | 'address'
  // Der Hauptknopf unten im Zettel: „Änderung speichern“ oder, solange die neue Adresse noch fehlt, „Weiter: Adresse“.
  | 'save'
  | 'retry'
  | 'search';

export interface AmendFocusRefs {
  readonly pendingFocusRef: RefObject<FocusTarget | null>;
  readonly rootRef: RefObject<HTMLDivElement | null>;
  readonly ticketHeadingRef: RefObject<HTMLHeadingElement | null>;
  readonly saveRef: RefObject<HTMLButtonElement | null>;
  readonly retryRef: RefObject<HTMLButtonElement | null>;
  readonly searchRef: RefObject<HTMLInputElement | null>;
  readonly streetRef: RefObject<HTMLInputElement | null>;
  readonly placeRef: RefObject<HTMLSelectElement | null>;
  readonly tabRefs: RefObject<Partial<Record<DraftStep, HTMLButtonElement | null>>>;
}

// Ein Ziel im Zettel: Mengenwahl, „Extras und Notiz“ einer Position oder ein Knopf einer Kombi.
function selectorOf(
  target: Extract<
    FocusTarget,
    { readonly line: string } | { readonly edit: string } | { readonly combo: string }
  >,
): string {
  if ('combo' in target) return `[data-combo-${target.button}="${CSS.escape(target.combo)}"]`;
  return 'line' in target
    ? `[data-line-id="${CSS.escape(target.line)}"]`
    : `[data-edit-line-id="${CSS.escape(target.edit)}"]`;
}

// Ziele im Zettel: Sie sollen im Positionsbereich ganz zu sehen sein und bleiben (`focusInOwnArea`).
type TicketTarget = Parameters<typeof selectorOf>[0];

function inTicket(target: FocusTarget): target is TicketTarget {
  return typeof target !== 'string' && ('combo' in target || 'edit' in target || 'line' in target);
}

// Das Element zu einem Ziel ohne Ersatz; `null`, wenn es nicht (mehr) dasteht.
function exactElementOf(target: FocusTarget, refs: AmendFocusRefs): HTMLElement | null {
  if (target === 'ticket') return refs.ticketHeadingRef.current;
  if (target === 'save') return refs.saveRef.current;
  if (target === 'retry') return refs.retryRef.current;
  if (target === 'search') return refs.searchRef.current;
  if (target === 'address') return refs.streetRef.current ?? refs.placeRef.current;
  if ('tab' in target) return refs.tabRefs.current[target.tab] ?? null;
  return refs.rootRef.current?.querySelector<HTMLElement>(selectorOf(target)) ?? null;
}

// Nach dem Zeichnen: Fokus auf das gemerkte Ziel; eine fehlende Position zählt wie die Überschrift des Zettels. Liegt
// das Ziel noch unter dem offenen Blatt (inert), bleibt es gemerkt, bis das Blatt zu ist — wie auf „Neue Bestellung“
// (`useFocusDispatcher`, auch zum Layout-Effekt). Ein Knopf einer Kombi kommt mit seinem Block ins Bild.
export function useAmendFocus(refs: AmendFocusRefs): void {
  const { pendingFocusRef, rootRef, ticketHeadingRef } = refs;
  useLayoutEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    const exact = exactElementOf(target, refs);
    const element = exact ?? (inTicket(target) ? ticketHeadingRef.current : null);
    if (isCovered(element)) return;
    pendingFocusRef.current = null;
    const root = rootRef.current;
    if (exact !== null && inTicket(target) && root !== null) {
      focusInOwnArea(exact, root, 'combo' in target ? exact.closest('.cart__combo') : null);
      return;
    }
    element?.focus();
  });
  useEffect(() => stopKeepingInView, []);
}
