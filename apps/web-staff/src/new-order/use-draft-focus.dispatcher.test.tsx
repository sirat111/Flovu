import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDraftFocusRefs, useFocusDispatcher } from './use-draft-focus';

// Ein angemeldetes Fokusziel unter einem inerten Bereich steht noch nicht: Es wartet, bis der Bereich frei ist.
// Anlass ist die Zurück-Geste bei offener Rückfrage. Sie meldet das Ziel an und schließt das Blatt; stehen zu dem
// Zeitpunkt noch Effekte eines älteren Zeichnens aus, laufen diese zuerst — mit Blatt und inerter Seite.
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
  const focus = useDraftFocusRefs(undefined);
  useFocusDispatcher(focus);
  const { rootRef, discardRef, requestFocus } = focus;
  return (
    <div ref={rootRef} data-tick={tick}>
      {/* Steht außerhalb des inerten Bereichs wie das Blatt selbst. */}
      <button type="button" onClick={() => requestFocus('discard')}>
        Ziel anmelden
      </button>
      <div inert={covered}>
        <button type="button" ref={discardRef}>
          Eingabe verwerfen
        </button>
      </div>
    </div>
  );
}

function discardButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Eingabe verwerfen', hidden: true });
}

describe('useFocusDispatcher', () => {
  it('setzt ein Ziel unter einem inerten Bereich erst, wenn der Bereich frei ist', () => {
    const { rerender } = render(<Harness covered tick={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ziel anmelden' }));

    // Ein Zeichnen, bei dem das Blatt noch steht.
    rerender(<Harness covered tick={1} />);
    expect(document.activeElement).not.toBe(discardButton());

    rerender(<Harness covered={false} tick={2} />);
    expect(document.activeElement).toBe(discardButton());
  });

  it('setzt ein freies Ziel nach dem nächsten Zeichnen genau einmal', () => {
    const { rerender } = render(<Harness covered={false} tick={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ziel anmelden' }));
    rerender(<Harness covered={false} tick={1} />);
    expect(document.activeElement).toBe(discardButton());

    discardButton().blur();
    rerender(<Harness covered={false} tick={2} />);
    expect(document.activeElement).not.toBe(discardButton());
  });
});
