import { describe, expect, it } from 'vitest';
import { changedLineId, nearestScrollTop, scrollingAncestor } from './reveal-line';

// Neue oder erhöhte Position im Zettel sichtbar machen: welche Position betroffen ist, um wie viel ihr
// eigener Scrollbereich rollen muss, und welcher Vorfahr dieser Bereich ist — nie das Dokument.

describe('changedLineId', () => {
  it('nennt eine neu angehängte Position', () => {
    expect(
      changedLineId(
        [{ lineId: 'p1', quantity: 1 }],
        [
          { lineId: 'p1', quantity: 1 },
          { lineId: 'p2', quantity: 1 },
        ],
      ),
    ).toBe('p2');
  });

  it('nennt eine Position, deren Menge gestiegen ist', () => {
    expect(
      changedLineId(
        [
          { lineId: 'p1', quantity: 1 },
          { lineId: 'p2', quantity: 3 },
        ],
        [
          { lineId: 'p1', quantity: 1 },
          { lineId: 'p2', quantity: 4 },
        ],
      ),
    ).toBe('p2');
  });

  it('nennt keine, wenn nichts dazukam', () => {
    expect(
      changedLineId(
        [
          { lineId: 'p1', quantity: 2 },
          { lineId: 'p2', quantity: 1 },
        ],
        [{ lineId: 'p1', quantity: 1 }],
      ),
    ).toBeNull();
  });
});

describe('nearestScrollTop', () => {
  const area = { top: 100, bottom: 300 };

  it('lässt den Bereich stehen, wenn das Ziel ganz zu sehen ist', () => {
    expect(nearestScrollTop(40, area, { top: 150, bottom: 200 })).toBe(40);
  });

  it('rollt nach unten, bis das Ziel unten mit Abstand anliegt', () => {
    expect(nearestScrollTop(40, area, { top: 280, bottom: 340 }, 8)).toBe(88);
  });

  it('rollt nach oben, bis das Ziel oben mit Abstand anliegt', () => {
    expect(nearestScrollTop(120, area, { top: 60, bottom: 110 }, 8)).toBe(72);
  });

  it('zeigt bei einem zu hohen Ziel dessen Anfang', () => {
    expect(nearestScrollTop(0, area, { top: 320, bottom: 600 })).toBe(220);
  });
});

describe('scrollingAncestor', () => {
  // jsdom rechnet kein Layout: Höhen und Overflow werden je Element vorgegeben.
  function box(overflowY: string, scrollHeight: number, clientHeight: number): HTMLDivElement {
    const element = document.createElement('div');
    element.dataset.overflow = overflowY;
    Object.defineProperty(element, 'scrollHeight', { value: scrollHeight });
    Object.defineProperty(element, 'clientHeight', { value: clientHeight });
    return element;
  }
  const overflowOf = (node: Element): string =>
    node instanceof HTMLElement ? (node.dataset.overflow ?? 'visible') : 'visible';

  it('findet den nächsten überlaufenden Bereich mit overflow-y auto', () => {
    const within = box('visible', 500, 500);
    const area = box('auto', 400, 120);
    const row = document.createElement('li');
    within.append(area);
    area.append(row);
    expect(scrollingAncestor(row, within, overflowOf)).toBe(area);
  });

  it('übergeht einen Bereich, der nicht überläuft', () => {
    const within = box('visible', 500, 500);
    const area = box('auto', 120, 120);
    const row = document.createElement('li');
    within.append(area);
    area.append(row);
    expect(scrollingAncestor(row, within, overflowOf)).toBeNull();
  });

  it('sucht nicht über die Grenze hinaus, auch wenn weiter außen etwas scrollt', () => {
    const outer = box('auto', 2000, 400);
    const within = box('visible', 500, 500);
    const row = document.createElement('li');
    outer.append(within);
    within.append(row);
    expect(scrollingAncestor(row, within, overflowOf)).toBeNull();
  });
});
