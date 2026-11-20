// Eine neue oder erhöhte Position soll im Zettel zu sehen sein, ohne dass sich die Seite bewegt: bei
// fester Höhe scrollen die Positionen in einem eigenen Bereich, und nur dieser wird verschoben.
// `scrollIntoView` würde auch das Dokument rollen (hochkant springt dann die ganze Seite) und ist darum
// hier nicht verwendbar. Dieselbe Rechnung hält den Hinweis „momentan aus“ in der Karte und den aktiven
// Straßenvorschlag in seiner Liste im Bild.

interface LineRef {
  readonly lineId: string;
  readonly quantity: number;
}

// Die Position, die ein Hinzufügen getroffen hat: neu angehängt oder in der Menge erhöht. `null`, wenn
// keine (nichts geändert oder nur entfernt).
export function changedLineId(
  before: readonly LineRef[],
  after: readonly LineRef[],
): string | null {
  const quantities = new Map(before.map((line) => [line.lineId, line.quantity]));
  for (const line of after) {
    const old = quantities.get(line.lineId);
    if (old === undefined || line.quantity > old) return line.lineId;
  }
  return null;
}

export interface VerticalSpan {
  readonly top: number;
  readonly bottom: number;
}

// Neuer `scrollTop` eines Bereichs, damit `target` darin ganz zu sehen ist — so wenig wie möglich
// verschoben (wie `block: 'nearest'`). `area` ist der sichtbare Ausschnitt, beide in
// Viewport-Koordinaten; `padding` hält Abstand zum Rand, `paddingBottom` unten, wenn er abweicht (oben klebt etwa ein
// Hinweis). Passt das Ziel nicht ganz hinein, steht sein Anfang oben.
export function nearestScrollTop(
  scrollTop: number,
  area: VerticalSpan,
  target: VerticalSpan,
  padding = 0,
  paddingBottom = padding,
): number {
  const top = area.top + padding;
  const bottom = area.bottom - paddingBottom;
  if (target.top < top || target.bottom - target.top > bottom - top) {
    return scrollTop - (top - target.top);
  }
  if (target.bottom > bottom) return scrollTop + (target.bottom - bottom);
  return scrollTop;
}

// Nächster Vorfahr von `element` bis einschließlich `within`, der in sich scrollt (überläuft und
// `overflow-y: auto|scroll` hat). `overflowY` liefert den berechneten Wert (in Tests ersetzbar).
export function scrollingAncestor(
  element: Element,
  within: Element,
  overflowY: (node: Element) => string,
): HTMLElement | null {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const value = overflowY(node);
    if (
      (value === 'auto' || value === 'scroll') &&
      node.scrollHeight > node.clientHeight + 1 &&
      node instanceof HTMLElement
    ) {
      return node;
    }
    if (node === within) return null;
  }
  return null;
}

// Rollt nur den eigenen Scrollbereich von `element` innerhalb von `within`; ohne solchen Bereich
// (Seite scrollt als Ganzes) bleibt alles, wie es ist. Der Fokus wird nicht berührt.
export function revealInOwnArea(element: Element, within: Element): void {
  const area = scrollingAncestor(element, within, (node) => getComputedStyle(node).overflowY);
  if (area === null) return;
  const box = area.getBoundingClientRect();
  const clipTop = box.top + area.clientTop;
  const style = getComputedStyle(area);
  const lengthOf = (value: string): number => {
    const parsed = Number.parseFloat(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  };
  const rect = element.getBoundingClientRect();
  area.scrollTop = nearestScrollTop(
    area.scrollTop,
    { top: clipTop, bottom: clipTop + area.clientHeight },
    { top: rect.top, bottom: rect.bottom },
    lengthOf(style.scrollPaddingTop),
    lengthOf(style.scrollPaddingBottom),
  );
}

// Fokus auf ein Ziel im Zettel, das ganz zu sehen sein soll (WCAG 2.4.11), nicht nur als Streifen am Rand des
// Positionsbereichs. Bei einem Knopf einer Kombi („Kombi lösen“ nach „Wählen“) erst der ganze Block mit Kopf und
// Kombipreis, dann der Knopf: Ist der Block höher als der Bereich, bleibt so wenigstens der fokussierte Knopf ganz im
// Bild. Wie `revealInOwnArea` rollt nur der eigene Bereich, nie die Seite.
//
// Gesetzt wird der Fokus, bevor die Antwort des Servers da ist; danach ändert sich die Höhe im Zettel noch
// (Vorschlagszeile weg, Kombipreis da, Hinweis oben). Darum wird bei jeder Größenänderung des Bereichs oder des Ziels
// nachgerollt — nur für diesen einen Fokus: Es endet, sobald die Annahme selbst rollt, tippt oder eine Taste drückt,
// der Fokus das Ziel verlässt oder ein neues Ziel kommt.
let stopKeeping: (() => void) | null = null;

const OWN_INPUT = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

export function focusInOwnArea(element: HTMLElement, within: Element, block: Element | null): void {
  stopKeeping?.();
  element.focus();
  const reveal = () => {
    if (block?.isConnected === true) revealInOwnArea(block, within);
    revealInOwnArea(element, within);
  };
  reveal();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => {
    if (!element.isConnected || document.activeElement !== element) stop();
    else reveal();
  });
  const stop = () => {
    observer.disconnect();
    for (const type of OWN_INPUT) within.removeEventListener(type, stop, true);
    element.removeEventListener('blur', stop);
    if (stopKeeping === stop) stopKeeping = null;
  };
  for (const type of OWN_INPUT)
    within.addEventListener(type, stop, { capture: true, passive: true });
  element.addEventListener('blur', stop);
  const area = element.closest('.ticket__rest');
  for (const target of [area, block, element]) if (target !== null) observer.observe(target);
  stopKeeping = stop;
}

// Beim Verlassen der Seite: kein Nachrollen mehr, Beobachter und Zuhörer weg.
export function stopKeepingInView(): void {
  stopKeeping?.();
}
