import { useEffect, type RefObject } from 'react';
import type { DraftStep } from '../new-order/order-draft';

// Wohin der Fokus nach dem nächsten Zeichnen der Ansicht „Bestellung ändern“ geht.
export type FocusTarget =
  | { readonly line: string }
  | { readonly edit: string }
  | { readonly tab: DraftStep }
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

// Nach dem Zeichnen: Fokus auf das gemerkte Ziel.
export function useAmendFocus({
  pendingFocusRef,
  rootRef,
  ticketHeadingRef,
  saveRef,
  retryRef,
  searchRef,
  streetRef,
  placeRef,
  tabRefs,
}: AmendFocusRefs): void {
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    pendingFocusRef.current = null;
    const root = rootRef.current;
    if (target === 'ticket') ticketHeadingRef.current?.focus();
    else if (target === 'save') saveRef.current?.focus();
    else if (target === 'retry') retryRef.current?.focus();
    else if (target === 'search') searchRef.current?.focus();
    else if (target === 'address') (streetRef.current ?? placeRef.current)?.focus();
    else if ('tab' in target) tabRefs.current[target.tab]?.focus();
    else {
      const selector =
        'line' in target
          ? `[data-line-id="${CSS.escape(target.line)}"]`
          : `[data-edit-line-id="${CSS.escape(target.edit)}"]`;
      const element = root?.querySelector<HTMLElement>(selector);
      if (element === null || element === undefined) ticketHeadingRef.current?.focus();
      else element.focus();
    }
  });
}
