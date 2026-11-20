import { vi } from 'vitest';

// jsdom rechnet keine Lage und kennt keinen ResizeObserver. Der Positionsbereich des Zettels (`.ticket__rest`) zeigt
// hier 200 px ab y = 100 und rollt in sich. Jedes Element zu einem Selektor in `places` steht vor dem Rollen bei der
// genannten Lage; ohne Angabe ein Kombi-Block bei y = 380 bis 560 und sein „Kombi lösen“ bei 520 bis 556 — also unter
// dem sichtbaren Ausschnitt. `shift` schiebt alles um so viele Pixel nach unten (etwa weil darüber etwas höher
// wurde), `inView` sagt, ob ein Element ganz im Ausschnitt steht.

const TOP = 100;
const HEIGHT = 200;

type Places = Readonly<Record<string, readonly [top: number, height: number]>>;

const COMBO_PLACES: Places = {
  '.cart__combo': [380, 180],
  '[data-combo-release]': [520, 36],
};

function rect(top: number, height: number): DOMRect {
  return DOMRect.fromRect({ x: 0, y: top, width: 300, height });
}

export function stageTicketArea(
  area: HTMLElement,
  places: Places = COMBO_PLACES,
): {
  readonly inView: (element: Element) => boolean;
  readonly shift: (pixels: number) => void;
  readonly scrollTop: () => number;
} {
  let scrollTop = 0;
  let offset = 0;
  area.style.overflowY = 'auto';
  Object.defineProperty(area, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
  });
  Object.defineProperty(area, 'clientHeight', { configurable: true, value: HEIGHT });
  Object.defineProperty(area, 'scrollHeight', { configurable: true, value: 1000 });
  area.getBoundingClientRect = () => rect(TOP, HEIGHT);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    for (const [selector, [top, height]] of Object.entries(places)) {
      if (this.matches(selector)) return rect(top + offset - scrollTop, height);
    }
    return rect(0, 0);
  });
  return {
    inView: (element) => {
      const box = element.getBoundingClientRect();
      return box.top >= TOP && box.bottom <= TOP + HEIGHT;
    },
    shift: (pixels) => {
      offset += pixels;
    },
    scrollTop: () => scrollTop,
  };
}

// Ein ResizeObserver, dessen Meldung der Test auslöst: `resize` meldet allen beobachtenden eine Größenänderung.
export function stubResizeObserver(): { readonly resize: () => void } {
  interface Entry {
    readonly callback: ResizeObserverCallback;
    readonly observer: ResizeObserver;
    observing: boolean;
  }
  const observers = new Set<Entry>();
  class FakeResizeObserver {
    private readonly entry: Entry;
    constructor(callback: ResizeObserverCallback) {
      this.entry = { callback, observer: this, observing: false };
      observers.add(this.entry);
    }
    observe(): void {
      this.entry.observing = true;
    }
    unobserve(): void {}
    disconnect(): void {
      this.entry.observing = false;
      observers.delete(this.entry);
    }
  }
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  return {
    resize: () => {
      for (const entry of [...observers]) {
        // Die Einträge braucht kein Aufrufer; gemeldet wird nur, dass sich etwas geändert hat.
        if (entry.observing) entry.callback([], entry.observer);
      }
    },
  };
}
