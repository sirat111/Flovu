import { fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftStep } from '../new-order/order-draft';
import { useAmendFocus, type FocusTarget } from './use-amend-focus';

// Wie auf „Neue Bestellung“: Ein gemerktes Fokusziel unter dem offenen Blatt (inert) wartet, bis das Blatt zu ist.
// Sonst verpufft es, wenn die Zurück-Geste das Blatt schließt, während noch Effekte eines älteren Zeichnens ausstehen.
//
// jsdom kennt `inert` nicht und fokussiert auch ein inertes Element. Ein Browser lässt `focus()` dort ohne Wirkung;
// das bildet der Test nach.

beforeEach(() => {
  const original = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function focusUnlessInert(
    this: HTMLElement,
    options?: FocusOptions,
  ) {
    if (this.closest('[inert]') !== null) return;
    original.call(this, options);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function Harness({ covered, tick }: { readonly covered: boolean; readonly tick: number }) {
  const pendingFocusRef = useRef<FocusTarget | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const ticketHeadingRef = useRef<HTMLHeadingElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const streetRef = useRef<HTMLInputElement>(null);
  const placeRef = useRef<HTMLSelectElement>(null);
  const tabRefs = useRef<Partial<Record<DraftStep, HTMLButtonElement | null>>>({});
  useAmendFocus({
    pendingFocusRef,
    rootRef,
    ticketHeadingRef,
    saveRef,
    retryRef,
    searchRef,
    streetRef,
    placeRef,
    tabRefs,
  });
  return (
    <div ref={rootRef} data-tick={tick}>
      <button
        type="button"
        onClick={() => {
          pendingFocusRef.current = 'save';
        }}
      >
        Ziel anmelden
      </button>
      <div inert={covered}>
        <h2 ref={ticketHeadingRef} tabIndex={-1}>
          Zettel
        </h2>
        <button type="button" ref={saveRef}>
          Änderung speichern
        </button>
      </div>
    </div>
  );
}

function saveButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Änderung speichern', hidden: true });
}

describe('useAmendFocus', () => {
  it('setzt ein Ziel unter dem offenen Blatt erst, wenn das Blatt zu ist', () => {
    const { rerender } = render(<Harness covered tick={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ziel anmelden' }));

    // Ein Zeichnen, bei dem das Blatt noch steht.
    rerender(<Harness covered tick={1} />);
    expect(document.activeElement).not.toBe(saveButton());

    rerender(<Harness covered={false} tick={2} />);
    expect(document.activeElement).toBe(saveButton());
  });

  it('setzt ein freies Ziel nach dem nächsten Zeichnen genau einmal', () => {
    const { rerender } = render(<Harness covered={false} tick={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ziel anmelden' }));
    rerender(<Harness covered={false} tick={1} />);
    expect(document.activeElement).toBe(saveButton());

    saveButton().blur();
    rerender(<Harness covered={false} tick={2} />);
    expect(document.activeElement).not.toBe(saveButton());
  });
});
