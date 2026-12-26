import { createEvent, fireEvent } from '@testing-library/react';

// Ein Tipp mit dem Finger kommt im Browser als Klick mit `detail` ab 1 an, der zweite eines Doppeltipps mit 2. Die Zeit
// eines Tipps wird hereingereicht, damit kein Test an der Rechnerlast hängt.

export interface FingerTap {
  readonly detail: number;
  readonly x: number;
  readonly y: number;
  readonly atMs: number;
}

// `false`, wenn jemand Einspruch gegen das Voreingestellte erhob.
function send(type: 'mouseDown' | 'click', element: Element, tap: FingerTap): boolean {
  const event = createEvent[type](element, {
    detail: tap.detail,
    clientX: tap.x,
    clientY: tap.y,
  });
  Object.defineProperty(event, 'timeStamp', { value: tap.atMs });
  return fireEvent(element, event);
}

export function fingerTap(element: Element, tap: FingerTap): void {
  fireEvent.pointerDown(element, { clientX: tap.x, clientY: tap.y });
  // Ohne Einspruch setzt der Browser beim Drücken den Fokus auf das Ziel.
  if (send('mouseDown', element, tap) && element instanceof HTMLElement) element.focus();
  send('click', element, tap);
}
