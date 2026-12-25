import { flushSync } from 'react-dom';

// Zeichnet einen neuen Stand, den niemand durch einen Klick ausgelöst hat. Verschwindet dabei das fokussierte Element,
// geht der Fokus auf die Überschrift der Seite statt ins Leere.
export function renderKeepingFocus(render: () => void, focusHeading: () => void): void {
  const { activeElement } = document;
  flushSync(render);
  if (activeElement?.isConnected === false) focusHeading();
}
