import { fireEvent, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fingerTap } from '../test/finger-tap';
import { TAP_CLICK_GRACE_MS } from './new-order/use-box-tap';
import { useTapPause } from './use-tap-pause';

// Der zweite Tipp eines Doppeltipps, wenn sich dazwischen geändert hat, was offen ist.

// Ob ein Tipp dort ankommt, wo er hingehört; er landet immer an derselben Stelle, wenn nichts anderes dasteht.
function arrives(detail: number, atMs: number, x = 700): boolean {
  return heard(() => fingerTap(document.body, { detail, atMs, x, y: 400 }));
}

function heard(run: () => void): boolean {
  const listener = vi.fn();
  document.body.addEventListener('click', listener);
  run();
  document.body.removeEventListener('click', listener);
  return listener.mock.calls.length > 0;
}

function pause() {
  const view = renderHook((props: { readonly shown: string }) => useTapPause(props.shown), {
    initialProps: { shown: '' },
  });
  return { ...view, show: (shown: string) => view.rerender({ shown }) };
}

describe('useTapPause', () => {
  it('lässt jeden Tipp durch, solange sich nichts öffnet oder schließt', () => {
    pause();
    expect(arrives(1, 1000)).toBe(true);
    expect(arrives(2, 1200)).toBe(true);
  });

  it('verschluckt den zweiten Tipp, wenn sich etwas geöffnet oder geschlossen hat', () => {
    const { show } = pause();
    arrives(1, 1000);
    show('Blatt');
    expect(arrives(2, 1200)).toBe(false);
    // Auch einen dritten, und einen gezählten, der weiter weg landet.
    expect(arrives(3, 1700)).toBe(false);
    expect(arrives(2, 1900, 900)).toBe(false);
  });

  it('erkennt ihn an Stelle und Zeit, wenn der Browser ihn nicht als zweiten zählt', () => {
    const { show } = pause();
    arrives(1, 1000);
    show('Blatt');
    expect(arrives(1, 1000 + TAP_CLICK_GRACE_MS - 1, 730)).toBe(false);
    expect(arrives(1, 1000 + TAP_CLICK_GRACE_MS)).toBe(true);
  });

  it('lässt einen Tipp anderswo sofort durch; danach zählt auch die alte Stelle wieder', () => {
    const { show } = pause();
    arrives(1, 1000);
    show('Blatt');
    expect(arrives(1, 1100, 900)).toBe(true);
    expect(arrives(1, 1200)).toBe(true);
  });

  // Tastatur: `detail` 0. Bedienhilfe ohne Antippen: `pointerId` −1.
  it.each([
    { by: 'die Tastatur', init: { detail: 0 } },
    { by: 'eine Bedienhilfe', init: { detail: 1, pointerId: -1 } },
  ])('lässt $by sofort durch, und danach auch jeden Tipp', ({ init }) => {
    const { show } = pause();
    const press = () =>
      fireEvent(document.body, new PointerEvent('click', { bubbles: true, ...init }));
    arrives(1, 1000);
    show('Blatt');
    expect(heard(press)).toBe(true);
    show('');
    expect(arrives(1, 1100)).toBe(true);
  });

  // Öffnen, Escape, dieselbe Zeile gleich noch einmal: Mit einer Taste dazwischen ist es kein Doppeltipp.
  it('lässt den Tipp nach einem Tastendruck durch, der etwas schließt', () => {
    const { show } = pause();
    arrives(1, 1000);
    show('Blatt');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    show('');
    expect(arrives(1, 1300)).toBe(true);
  });

  // Die Bildschirmtastatur meldet nicht jede Taste, wohl aber, dass Text kommt.
  it.each([
    { by: 'einer Taste', event: () => new KeyboardEvent('keydown', { bubbles: true, key: 'a' }) },
    { by: 'einer Eingabe', event: () => new InputEvent('beforeinput', { bubbles: true }) },
  ])('lässt nach $by im neuen Blatt den nächsten Tipp durch', ({ event }) => {
    const { show } = pause();
    arrives(1, 1000);
    show('Blatt');
    fireEvent(document.body, event());
    expect(arrives(1, 1300)).toBe(true);
  });

  it('räumt beim Abbau auf', () => {
    const { show, unmount } = pause();
    arrives(1, 1000);
    show('Blatt');
    unmount();
    expect(arrives(2, 1200)).toBe(true);
  });
});
