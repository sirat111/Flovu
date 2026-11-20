import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

// Ansagen, Meldung unten und Fokus der Seite „Angebote“.

// Eine Ansage. Die Nummer macht jede zu einem neuen Knoten, damit derselbe Text zweimal hintereinander auch zweimal
// angesagt wird.
export interface Said {
  readonly id: number;
  readonly text: string;
}

// Ansage und Meldung unten getrennt: Eine spätere Ansage (etwa ein Sperrgrund) ersetzt die Ansage, nimmt aber die
// Meldung nicht weg; die steht ihre Zeit und verschwindet dann von selbst.
export function useAnnouncer() {
  const [said, setSaid] = useState<Said | null>(null);
  const [toast, setToast] = useState<Said | null>(null);
  // Zählt sofort, nicht erst mit dem Zeichnen: Wer im selben Schritt fragt, bekommt die Nummer der letzten Ansage.
  const lastIdRef = useRef(0);
  // `toast`: auch als Meldung unten (nur bei Erfolg).
  const announce = useCallback((text: string, toast = false) => {
    lastIdRef.current += 1;
    setSaid({ id: lastIdRef.current, text });
    if (toast) setToast((current) => ({ id: (current?.id ?? 0) + 1, text }));
  }, []);
  const toastDone = useCallback((id: number) => {
    setToast((current) => (current?.id === id ? null : current));
  }, []);
  const lastSaidId = useCallback(() => lastIdRef.current, []);
  // Nur sichtbar, etwa der Grund eines gesperrten Knopfs, den `announce` schon ansagt.
  const notice = useCallback((text: string) => {
    setToast((current) => ({ id: (current?.id ?? 0) + 1, text }));
  }, []);
  return { said, toast, announce, notice, toastDone, lastSaidId };
}

// Fokus ausdrücklich anfordern: Wer weiß, wohin der Fokus soll, sagt es mit dem Schlüssel des Ziels
// (`data-focus-key`), bei mehreren das erste, das dasteht. Gesetzt wird er nach dem nächsten Zeichnen, wenn das Ziel
// im neuen Stand dasteht — unabhängig davon, ob das Zeichnen vor oder nach der Anforderung lief.
export function useFocusRequest(root: RefObject<HTMLElement | null>) {
  const [request, setRequest] = useState<{
    readonly keys: readonly string[];
    readonly seq: number;
  } | null>(null);
  useEffect(() => {
    if (request === null) return;
    for (const key of request.keys) {
      const target = root.current?.querySelector<HTMLElement>(
        `[data-focus-key="${CSS.escape(key)}"]`,
      );
      if (target !== null && target !== undefined) {
        target.focus();
        return;
      }
    }
  }, [request, root]);
  return useCallback((key: string | readonly string[]) => {
    const keys = typeof key === 'string' ? [key] : key;
    setRequest((current) => ({ keys, seq: (current?.seq ?? 0) + 1 }));
  }, []);
}

export type RequestFocus = ReturnType<typeof useFocusRequest>;

// Erscheint die Meldung unten, rollt der fokussierte Knopf über sie (Platz schafft owner-offers.css).
export function useKeepFocusAboveToast(
  root: RefObject<HTMLElement | null>,
  toastId: number | null,
) {
  useEffect(() => {
    if (toastId === null) return;
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || root.current?.contains(focused) !== true) return;
    // Ältere Browser und die Testumgebung kennen `scrollIntoView` nicht immer.
    if (typeof focused.scrollIntoView !== 'function') return;
    focused.scrollIntoView({ block: 'nearest' });
  }, [root, toastId]);
}
