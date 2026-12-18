// Testhelfer: ein Tipp, während noch Effekte eines früheren Zeichnens ausstehen. Zeichnet React ohne Zutun des
// Nutzers (Antwort des Servers, Takt der Uhr), schreibt es erst ins DOM und führt `useEffect` danach in einer
// eigenen Aufgabe aus. Trifft ein Tipp in diese Lücke, laufen zuerst die alten Effekte und dann das Zeichnen des
// Tipps: Ein Merker, den der Tipp gesetzt hat, kann verbraucht sein, bevor sein Ziel da ist. Ein gewöhnlicher Test
// sieht das nie, weil `act` alle Effekte sofort nachzieht.
//
// Ohne Wartezeit: Nach jedem Zeichnen gibt Reacts Scheduler ab, eine Mikroaufgabe aus `useLayoutEffect` läuft also
// immer vor den Effekten. Ein eigener Effekt ist der Zeuge: Wäre er beim Tipp schon gelaufen, prüfte der Test
// nichts und scheitert deshalb mit „test setup“.
//
// jsdom fokussiert auch hinter `inert` und in einem zugeklappten `<details>`, ein Browser nicht. Ein zu früher Fokus
// sähe im Test deshalb richtig aus; für die Dauer des Tipps gilt hier die Regel des Browsers.
import { render } from '@testing-library/react';
import { useEffect, useLayoutEffect, useState, type ReactElement } from 'react';
import { flushPendingEffects } from './flush-effects';

const ACT_FLAG = 'IS_REACT_ACT_ENVIRONMENT';

// Setzt ein früheres Ereignis einen Zustand auf denselben Wert (jsdom meldet etwa ein aufgeklapptes `<details>` später
// noch einmal), holt React das beim nächsten Zeichnen nach und zieht die Effekte vor. Dann gibt es dort keine Lücke,
// und der Helfer zeichnet erneut.
const MAX_REDRAWS = 5;

function focusable(element: HTMLElement): boolean {
  if (element.closest('[inert]') !== null) return false;
  return element.tagName === 'SUMMARY' || element.closest('details:not([open])') === null;
}

function focusLikeBrowser(): () => void {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'focus');
  if (original === undefined) throw new Error('test setup: focus');
  Object.defineProperty(HTMLElement.prototype, 'focus', {
    ...original,
    value(this: HTMLElement, options?: FocusOptions) {
      if (focusable(this)) Reflect.apply(original.value, this, [options]);
    },
  });
  return () => Object.defineProperty(HTMLElement.prototype, 'focus', original);
}

export interface RedrawnView {
  // Zeichnet `ui` neu, tippt in der Lücke vor dessen Effekten und kehrt zurück, wenn alles gezeichnet ist.
  readonly tapBeforeEffects: (tap: () => void) => Promise<void>;
}

// `ui` ist eine Funktion, damit jedes Neuzeichnen neue Elemente ergibt; dieselben überspränge React.
export function renderForPendingEffects(ui: () => ReactElement): RedrawnView {
  let redraw = (): void => undefined;
  let onDrawn: (() => void) | null = null;
  let effectsPending = false;

  function Redrawn() {
    const [, setCount] = useState(0);
    useLayoutEffect(() => {
      redraw = () => setCount((count) => count + 1);
      effectsPending = true;
      const drawn = onDrawn;
      onDrawn = null;
      drawn?.();
    });
    useEffect(() => {
      effectsPending = false;
    });
    return ui();
  }
  render(<Redrawn />);

  const tapBeforeEffects = async (tap: () => void): Promise<void> => {
    const actFlag: unknown = Reflect.get(globalThis, ACT_FLAG);
    const restoreFocus = focusLikeBrowser();
    try {
      Reflect.set(globalThis, ACT_FLAG, false);
      try {
        await new Promise<void>((resolve, reject) => {
          let attempts = 0;
          const drawn = () => {
            queueMicrotask(() => {
              try {
                if (!effectsPending) {
                  attempts += 1;
                  if (attempts === MAX_REDRAWS) {
                    throw new Error('test setup: Effekte sind schon gelaufen');
                  }
                  onDrawn = drawn;
                  redraw();
                  return;
                }
                tap();
                resolve();
              } catch (error) {
                reject(error instanceof Error ? error : new Error(String(error)));
              }
            });
          };
          onDrawn = drawn;
          redraw();
        });
      } finally {
        Reflect.set(globalThis, ACT_FLAG, actFlag);
      }
      await flushPendingEffects();
    } finally {
      restoreFocus();
    }
  };
  return { tapBeforeEffects };
}
