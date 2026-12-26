import { useCallback, useEffect, useRef } from 'react';
import { TAP_CLICK_GRACE_MS } from '../new-order/use-box-tap';
import { isClickWithoutTap } from '../new-order/use-sheet-tap-guard';

// Kurze Pause für Tipps, nachdem ein Blatt durch einen Tipp zuging: Der zweite Tipp eines Doppeltipps trifft sonst, was
// darunter lag, etwa die Zeile des nächsten Rückrufs oder „Rückgängig“. Verschluckt wird am Dokument, bevor irgendein
// Knopf den Klick sieht; das Drücken davor nähme schon den Fokus mit.
//
// Als zweiter zählt ein Tipp an derselben Stelle und jeder, den der Browser selbst so zählt (`detail` > 1). Ein einzelner
// Tipp anderswo wirkt und beendet die Pause: Wer sofort „Rückgängig“ antippt, meint es so. Tastatur und Bedienhilfe
// wirken immer.

// Etwa eine Fingerbreite.
const SAME_SPOT_PX = 48;

export function useTapPause(): () => void {
  // Wo zuletzt getippt wurde; `null` nach einem Klick ohne Antippen, dem kein zweiter Tipp folgt.
  const lastTapRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const endRef = useRef<(() => void) | null>(null);

  // In der Fangphase am Dokument, damit der Klick, der die Pause auslöst, schon bekannt ist.
  useEffect(() => {
    const remember = (event: MouseEvent) => {
      lastTapRef.current = isClickWithoutTap(event) ? null : { x: event.clientX, y: event.clientY };
    };
    document.addEventListener('click', remember, true);
    return () => {
      document.removeEventListener('click', remember, true);
      endRef.current?.();
    };
  }, []);

  return useCallback(() => {
    endRef.current?.();
    const tap = lastTapRef.current;
    if (tap === null) return;
    const swallow = (event: MouseEvent) => {
      if (event.type === 'click' && isClickWithoutTap(event)) return;
      const away = Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > SAME_SPOT_PX;
      if (away && event.detail <= 1) {
        end();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('mousedown', swallow, true);
    document.addEventListener('click', swallow, true);
    const end = () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', swallow, true);
      document.removeEventListener('click', swallow, true);
      endRef.current = null;
    };
    const timer = setTimeout(end, TAP_CLICK_GRACE_MS);
    endRef.current = end;
  }, []);
}
