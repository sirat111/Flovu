import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { countsWithoutTap } from './use-sheet-tap-guard';

// Ein Tipp in den Vorschlagskasten, vom Ansetzen bis zum Klick oder Abbruch. Mobiles Safari meldet einen
// Tipp als pointerdown, pointerup, mousedown, click; dazwischen kann eine Antwort die Liste neu zeichnen.
// Deshalb gilt:
// - Vom Ansetzen bis zum Klick (`holding`) wird keine neue Liste eingesetzt und der Kasten bleibt
//   stehen — auch über das Loslassen hinaus, sonst träfe der Klick, was ohne Kasten darunter liegt.
// - Ein Klick übernimmt nur die Zeile, auf der der Tipp angesetzt hat (`takesClick`). Ohne Marke nur ein
//   Klick ohne Antippen (Tastatur, Bedienhilfe): wer neben den Kasten tippt und die Liste wächst bis zum
//   Klick unter den Finger, übernähme sonst eine nie angetippte Straße.
// - Die Marke gilt nur für den laufenden Tipp: Klick, Abbruch oder `forget` löschen sie. Bleibt der Klick
//   nach dem Loslassen aus, verfällt sie nach `TAP_CLICK_GRACE_MS` — damit weder die Liste hängen bleibt
//   noch ein späterer Fokusverlust ohne Ziel als Tipp in den Kasten zählt.
// - Die Marke gehört dem Zeiger, der zuletzt im Kasten angesetzt hat (auch einem zweiten Finger: dann
//   übernimmt der Klick des ersten nichts). Nur Loslassen oder Abbruch dieses Zeigers beenden den Tipp;
//   ein fremder Zeiger, der außerhalb abhebt, lässt Liste und Marke stehen.

// Zeit vom Loslassen bis zum Klick, die ein Browser höchstens braucht; danach kommt keiner mehr.
export const TAP_CLICK_GRACE_MS = 500;

interface Press {
  // Schlüssel der Zeile unter dem Finger; `null` beim Ansetzen außerhalb einer Zeile (Link, Rand).
  readonly key: string | null;
  readonly pointerId: number;
}

export interface BoxTap {
  readonly holding: boolean;
  readonly press: (key: string | null, pointerId: number) => void;
  readonly pressedInBox: () => boolean;
  readonly takesClick: (key: string, event: MouseEvent) => boolean;
  readonly forget: () => void;
}

export function useBoxTap(): BoxTap {
  const pressRef = useRef<Press | null>(null);
  const graceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [holding, setHolding] = useState(false);

  const stopGrace = useCallback(() => {
    if (graceRef.current === null) return;
    clearTimeout(graceRef.current);
    graceRef.current = null;
  }, []);

  const forget = useCallback(() => {
    stopGrace();
    pressRef.current = null;
    setHolding(false);
  }, [stopGrace]);

  // Am Dokument in der Sprudelphase: die Handler der Zeilen haben den Klick dann schon gesehen. Auch
  // ein Loslassen außerhalb des Kastens startet die Frist bis zum Klick.
  useEffect(() => {
    const ownPointer = (event: PointerEvent) => pressRef.current?.pointerId === event.pointerId;
    const released = (event: PointerEvent) => {
      if (!ownPointer(event)) return;
      stopGrace();
      graceRef.current = setTimeout(forget, TAP_CLICK_GRACE_MS);
    };
    const cancelled = (event: PointerEvent) => {
      if (ownPointer(event)) forget();
    };
    document.addEventListener('pointerup', released);
    document.addEventListener('pointercancel', cancelled);
    // Jeder Klick beendet den Tipp, ohne Blick auf den Zeiger: eine Marke, die einen Klick überdauert,
    // hielte die Liste fest. Schlimmstenfalls verliert ein noch liegender Finger seine Marke — dann
    // übernimmt sein Klick, was unter ihm steht, wie bei einem Tipp ohne Marke.
    document.addEventListener('click', forget);
    return () => {
      document.removeEventListener('pointerup', released);
      document.removeEventListener('pointercancel', cancelled);
      document.removeEventListener('click', forget);
      stopGrace();
    };
  }, [forget, stopGrace]);

  const press = useCallback(
    (key: string | null, pointerId: number) => {
      stopGrace();
      pressRef.current = { key, pointerId };
      setHolding(true);
    },
    [stopGrace],
  );

  const pressedInBox = useCallback(() => pressRef.current !== null, []);

  // Mit Marke nur dieselbe Zeile; ohne Marke nur ein Klick ohne Antippen.
  const takesClick = useCallback((key: string, event: MouseEvent) => {
    const current = pressRef.current;
    return current === null ? countsWithoutTap(event) : current.key === key;
  }, []);

  return { holding, press, pressedInBox, takesClick, forget };
}
