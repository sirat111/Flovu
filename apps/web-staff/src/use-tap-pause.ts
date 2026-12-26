import { useEffect, useLayoutEffect, useRef } from 'react';
import { TAP_CLICK_GRACE_MS } from './new-order/use-box-tap';
import { isClickWithoutTap } from './new-order/use-sheet-tap-guard';

// Doppeltipp, der ein Blatt, eine Rückfrage oder eine Ansicht wechselt: Der zweite Tipp trifft sonst, was jetzt dort liegt
// und niemand gesehen hat, etwa „Erledigt“, „Ja, geliefert“ oder die Zeile des nächsten Rückrufs. Nach einem Wechsel von
// `shown` zählt er nicht. Verschluckt wird am Dokument, bevor irgendein Knopf den Klick sieht; das Drücken davor nähme
// schon den Fokus mit.
//
// Als zweiter zählt jeder, den der Browser selbst so zählt (`detail` > 1), und ein Tipp an derselben Stelle binnen
// `TAP_CLICK_GRACE_MS`. Gemessen wird an den Tipps, nicht an der Uhr: Zeichnet das Tablet lange, kommt der zweite erst
// danach an. Jeder andere Tipp wirkt und beendet die Pause: Wer sofort „Rückgängig“ antippt, meint es so. Tastatur und
// Bedienhilfe wirken immer, und wer dazwischen etwas eingibt, tippt nicht doppelt.

// Etwa eine Fingerbreite.
const SAME_SPOT_PX = 48;

interface Tap {
  readonly x: number;
  readonly y: number;
  readonly atMs: number;
}

function isSecondOf(first: Tap, event: MouseEvent): boolean {
  if (event.detail > 1) return true;
  const isSoon = event.timeStamp - first.atMs < TAP_CLICK_GRACE_MS;
  return isSoon && Math.hypot(event.clientX - first.x, event.clientY - first.y) <= SAME_SPOT_PX;
}

// `shown` nennt, was gerade offen ist (Blatt, Ebene, Ansicht).
export function useTapPause(shown: string): void {
  const lastTapRef = useRef<Tap | null>(null);
  // Der Tipp, der etwas gewechselt hat; solange er hier steht, zählt sein zweiter nicht.
  const changedByRef = useRef<Tap | null>(null);

  // In der Fangphase am Dokument, damit der Tipp beim Wechsel schon bekannt ist.
  useEffect(() => {
    const onPress = (event: MouseEvent) => {
      const isClick = event.type === 'click';
      const withoutTap = isClick && isClickWithoutTap(event);
      const first = changedByRef.current;
      if (first !== null && !withoutTap) {
        if (isSecondOf(first, event)) {
          event.preventDefault();
          event.stopPropagation();
        } else {
          changedByRef.current = null;
        }
      }
      if (!isClick) return;
      lastTapRef.current = withoutTap
        ? null
        : { x: event.clientX, y: event.clientY, atMs: event.timeStamp };
    };
    const forget = () => {
      lastTapRef.current = null;
      changedByRef.current = null;
    };
    document.addEventListener('mousedown', onPress, true);
    document.addEventListener('click', onPress, true);
    document.addEventListener('keydown', forget, true);
    document.addEventListener('beforeinput', forget, true);
    return () => {
      document.removeEventListener('mousedown', onPress, true);
      document.removeEventListener('click', onPress, true);
      document.removeEventListener('keydown', forget, true);
      document.removeEventListener('beforeinput', forget, true);
    };
  }, []);

  useLayoutEffect(() => {
    changedByRef.current = lastTapRef.current;
  }, [shown]);
}
