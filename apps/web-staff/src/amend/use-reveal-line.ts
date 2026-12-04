import { useLayoutEffect, type RefObject } from 'react';
import { revealInOwnArea } from '../new-order/reveal-line';

// Nach jedem Zeichnen: die zuletzt geänderte Position (`revealLineRef`, danach geleert) im Zettel ins Bild holen,
// ohne die Seite zu rollen.
export function useRevealLine(
  revealLineRef: RefObject<string | null>,
  rootRef: RefObject<HTMLElement | null>,
): void {
  useLayoutEffect(() => {
    const lineId = revealLineRef.current;
    revealLineRef.current = null;
    if (lineId === null) return;
    const area = rootRef.current?.querySelector('.ticket');
    const row = area
      ?.querySelector(`[data-line-id="${CSS.escape(lineId)}"]`)
      ?.closest('.cart__line');
    if (area !== null && area !== undefined && row !== null && row !== undefined) {
      revealInOwnArea(row, area);
    }
  });
}
