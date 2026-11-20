import { vi } from 'vitest';

// jsdom rechnet keine Lage. Der Positionsbereich des Zettels (`.ticket__rest`) zeigt hier 200 px ab y = 100 und rollt
// in sich; jeder Kombi-Block steht vor dem Rollen bei y = 380 bis 560, sein „Kombi lösen“ bei 520 bis 556 — also
// unter dem sichtbaren Ausschnitt. `inView` sagt, ob ein Element ganz im Ausschnitt steht.

const TOP = 100;
const HEIGHT = 200;

function rect(top: number, height: number): DOMRect {
  return DOMRect.fromRect({ x: 0, y: top, width: 300, height });
}

export function stageTicketArea(area: HTMLElement): {
  readonly inView: (element: Element) => boolean;
} {
  let scrollTop = 0;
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
    if (this.matches('.cart__combo')) return rect(380 - scrollTop, 180);
    if (this.matches('[data-combo-release]')) return rect(520 - scrollTop, 36);
    return rect(0, 0);
  });
  return {
    inView: (element) => {
      const box = element.getBoundingClientRect();
      return box.top >= TOP && box.bottom <= TOP + HEIGHT;
    },
  };
}
