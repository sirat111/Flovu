import { useEffect, useRef } from 'react';
import { pathForView } from '../view-url';
// Nur der Zufallsgenerator einer UUID; die Kennung ist nie die ID einer Eingabe.
import { newDraftId as newEntryKey } from './order-draft';

// Verlaufseintrag eines offenen Blatts auf „Neue Bestellung“ (Positionsblatt, Rückfrage vor dem
// Anlegen, Rückfrage vor dem Verwerfen). Auf dem Android-Tablet ist die Zurück-Taste bzw. -Geste der
// natürliche Weg, ein Blatt loszuwerden: Sie soll zuerst das Blatt schließen, ohne Wirkung (nichts
// anlegen, nichts verwerfen), und erst das nächste Zurück verlässt `/neu`. Die Eingabe bleibt dabei im
// Arbeitsspeicher und steht in der Übersicht als „Offene Eingabe“ (ADR 0042).
//
// Beim Öffnen ein Eintrag ohne neue Adresse; sein Zustand trägt nur eine zufällige Kennung je Öffnung,
// nie Inhalt der Eingabe (Regel 8). Zufällig statt gezählt, damit ein Eintrag von vor einem Neuladen nie
// als der eigene gilt. Wechselt das Blatt ohne zu schließen, bleibt es bei dem einen Eintrag.
// - Zurück verlässt den eigenen Eintrag (`event.state` trägt nicht die eigene Kennung): `onPopClose`.
// - Schließen anders (Knopf, Escape, Position weg) oder Aushängen mit offenem Blatt (eine andere Eingabe
//   rückt nach): Ist der eigene Eintrag noch der aktuelle, geht es einen Schritt zurück — sonst kostete
//   das nächste Zurück einen Tipp ins Leere. Das dadurch ausgelöste `popstate` wird übergangen. Ist er
//   nicht mehr der aktuelle (die Hülle hat beim Ansichtswechsel schon eine neue Adresse an seine Stelle
//   gesetzt), bleibt der Verlauf, wie er ist.
// - Der Merker „Rücksprung unterwegs“ gilt für das ganze Modul, nicht je Seite: Auch die nachrückende
//   Seite einer anderen Eingabe muss ihn kennen. Öffnet ein Blatt, solange er steht, entsteht sein Eintrag
//   erst, wenn der Rücksprung angekommen ist — und nur, wenn die Adresse dann noch `/neu` ist. Ein
//   `pushState` dazwischen bräche den Rücksprung je nach Browser ab oder ließe ihn auf dem alten Eintrag
//   landen; beides hinterließe einen verwaisten Eintrag.
// - Steht beim Einhängen ein fremder Blatt-Eintrag oben (Neuladen, Zurück auf einen alten Eintrag),
//   gehört er zu keinem offenen Blatt und wird neutralisiert.
//
// Bekannte Grenzen: Wechselt die Hülle die Ansicht, während der Rücksprung eines Knopf-Schließens noch
// unterwegs ist (wenige Millisekunden), kann er `/neu` zurückholen. Kommt das erwartete `popstate` nie
// an, bekommt ein danach geöffnetes Blatt keinen Eintrag (Zurück verlässt dann `/neu`). Chrome überspringt
// beim Zurück womöglich Einträge, die ohne Nutzeraktivierung angelegt wurden — am Android-Tablet mit Chrome
// unauffällig (alle drei Blätter per Zurück geschlossen, kein Eintrag übersprungen). War
// ein Zurück des Nutzers schon vor dem eigenen `back()` eingereiht, gilt sein `popstate` als das
// übergangene, und das des eigenen Rücksprungs wird danach wie ein Zurück des Nutzers behandelt (ohne
// offenes Blatt folgenlos).

const SHEET_ENTRY = 'fluvoSheet';

function sheetKeyOf(state: unknown): string | null {
  if (typeof state !== 'object' || state === null || !(SHEET_ENTRY in state)) return null;
  const key: unknown = Reflect.get(state, SHEET_ENTRY);
  return typeof key === 'string' ? key : null;
}

// Ob ein Eintrag im Verlauf der eines Blatts dieser Seite ist (für die Hülle: eine neue Adresse ersetzt
// ihn).
export function isNewOrderSheetEntry(state: unknown): boolean {
  return sheetKeyOf(state) !== null;
}

// Ein eigener Rücksprung ist unterwegs; sein `popstate` schließt nichts. Der Empfänger des Moduls hängt
// vor jedem Empfänger einer Seite und vermerkt, welches Ereignis der Rücksprung war.
let backPending = false;
// Kennung des Eintrags, von dem der Rücksprung ausging; solange er oben steht, ist er unterwegs.
let pendingFrom: string | null = null;
let skippedEvent: Event | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (event) => {
    if (!backPending) return;
    backPending = false;
    pendingFrom = null;
    skippedEvent = event;
  });
}

// Steht der Ausgangseintrag nicht mehr oben, hat jemand anders den Verlauf inzwischen ersetzt; dann wird
// auf diesen Rücksprung nicht mehr gewartet.
function backInFlight(): boolean {
  if (backPending && sheetKeyOf(window.history.state) !== pendingFrom) {
    backPending = false;
    pendingFrom = null;
  }
  return backPending;
}

function stepBackFrom(key: string): void {
  if (sheetKeyOf(window.history.state) !== key) return;
  backPending = true;
  pendingFrom = key;
  window.history.back();
}

function pushEntry(): string {
  const key = newEntryKey();
  window.history.pushState({ [SHEET_ENTRY]: key }, '');
  return key;
}

export function useSheetHistory(open: boolean, onPopClose: () => void): void {
  // Kennung des eigenen Eintrags, solange er besteht.
  const entryRef = useRef<string | null>(null);
  const openRef = useRef(open);
  const onPopCloseRef = useRef(onPopClose);
  useEffect(() => {
    onPopCloseRef.current = onPopClose;
  });

  useEffect(() => {
    openRef.current = open;
    const key = entryRef.current;
    if (open && key === null) {
      if (!backInFlight()) entryRef.current = pushEntry();
    } else if (!open && key !== null) {
      entryRef.current = null;
      stepBackFrom(key);
    }
  }, [open]);

  useEffect(() => {
    const top = sheetKeyOf(window.history.state);
    if (!backInFlight() && top !== null && top !== entryRef.current) {
      window.history.replaceState(null, '');
    }
    const onPopState = (event: PopStateEvent) => {
      if (event === skippedEvent) {
        const onPage = window.location.pathname === pathForView('new');
        if (openRef.current && entryRef.current === null && onPage) entryRef.current = pushEntry();
        return;
      }
      const key = entryRef.current;
      if (key === null || sheetKeyOf(event.state) === key) return;
      entryRef.current = null;
      onPopCloseRef.current();
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      const key = entryRef.current;
      if (key === null) return;
      entryRef.current = null;
      stepBackFrom(key);
    };
  }, []);
}
