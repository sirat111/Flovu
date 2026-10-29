import { useCallback, useEffect, useRef, useState } from 'react';

// Ein Tipp in den Vorschlagskasten, vom Ansetzen bis zum Klick oder Abbruch. Mobiles Safari meldet einen
// Tipp als pointerdown, pointerup, mousedown, click; dazwischen kann eine Antwort die Liste neu zeichnen.
// Deshalb gilt:
// - Vom Ansetzen bis zum Klick (`holding`) wird keine neue Liste eingesetzt und der Kasten bleibt
//   stehen — auch über das Loslassen hinaus, sonst träfe der Klick, was ohne Kasten darunter liegt.
// - Ein Klick übernimmt nur die Zeile, auf der der Tipp angesetzt hat (`takesClick`).
// - Die Marke gilt nur für den laufenden Tipp: Klick, Abbruch oder `forget` löschen sie. Bleibt der Klick
//   nach dem Loslassen aus, verfällt sie nach `TAP_CLICK_GRACE_MS` — damit weder die Liste hängen bleibt
//   noch ein späterer Fokusverlust ohne Ziel als Tipp in den Kasten zählt.

// Zeit vom Loslassen bis zum Klick, die ein Browser höchstens braucht; danach kommt keiner mehr.
export const TAP_CLICK_GRACE_MS = 500;

interface Press {
  // Schlüssel der Zeile unter dem Finger; `null` beim Ansetzen außerhalb einer Zeile (Link, Rand).
  readonly key: string | null;
}

export interface BoxTap {
  readonly holding: boolean;
  readonly press: (key: string | null) => void;
  readonly pressedInBox: () => boolean;
  readonly takesClick: (key: string) => boolean;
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
    const released = () => {
      if (pressRef.current === null) return;
      stopGrace();
      graceRef.current = setTimeout(forget, TAP_CLICK_GRACE_MS);
    };
    document.addEventListener('pointerup', released);
    document.addEventListener('pointercancel', forget);
    document.addEventListener('click', forget);
    return () => {
      document.removeEventListener('pointerup', released);
      document.removeEventListener('pointercancel', forget);
      document.removeEventListener('click', forget);
      stopGrace();
    };
  }, [forget, stopGrace]);

  const press = useCallback(
    (key: string | null) => {
      stopGrace();
      pressRef.current = { key };
      setHolding(true);
    },
    [stopGrace],
  );

  const pressedInBox = useCallback(() => pressRef.current !== null, []);

  // Ohne Marke (etwa ein Klick ohne Zeiger) übernimmt der Klick; mit Marke nur dieselbe Zeile.
  const takesClick = useCallback((key: string) => {
    const current = pressRef.current;
    return current === null || current.key === key;
  }, []);

  return { holding, press, pressedInBox, takesClick, forget };
}
