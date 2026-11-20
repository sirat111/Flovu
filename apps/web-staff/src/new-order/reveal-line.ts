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
// Viewport-Koordinaten; `padding` hält Abstand zum Rand. Passt das Ziel nicht ganz hinein, steht sein
// Anfang oben.
export function nearestScrollTop(
  scrollTop: number,
  area: VerticalSpan,
  target: VerticalSpan,
  padding = 0,
): number {
  const top = area.top + padding;
  const bottom = area.bottom - padding;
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
  const padding = Number.parseFloat(getComputedStyle(area).scrollPaddingTop);
  const rect = element.getBoundingClientRect();
  area.scrollTop = nearestScrollTop(
    area.scrollTop,
    { top: clipTop, bottom: clipTop + area.clientHeight },
    { top: rect.top, bottom: rect.bottom },
    Number.isNaN(padding) ? 0 : padding,
  );
}

// Fokus auf einen Knopf einer Kombi („Kombi lösen“, nach „Wählen“): Kopf mit Kombipreis und Knopf sollen ganz zu sehen
// sein (WCAG 2.4.11), nicht nur ein Streifen des Knopfs am Rand des Positionsbereichs. Erst der ganze Block, dann der
// Knopf: Ist der Block höher als der Bereich, bleibt so wenigstens der fokussierte Knopf ganz im Bild. Wie
// `revealInOwnArea` rollt nur der eigene Bereich, nie die Seite.
export function focusInComboBlock(button: HTMLElement, within: Element): void {
  button.focus();
  const block = button.closest('.cart__combo');
  if (block !== null) revealInOwnArea(block, within);
  revealInOwnArea(button, within);
}
