import { screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderForPendingEffects } from '../../test/pending-effects';
import { useDraftFocusRefs, useFocusDispatcher } from './use-draft-focus';

// Ein Tipp meldet ein Ziel an, das erst durch ihn entsteht, während noch Effekte eines früheren Zeichnens
// ausstehen (etwa nach einer neuen Vorschau). Diese Effekte dürfen das Ziel nicht verbrauchen: weder verpuffen
// lassen, weil es noch fehlt, noch auf den Ersatz (die Überschrift des Zettels) umleiten.

function Page() {
  const focus = useDraftFocusRefs(undefined);
  useFocusDispatcher(focus);
  const [tapped, setTapped] = useState(false);
  const { rootRef, stepHeadingRef, ticketHeadingRef, requestFocus } = focus;
  return (
    <div ref={rootRef}>
      <h2 ref={ticketHeadingRef} tabIndex={-1}>
        Zettel
      </h2>
      {tapped ? (
        <>
          <h3 ref={stepHeadingRef} tabIndex={-1}>
            Kunde
          </h3>
          <button type="button" data-combo-release="combo-1">
            Kombi lösen
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={() => {
              setTapped(true);
              requestFocus('step');
            }}
          >
            Weiter
          </button>
          <button
            type="button"
            onClick={() => {
              setTapped(true);
              requestFocus({ combo: 'combo-1', button: 'release' });
            }}
          >
            Wählen
          </button>
        </>
      )}
    </div>
  );
}

describe('useFocusDispatcher mit ausstehenden Effekten', () => {
  it('geht mit dem Schrittwechsel auf die Überschrift des neuen Schritts', async () => {
    const { tapBeforeEffects } = renderForPendingEffects(() => <Page />);

    await tapBeforeEffects(() => screen.getByRole('button', { name: 'Weiter' }).click());

    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Kunde' }));
  });

  it('geht mit der Wahl einer Kombi auf deren Knopf, nicht auf die Überschrift des Zettels', async () => {
    const { tapBeforeEffects } = renderForPendingEffects(() => <Page />);

    await tapBeforeEffects(() => screen.getByRole('button', { name: 'Wählen' }).click());

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Kombi lösen' }));
  });
});
