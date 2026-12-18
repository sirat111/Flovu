// Testhelfer: ein Tipp, während noch Effekte eines früheren Zeichnens ausstehen. Zeichnet React ohne Zutun des
// Nutzers (Antwort des Servers, Takt der Uhr), schreibt es erst ins DOM und führt `useEffect` danach in einer
// eigenen Aufgabe aus. Trifft ein Tipp in diese Lücke, laufen zuerst die alten Effekte und dann das Zeichnen des
// Tipps: Ein Merker, den der Tipp gesetzt hat, kann verbraucht sein, bevor sein Ziel da ist. Ein gewöhnlicher Test
// sieht das nie, weil `act` alle Effekte sofort nachzieht.
//
// Ohne Wartezeit: Nach jedem Zeichnen gibt Reacts Scheduler ab, eine Mikroaufgabe aus `useLayoutEffect` läuft also
// immer vor den Effekten. Ein eigener Effekt ist der Zeuge: Wäre er beim Tipp schon gelaufen, prüfte der Test
// nichts und scheitert deshalb mit „test setup“.
import { render } from '@testing-library/react';
import { useEffect, useLayoutEffect, useState, type ReactElement } from 'react';
import { flushPendingEffects } from './flush-effects';

const ACT_FLAG = 'IS_REACT_ACT_ENVIRONMENT';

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
    Reflect.set(globalThis, ACT_FLAG, false);
    try {
      await new Promise<void>((resolve, reject) => {
        onDrawn = () => {
          queueMicrotask(() => {
            try {
              if (!effectsPending) throw new Error('test setup: Effekte sind schon gelaufen');
              tap();
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          });
        };
        redraw();
      });
    } finally {
      Reflect.set(globalThis, ACT_FLAG, actFlag);
    }
    await flushPendingEffects();
  };
  return { tapBeforeEffects };
}
