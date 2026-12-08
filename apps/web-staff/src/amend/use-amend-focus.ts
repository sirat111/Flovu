import { useEffect, type RefObject } from 'react';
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

// Fokus auf ein Ziel im Zettel; `false`, wenn es nicht (mehr) dasteht. Ein Knopf einer Kombi kommt mit seinem Block ins
// Bild.
function focusInTicket(
  root: HTMLDivElement | null,
  target: Parameters<typeof selectorOf>[0],
): boolean {
  const element = root?.querySelector<HTMLElement>(selectorOf(target));
  if (root === null || element === null || element === undefined) return false;
  focusInOwnArea(element, root, 'combo' in target ? element.closest('.cart__combo') : null);
  return true;
}

// Das Element zu einem Ziel; eine fehlende Position zählt wie die Überschrift des Zettels.
function elementOf(target: FocusTarget, refs: AmendFocusRefs): HTMLElement | null | undefined {
  if (target === 'ticket') return refs.ticketHeadingRef.current;
  if (target === 'save') return refs.saveRef.current;
  if (target === 'retry') return refs.retryRef.current;
  if (target === 'search') return refs.searchRef.current;
  if (target === 'address') return refs.streetRef.current ?? refs.placeRef.current;
  if ('tab' in target) return refs.tabRefs.current[target.tab];
  return (
    refs.rootRef.current?.querySelector<HTMLElement>(selectorOf(target)) ??
    refs.ticketHeadingRef.current
  );
}

// Nach dem Zeichnen: Fokus auf das gemerkte Ziel. Liegt es noch unter dem offenen Blatt (inert), bleibt es gemerkt,
// bis das Blatt zu ist — wie auf „Neue Bestellung“ (`useFocusDispatcher`).
export function useAmendFocus(refs: AmendFocusRefs): void {
  const {
    pendingFocusRef,
    rootRef,
    ticketHeadingRef,
    saveRef,
    retryRef,
    searchRef,
    streetRef,
    placeRef,
    tabRefs,
  } = refs;
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    if (isCovered(elementOf(target, refs))) return;
    pendingFocusRef.current = null;
    const root = rootRef.current;
    if (target === 'ticket') ticketHeadingRef.current?.focus();
    else if (target === 'save') saveRef.current?.focus();
    else if (target === 'retry') retryRef.current?.focus();
    else if (target === 'search') searchRef.current?.focus();
    else if (target === 'address') (streetRef.current ?? placeRef.current)?.focus();
    else if ('tab' in target) tabRefs.current[target.tab]?.focus();
    else if (!focusInTicket(root, target)) ticketHeadingRef.current?.focus();
  });
  useEffect(() => stopKeepingInView, []);
}
