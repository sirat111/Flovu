import { render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { describe, expect, it } from 'vitest';

// Was die Testumgebung zusichert: Nach `waitFor` und `findBy` sind die Effekte des Zeichnens gelaufen, das
// die Erwartung erfüllt hat. Eine Rechenschleife stellt die Lage unter Last her, ohne auf Last zu warten:
// Nach jedem Zeichnen gibt Reacts Scheduler ab und führt die Effekte in einer eigenen Aufgabe aus. Die
// Schleife läuft, nachdem Testing Library seinen `setTimeout(0)` gestellt hat, und macht ihn fällig, bevor
// diese Aufgabe dran ist.

const TIMER_DUE_MS = 2;
// Genug Mikroaufgaben, damit der `setTimeout(0)` steht, bevor die Schleife rechnet.
const MICROTASK_HOPS = 50;

function compute(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end);
}

function stallOnceDrawn(): void {
  const observer = new MutationObserver(() => {
    if (screen.queryByText('gezeichnet') === null) return;
    observer.disconnect();
    void (async () => {
      for (let hop = 0; hop < MICROTASK_HOPS; hop += 1) await Promise.resolve();
      compute(TIMER_DUE_MS);
    })();
  });
  observer.observe(document.body, { subtree: true, childList: true });
}

function renderLateEffect(): { readonly effectRan: () => boolean } {
  let ran = false;
  function Late() {
    const [shown, setShown] = useState(false);
    useEffect(() => {
      const timer = setTimeout(() => setShown(true), 0);
      return () => clearTimeout(timer);
    }, []);
    useEffect(() => {
      if (shown) ran = true;
    }, [shown]);
    return shown ? <p>gezeichnet</p> : null;
  }
  stallOnceDrawn();
  render(<Late />);
  return { effectRan: () => ran };
}

describe('Effekte nach dem Warten', () => {
  it('sind nach waitFor gelaufen', async () => {
    const { effectRan } = renderLateEffect();

    await waitFor(() => screen.getByText('gezeichnet'));

    expect(effectRan()).toBe(true);
  });

  it('sind nach findBy gelaufen', async () => {
    const { effectRan } = renderLateEffect();

    await screen.findByText('gezeichnet');

    expect(effectRan()).toBe(true);
  });
});
