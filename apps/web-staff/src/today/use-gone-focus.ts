import { useLayoutEffect, useState, type RefObject } from 'react';

// Fehlt die Bestellung, bauen Verlauf, „Ausdrucken“ und die Aktionen des Blatts ab — beim Laden, nach einem stillen
// Neuladen oder nach dem Nachdruck. Ging der Fokus mit ihnen verloren, kommt er auf die Überschrift des Blatts; ein Fokus
// anderswo bleibt, wo er ist. Der Hinweis „nicht mehr vorhanden“ kommt erst danach in den DOM: Ein
// späterer Fokuswechsel bräche seine Ansage in der Status-Region ab. Ob ein Vorleser beides getrennt bekommt, entscheidet
// der Browser. War der Pflicht-Hinweis offen, sagt dessen Region den Satz schon beim Schließen an, vor dem Fokuswechsel:
// Nur sie war dann schon erreichbar. Gibt zurück, ob der Hinweis jetzt stehen darf. `gone` wird im Blatt nie wieder falsch (ein Blatt je
// Bestellung), deshalb setzt der Hook nicht zurück.
export function useGoneFocus(gone: boolean, headingRef: RefObject<HTMLElement | null>): boolean {
  const [focusSettled, setFocusSettled] = useState(false);
  useLayoutEffect(() => {
    if (!gone) return;
    if (document.activeElement === document.body) headingRef.current?.focus();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Wo der Fokus steht, zeigt erst der DOM nach dem Abbau; der Hinweis folgt ihm genau einmal (kein Kreislauf).
    setFocusSettled(true);
  }, [gone, headingRef]);
  return gone && focusSettled;
}
