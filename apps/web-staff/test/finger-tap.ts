import { createEvent, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

// Ein Tipp mit dem Finger kommt im Browser als Klick mit `detail` ab 1 an, der zweite eines Doppeltipps mit 2. Die Zeit
// eines Tipps wird hereingereicht, damit kein Test an der Rechnerlast hängt.

// Liegt weit nach der echten Uhr der Seite (`performance.now`): Was sich zwischen zwei Tipps ändert, steht dann beim
// zweiten schon lange da. Wer den Abstand dazu prüft, hält die Uhr mit `holdPageClock` an.
const TAP_EPOCH_MS = 1e9;

// Hält die Uhr der Seite auf der Zeitachse der Tipps an und stellt sie; zurück geht sie mit `vi.restoreAllMocks()`.
export function holdPageClock(): (atMs: number) => void {
  let nowMs = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => TAP_EPOCH_MS + nowMs);
  return (atMs) => {
    nowMs = atMs;
  };
}

export interface FingerTap {
  readonly detail: number;
  readonly x: number;
  readonly y: number;
  readonly atMs: number;
  // Wann der Finger aufsetzte, wenn er länger liegen blieb.
  readonly pressedAtMs?: number;
}

// `false`, wenn jemand Einspruch gegen das Voreingestellte erhob.
function send(
  type: 'pointerDown' | 'mouseDown' | 'click',
  element: Element,
  tap: FingerTap,
): boolean {
  const event = createEvent[type](element, {
    detail: tap.detail,
    clientX: tap.x,
    clientY: tap.y,
  });
  Object.defineProperty(event, 'timeStamp', { value: TAP_EPOCH_MS + tap.atMs });
  return fireEvent(element, event);
}

export function fingerTap(element: Element, tap: FingerTap): void {
  // `mousedown` und `click` kommen bei einem Finger erst, wenn er abhebt.
  send('pointerDown', element, { ...tap, atMs: tap.pressedAtMs ?? tap.atMs });
  // Ohne Einspruch setzt der Browser beim Drücken den Fokus auf das Ziel.
  if (send('mouseDown', element, tap) && element instanceof HTMLElement) element.focus();
  send('click', element, tap);
}
