import type { KeyboardEvent } from 'react';

// Fokus-Einschluss für modale Blätter (fluvo-accessibility, Dialog-Muster): Tab und Umschalt+Tab kreisen
// im Dialog. Hinter ihm ist alles inert; ohne Einschluss fiele der Fokus vom letzten Element aus der
// Seite heraus. Eingegriffen wird nur an den Rändern (letztes Element + Tab, erstes + Umschalt+Tab, oder
// ein Element davor bzw. dahinter) und wenn der Fokus gar nicht im Dialog steht; sonst führt der Browser
// — auch von einer Überschrift mit `tabIndex=-1` (Fokus nach einem Wechsel) zum nächsten Element.

const TABBABLE = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function tabbablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    // Ohne Box (display: none, auch über ein Elternelement) ist ein Element nicht erreichbar. Gemessen mit
    // `checkVisibility`, wo der Browser es kennt; jsdom kennt es nicht und hat auch keine Boxen.
    (element) =>
      !element.closest('[hidden], [inert]') &&
      (typeof element.checkVisibility !== 'function' || element.checkVisibility()),
  );
}

export function keepFocusInside(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'Tab') return;
  const items = tabbablesIn(event.currentTarget);
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return;
  const active = document.activeElement;
  const inside = active !== null && event.currentTarget.contains(active);
  // Ein nicht per Tab erreichbares Element (Überschrift) vor dem ersten bzw. hinter dem letzten zählt
  // wie der Rand: Umschalt+Tab von der Blatt-Überschrift führt zum letzten Knopf.
  const precedes = (a: Element, b: Element) =>
    (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const atStart = active === first || (active !== null && inside && precedes(active, first));
  const atEnd = active === last || (active !== null && inside && precedes(last, active));
  if (event.shiftKey ? atStart || !inside : atEnd || !inside) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}
