import { screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderForPendingEffects } from '../../test/pending-effects';
import type { DraftStep } from '../new-order/order-draft';
import { useAmendFocus, type FocusTarget } from './use-amend-focus';

// Wie auf „Neue Bestellung“: Ein Tipp merkt ein Ziel, das erst durch ihn entsteht, während noch Effekte eines
// früheren Zeichnens ausstehen. Diese Effekte dürfen es nicht verbrauchen.

function Page() {
  const pendingFocusRef = useRef<FocusTarget | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const ticketHeadingRef = useRef<HTMLHeadingElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const streetRef = useRef<HTMLInputElement>(null);
  const placeRef = useRef<HTMLSelectElement>(null);
  const tabRefs = useRef<Partial<Record<DraftStep, HTMLButtonElement | null>>>({});
  const [tapped, setTapped] = useState(false);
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
  const tap = (target: FocusTarget) => {
    setTapped(true);
    pendingFocusRef.current = target;
  };
  return (
    <div ref={rootRef}>
      <h2 ref={ticketHeadingRef} tabIndex={-1}>
        Zettel
      </h2>
      {tapped ? (
        <>
          <label>
            Straße <input ref={streetRef} />
          </label>
          <button type="button" data-combo-release="combo-1">
            Kombi lösen
          </button>
        </>
      ) : (
        <>
          <button type="button" onClick={() => tap('address')}>
            Weiter: Adresse
          </button>
          <button type="button" onClick={() => tap({ combo: 'combo-1', button: 'release' })}>
            Wählen
          </button>
        </>
      )}
    </div>
  );
}

describe('useAmendFocus mit ausstehenden Effekten', () => {
  it('geht mit „Weiter: Adresse“ auf die Straße', async () => {
    const { tapBeforeEffects } = renderForPendingEffects(() => <Page />);

    await tapBeforeEffects(() => screen.getByRole('button', { name: 'Weiter: Adresse' }).click());

    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Straße' }));
  });

  it('geht mit der Wahl einer Kombi auf deren Knopf, nicht auf die Überschrift des Zettels', async () => {
    const { tapBeforeEffects } = renderForPendingEffects(() => <Page />);

    await tapBeforeEffects(() => screen.getByRole('button', { name: 'Wählen' }).click());

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Kombi lösen' }));
  });
});
