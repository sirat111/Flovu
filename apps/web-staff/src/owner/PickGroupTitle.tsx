import type { ReactNode } from 'react';
import type { PickWording } from './offer-sheet-text';

// Name einer Gruppe der Auswahl: im Blatt „Angebot“ eine eigene Überschrift, in einem Kombi-Bestandteil eine
// Beschriftung unter der Überschrift „Bestandteile“, damit die Gliederung des Blatts nicht springt.
export function PickGroupTitle({
  as,
  id,
  focusKey,
  children,
}: {
  readonly as: PickWording['heading'];
  readonly id: string;
  // Fokusziel, etwa nach dem Herausnehmen der letzten Zeile darunter.
  readonly focusKey?: string;
  readonly children: ReactNode;
}) {
  const focus = focusKey === undefined ? {} : { tabIndex: -1, 'data-focus-key': focusKey };
  return as === 'h3' ? (
    <h3 id={id} {...focus}>
      {children}
    </h3>
  ) : (
    <p className="kpart__label" id={id} {...focus}>
      {children}
    </p>
  );
}
