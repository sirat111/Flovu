import { fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fingerTap, holdPageClock } from '../test/finger-tap';
import { DOUBLE_TAP_MS, UNSEEN_MS, useTapPause } from './use-tap-pause';

// Der zweite Tipp eines Doppeltipps, wenn sich dazwischen geändert hat, was offen ist.

// Die Uhr der Seite auf der Zeitachse der Tipps: Sie steht beim letzten Tipp, bis ein Test sie weiterstellt.
let clockMs = 0;
let setClock: (atMs: number) => void = () => undefined;
beforeEach(() => {
  setClock = holdPageClock();
});
afterEach(() => {
  vi.restoreAllMocks();
});

// Ob ein Tipp dort ankommt, wo er hingehört; er landet immer an derselben Stelle, wenn nichts anderes dasteht.
function arrives(detail: number, atMs: number, x = 700): boolean {
  clockMs = atMs;
  setClock(atMs);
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
  const show = (shown: string, atMs = clockMs) => {
    clockMs = atMs;
    setClock(atMs);
    view.rerender({ shown });
  };
  return { ...view, show };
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

  it.each([
    { afterMs: DOUBLE_TAP_MS - 1, counts: false },
    { afterMs: DOUBLE_TAP_MS, counts: true },
  ])(
    'erkennt ihn an Stelle und Zeit, wenn der Browser ihn nicht als zweiten zählt ($afterMs ms)',
    ({ afterMs, counts }) => {
      const { show } = pause();
      arrives(1, 1000);
      show('Blatt');
      expect(arrives(1, 1000 + afterMs, 730)).toBe(counts);
    },
  );

  // Auch am Tablet, wo der Browser eine Folge schneller Tipps nicht weiterzählt.
  it('verschluckt eine ganze Folge schneller Tipps, bis einmal Ruhe war', () => {
    const { show } = pause();
    arrives(1, 1000);
    show('nächste Bestellung', 1100);
    for (const atMs of [1300, 1600, 1900]) expect(arrives(1, atMs), `${atMs}`).toBe(false);
    expect(arrives(1, 1900 + DOUBLE_TAP_MS)).toBe(true);
  });

  // Der Wechsel kommt erst mit der Antwort des Servers, lange nach dem ersten Tipp.
  it.each([
    { afterMs: -5, counts: false },
    { afterMs: UNSEEN_MS - 1, counts: false },
    { afterMs: UNSEEN_MS, counts: true },
  ])(
    'zählt nach einem späten Wechsel erst, wenn ihn jemand gesehen haben kann ($afterMs ms)',
    ({ afterMs, counts }) => {
      const { show } = pause();
      arrives(1, 1000);
      show('nächste Bestellung', 3000);
      expect(arrives(1, 3000 + afterMs)).toBe(counts);
    },
  );

  // Der Finger liegt schon, wenn etwas Neues darunter erscheint, und hebt erst später ab.
  it.each([
    { pressedMs: -20, counts: false },
    { pressedMs: UNSEEN_MS - 1, counts: false },
    { pressedMs: UNSEEN_MS, counts: true },
  ])('rechnet ab dem Aufsetzen, nicht ab dem Abheben ($pressedMs ms)', ({ pressedMs, counts }) => {
    const { show } = pause();
    arrives(1, 1000);
    show('nächste Bestellung', 3000);
    const tap = { detail: 1, atMs: 3900, pressedAtMs: 3000 + pressedMs, x: 700, y: 400 };
    expect(heard(() => fingerTap(document.body, tap))).toBe(counts);
  });

  it('lässt nach einem späten Wechsel einen Tipp anderswo sofort durch', () => {
    const { show } = pause();
    arrives(1, 1000);
    show('nächste Bestellung', 3000);
    expect(arrives(1, 3010, 900)).toBe(true);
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

  it('beendet mit einer Bedienhilfe die Pause, auch wenn sich dabei nichts ändert', () => {
    const { show } = pause();
    arrives(1, 1000);
    show('Blatt');
    fireEvent(
      document.body,
      new PointerEvent('click', { bubbles: true, detail: 1, pointerId: -1 }),
    );
    expect(arrives(1, 2000)).toBe(true);
    expect(arrives(1, 2200)).toBe(true);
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

// Was nachrückt, verschiebt sich unter dem Finger, auch ohne dass jemand getippt hat. Es zählt nur, was so markiert ist.
describe('useTapPause, nachrückende Zeilen', () => {
  const button = (moves: boolean) => {
    const element = document.createElement('button');
    if (moves) element.setAttribute('data-tap-moves', '');
    document.body.append(element);
    return element;
  };
  afterEach(() => {
    document.body.replaceChildren();
  });

  function queue(initial: string) {
    const view = renderHook((props: { readonly moved: string }) => useTapPause('', props.moved), {
      initialProps: { moved: initial },
    });
    return (moved: string, atMs: number) => {
      setClock(atMs);
      view.rerender({ moved });
    };
  }

  const taps = (element: HTMLElement, atMs: number, detail = 1) =>
    heard(() => fingerTap(element, { detail, atMs, x: 700, y: 400 }));

  it.each([
    { afterMs: UNSEEN_MS - 1, counts: false },
    { afterMs: UNSEEN_MS, counts: true },
  ])('zählt einen Tipp darauf erst nach kurzer Zeit ($afterMs ms)', ({ afterMs, counts }) => {
    const change = queue('a,b,c');
    change('b,c', 3000);
    expect(taps(button(true), 3000 + afterMs)).toBe(counts);
  });

  it.each([
    { what: 'die erste Zeile überhaupt', from: '', to: 'a' },
    { what: 'eine Zeile, die vorne dazukommt', from: 'b', to: 'a,b' },
  ])('gilt auch für $what', ({ from, to }) => {
    const change = queue(from);
    change(to, 3000);
    expect(taps(button(true), 3100)).toBe(false);
  });

  it('lässt alles andere sofort durch', () => {
    const change = queue('a,b');
    change('b', 3000);
    expect(taps(button(false), 3010)).toBe(true);
  });

  it('rechnet ab dem Aufsetzen, nicht ab dem Abheben', () => {
    const change = queue('a,b,c');
    change('b,c', 3000);
    const held = { detail: 1, atMs: 3600, x: 700, y: 400 };
    const target = button(true);
    expect(heard(() => fingerTap(target, { ...held, pressedAtMs: 2900 }))).toBe(false);
    expect(heard(() => fingerTap(target, { ...held, pressedAtMs: 3300 }))).toBe(true);
  });

  it.each([
    { what: 'dazukommt', to: 'a,b,c' },
    { what: 'wegfällt', to: 'a' },
  ])('hält nichts auf, wenn hinten eine Zeile $what', ({ to }) => {
    const change = queue('a,b');
    change(to, 3000);
    expect(taps(button(true), 3010)).toBe(true);
  });

  it('lässt Tastatur und Bedienhilfe sofort durch', () => {
    const change = queue('a,b');
    change('b', 3000);
    const target = button(true);
    for (const init of [{ detail: 0 }, { detail: 1, pointerId: -1 }]) {
      const press = () => fireEvent(target, new PointerEvent('click', { bubbles: true, ...init }));
      expect(heard(press)).toBe(true);
    }
  });
});
