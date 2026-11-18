import { useCallback, useEffect, useState, type RefObject } from 'react';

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
  // `toast`: auch als Meldung unten (nur bei Erfolg).
  const announce = useCallback((text: string, toast = false) => {
    setSaid((current) => ({ id: (current?.id ?? 0) + 1, text }));
    if (toast) setToast((current) => ({ id: (current?.id ?? 0) + 1, text }));
  }, []);
  const toastDone = useCallback((id: number) => {
    setToast((current) => (current?.id === id ? null : current));
  }, []);
  return { said, toast, announce, toastDone };
}

// Fokus ausdrücklich anfordern: Wer weiß, wohin der Fokus soll, sagt es mit dem Schlüssel des Ziels
// (`data-focus-key`). Gesetzt wird er nach dem nächsten Zeichnen, wenn das Ziel im neuen Stand dasteht — unabhängig
// davon, ob das Zeichnen vor oder nach der Anforderung lief.
export function useFocusRequest(root: RefObject<HTMLElement | null>) {
  const [request, setRequest] = useState<{ readonly key: string; readonly seq: number } | null>(
    null,
  );
  useEffect(() => {
    if (request === null) return;
    root.current
      ?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(request.key)}"]`)
      ?.focus();
  }, [request, root]);
  return useCallback((key: string) => {
    setRequest((current) => ({ key, seq: (current?.seq ?? 0) + 1 }));
  }, []);
}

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
