import { useRef, type MouseEvent } from 'react';

// Tipp-Schutz für modale Blätter (Rückfrage, Positionsblatt). Ein Blatt geht auf, während der Finger
// noch über der Stelle liegt, die es geöffnet hat; der zweite Tipp eines Doppeltipps landet dann im
// Blatt und träfe einen Knopf, den niemand gesehen hat. Für einen Klick auf Knopf oder Schleier gilt
// der Reihe nach:
// 1. Der zweite Klick einer Klickfolge (`detail` > 1) zählt nie — auch nicht mit den Ausnahmen darunter.
// 2. Ein Klick über die Tastatur (`detail` 0) zählt; dort schützt der Fokus auf der Überschrift, im
//    Positionsblatt der auf dem gewählten Stück, dessen erneutes Drücken nichts ändert.
// 3. Ein Klick mit `pointerId` < 0 zählt — so liefert Chrome Klicks ohne Zeiger, etwa von einer
//    Bedienhilfe, die nicht antippt (wie sich TalkBack, Schaltersteuerung und Voice Access verhalten,
//    ist am Gerät zu belegen).
// 4. Ein einfacher Klick (`detail` 1) zählt, wenn seit dem Einhängen irgendein `pointerdown` im Blatt
//    kam.
//
// Bewusst kein Abgleich der Zeiger (`pointerId` von `pointerdown` und Klick, `isPrimary`): Liefert ein
// Browser beim Klick eine andere `pointerId`, oder lag der Handballen zuerst auf und der tippende Finger
// ist nicht primär, wären alle Knöpfe still tot. Dieses Aussperren wiegt schwerer als der Grenzfall,
// dass ein zweiter Finger das Blatt berührt. Keine Zeitsperre.
//
// Die App zielt auf Chrome unter Android. Ein Browser ohne Pointer Events (sehr alt) meldete kein
// `pointerdown`; dort wäre jedes Blatt für Zeiger gesperrt. Eine `browserslist` gibt es nicht.

// Regeln 1–3: ein Klick, der ohne Antippen zählt (Tastatur, Bedienhilfe). Auch für den Vorschlagskasten.
export function countsWithoutTap(event: MouseEvent): boolean {
  return isClickWithoutTap(event.nativeEvent);
}

// Dasselbe für den Klick des Browsers selbst, wo kein React-Handler ihn liefert.
export function isClickWithoutTap(event: UIEvent): boolean {
  if (event.detail > 1) return false;
  if (event.detail === 0) return true;
  // Ältere Browser liefern den Klick als MouseEvent ohne `pointerId`.
  const pointerId: unknown = Reflect.get(event, 'pointerId');
  return typeof pointerId === 'number' && pointerId < 0;
}

export interface SheetTapGuard {
  readonly onPointerDown: () => void;
  // Nur in Ereignis-Handlern aufrufen: liest die Berührung erst beim Klick.
  readonly counts: (event: MouseEvent) => boolean;
}

export function useSheetTapGuard(): SheetTapGuard {
  // Ein Zeiger hat das Blatt berührt, seit es eingehängt ist.
  const touchedRef = useRef(false);

  const onPointerDown = () => {
    touchedRef.current = true;
  };

  const counts = (event: MouseEvent): boolean =>
    countsWithoutTap(event) || (event.detail === 1 && touchedRef.current);

  return { onPointerDown, counts };
}
