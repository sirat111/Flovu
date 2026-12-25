import { useEffect, useRef } from 'react';
import { pathForView, type ShellView } from '../view-url';
// Nur der Zufallsgenerator einer UUID; die Kennung ist nie die ID einer Eingabe.
import { newDraftId as newEntryKey } from './order-draft';

// Verlaufseintrag eines offenen Blatts auf „Neue Bestellung“ (Positionsblatt, Rückfrage vor dem
// Anlegen, Rückfrage vor dem Verwerfen) oder in der Übersicht (Blatt eines Rückrufs). Auf dem Android-Tablet ist die Zurück-Taste bzw. -Geste der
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
//   erst, wenn der Rücksprung angekommen ist — und nur, wenn die Adresse dann noch die seiner Ansicht ist. Ein
//   `pushState` dazwischen bräche den Rücksprung je nach Browser ab oder ließe ihn auf dem alten Eintrag
//   landen; beides hinterließe einen verwaisten Eintrag.
// - Steht beim Einhängen ein fremder Blatt-Eintrag oben (Neuladen, Zurück auf einen alten Eintrag),
//   gehört er zu keinem offenen Blatt und wird neutralisiert.
//
// - Sagt `keep`, dass das Blatt gerade bleiben muss, wird `onPopClose` nicht gerufen und der Eintrag im selben Zug
//   neu angelegt: Auch ein zweites schnelles Zurück verlässt dann nur ihn. Gemeldet wird das (`signalHeldBack`).
// - Derselbe Merker gilt für den festgehaltenen Eintrag des Pflicht-Hinweises (`useHeldEntry`) und für die Blätter des
//   Inhaber-Bereichs (`owner/owner-sheet-history.ts`).
//
// Bekannte Grenzen: Wechselt die Hülle die Ansicht, während der Rücksprung eines Knopf-Schließens noch
// unterwegs ist (wenige Millisekunden), kann er `/neu` zurückholen. Kommt das erwartete `popstate` nie
// an, bekommt ein danach geöffnetes Blatt keinen Eintrag (Zurück verlässt dann `/neu`). Chrome überspringt
// beim Zurück womöglich Einträge, die ohne Nutzeraktivierung angelegt wurden — am Android-Tablet mit Chrome
// unauffällig (alle drei Blätter per Zurück geschlossen, kein Eintrag übersprungen). War
// ein Zurück des Nutzers schon vor dem eigenen `back()` eingereiht, gilt sein `popstate` als das
// übergangene, und das des eigenen Rücksprungs wird danach wie ein Zurück des Nutzers behandelt (ohne
// offenes Blatt folgenlos). Erkennt `backInFlight` einen ersetzten Ausgangseintrag, gibt es den Merker frei, bevor das
// `popstate` des Rücksprungs kommt: Ein Schritt, der schon über `whenSettled` darauf wartete, wartet dann bis zum
// nächsten eigenen Rücksprung oder bis zu seiner Absage. In der Übersicht heißt das: Ein wartendes Schließen des
// Detailblatts oder ein wartendes Öffnen einer Bestellung bleibt dann aus, bis der nächste eigene Rücksprung ankommt.
// Ein Zurück des Nutzers, während ein Schließen der Übersicht auf den eigenen Rücksprung wartet (wenige Millisekunden),
// wird übergangen oder zählt zusammen mit dem Schließen doppelt. Geht der Pflicht-Hinweis auf, während ein eigener
// Rücksprung unterwegs ist, entsteht sein Eintrag erst danach (wenige Millisekunden); ein Zurück in diesem Fenster
// schließt das Detailblatt statt nur den Hinweis.

const SHEET_ENTRY = 'fluvoSheet';

function sheetKeyOf(state: unknown): string | null {
  if (typeof state !== 'object' || state === null || !(SHEET_ENTRY in state)) return null;
  const key: unknown = Reflect.get(state, SHEET_ENTRY);
  return typeof key === 'string' ? key : null;
}

// Ob ein `popstate` die Ankunft eines eigenen Rücksprungs ist (und kein Zurück des Nutzers).
export function isOwnStepBack(event: Event): boolean {
  return event === skippedEvent;
}

// Ob ein Eintrag im Verlauf der eines Blatts dieser Seite ist (für die Hülle: eine neue Adresse ersetzt
// ihn).
export function isNewOrderSheetEntry(state: unknown): boolean {
  return sheetKeyOf(state) !== null;
}

// Ein eigener Rücksprung ist unterwegs; sein `popstate` schließt nichts. Der Empfänger des Moduls hängt
// vor jedem Empfänger einer Seite und vermerkt, welches Ereignis der Rücksprung war.
let backPending = false;
// Marke des Eintrags, von dem der Rücksprung ausging; solange er oben steht, ist er unterwegs. Eine eigene Marke statt
// der Blatt-Kennung: Auch ein Eintrag ohne Kennung (etwa das Grund-Blatt), den jemand ersetzt, fällt so auf.
const BACK_FROM = 'sheetBackFrom';
let pendingFrom: string | null = null;
let skippedEvent: Event | null = null;

// Nur für Tests: Ein Test, der mitten in einem eigenen Rücksprung endet, ließe den Merker für den nächsten stehen.
export function resetSheetHistoryState(): void {
  backPending = false;
  pendingFrom = null;
  skippedEvent = null;
}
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
function backFromOf(state: unknown): string | null {
  if (typeof state !== 'object' || state === null || !(BACK_FROM in state)) return null;
  const key: unknown = Reflect.get(state, BACK_FROM);
  return typeof key === 'string' ? key : null;
}

function backInFlight(): boolean {
  if (backPending && backFromOf(window.history.state) !== pendingFrom) {
    backPending = false;
    pendingFrom = null;
  }
  return backPending;
}

// Verlässt den Eintrag eines Blatts, solange er noch oben steht.
export function stepBackFrom(key: string): void {
  if (sheetKeyOf(window.history.state) !== key) return;
  stepBackShared();
}

// Ein Schritt zurück, den auch andere Ansichten über den gemeinsamen Merker gehen (etwa das Grund-Blatt der Übersicht,
// dessen Eintrag kein Blatt-Eintrag ist): Ein Pflicht-Hinweis, der im selben Zug aufgeht, legt seinen Eintrag erst an,
// wenn der Schritt angekommen ist.
export function stepBackShared(delta = -1): void {
  const state: unknown = window.history.state;
  const mark = newEntryKey();
  // Die Marke kommt zum Zustand des Eintrags dazu; was andere Ansichten darin lesen, bleibt.
  window.history.replaceState(
    typeof state === 'object' && state !== null
      ? { ...state, [BACK_FROM]: mark }
      : { [BACK_FROM]: mark },
    '',
  );
  backPending = true;
  pendingFrom = mark;
  if (delta === -1) window.history.back();
  else window.history.go(delta);
}

// Führt einen Verlaufsschritt einer anderen Ansicht aus, aber erst, wenn ein eigener Rücksprung angekommen ist: Ein
// `pushState` oder `go()` dazwischen bräche ihn je nach Browser ab oder ließe einen Eintrag verwaist stehen. Die Rückgabe:
// `null`, wenn er sofort lief; sonst eine Absage, solange er noch wartet.
export function whenSettled(run: () => void): (() => void) | null {
  if (!backInFlight()) {
    run();
    return null;
  }
  const onPopState = (event: PopStateEvent) => {
    // Begann inzwischen ein weiterer eigener Rücksprung (etwa ein wartendes Schließen), wartet der Schritt auch auf ihn.
    // Kommt ein `popstate`, ohne dass noch ein eigener Rücksprung unterwegs ist, wurde auf den erwarteten nicht mehr
    // gewartet (sein Ausgangseintrag wurde ersetzt): Der Schritt läuft dann jetzt, statt für immer zu warten.
    if (backPending) return;
    window.removeEventListener('popstate', onPopState);
    run();
  };
  window.addEventListener('popstate', onPopState);
  return () => window.removeEventListener('popstate', onPopState);
}

// Legt einen Eintrag einer anderen Ansicht an (etwa das Grund-Blatt der Übersicht), sobald ein eigener Rücksprung
// angekommen ist (`whenSettled`): Löst etwa das Grund-Blatt im selben Zug den Pflicht-Hinweis ab, geht dessen Eintrag
// gerade zurück. `onPushed` meldet einen später angelegten Eintrag.
export function pushWhenSettled(state: unknown, onPushed: () => void): (() => void) | null {
  let later = false;
  const cancel = whenSettled(() => {
    window.history.pushState(state, '');
    if (later) onPushed();
  });
  later = true;
  return cancel;
}

// Steht beim Einhängen ein fremder Blatt-Eintrag oben, gehört er zu keinem offenen Blatt.
function neutraliseForeignEntry(own: string | null): void {
  const top = sheetKeyOf(window.history.state);
  if (!backInFlight() && top !== null && top !== own) window.history.replaceState(null, '');
}

// Der Eintrag eines Pflicht-Hinweises liegt immer über dem Eintrag seiner Seite (Detailblatt mit `?order=`). Steht nach
// einem Neuladen ein fremder oben, führt ein Schritt zurück auf den der Seite. Ersetzen ließe zwei Einträge desselben
// Blatts stehen, und nach „Schließen“ öffnete die Zurück-Taste es wieder.
export function leaveForeignEntry(): void {
  if (!backInFlight() && sheetKeyOf(window.history.state) !== null) stepBackShared();
}

// `page`: Zustand der Seite darunter, wenn sie ihn auch auf dem Eintrag des Blatts braucht (Inhaber-Bereich: Marke der
// Sitzung, damit ein Neuladen dort bleibt).
export function pushSheetEntry(page: Readonly<Record<string, string>> = {}): string {
  const key = newEntryKey();
  window.history.pushState({ ...page, [SHEET_ENTRY]: key }, '');
  return key;
}

export function useSheetHistory(
  open: boolean,
  onPopClose: () => void,
  keep: () => boolean = () => false,
  // Ansicht, zu der das Blatt gehört: Nur dort entsteht ein Eintrag, der auf einen Rücksprung wartete.
  page: ShellView = 'new',
): void {
  // Kennung des eigenen Eintrags, solange er besteht.
  const entryRef = useRef<string | null>(null);
  const openRef = useRef(open);
  const onPopCloseRef = useRef(onPopClose);
  const keepRef = useRef(keep);
  useEffect(() => {
    onPopCloseRef.current = onPopClose;
    keepRef.current = keep;
  });

  useEffect(() => {
    openRef.current = open;
    const key = entryRef.current;
    if (open && key === null) {
      if (!backInFlight()) entryRef.current = pushSheetEntry();
    } else if (!open && key !== null) {
      entryRef.current = null;
      stepBackFrom(key);
    }
  }, [open]);

  useEffect(() => {
    neutraliseForeignEntry(entryRef.current);
    const onPopState = (event: PopStateEvent) => {
      if (event === skippedEvent) {
        const onPage = window.location.pathname === pathForView(page);
        if (openRef.current && entryRef.current === null && onPage)
          entryRef.current = pushSheetEntry();
        return;
      }
      const key = entryRef.current;
      if (key === null || sheetKeyOf(event.state) === key) return;
      if (keepRef.current()) {
        entryRef.current = pushSheetEntry();
        signalHeldBack();
        return;
      }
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
  }, [page]);
}

// Eine Zurück-Geste, die ein solcher Dialog abgefangen hat: Der Dialog sagt dann, was er braucht. Gemeldet von
// `useHeldEntry` und von Ansichten, die ihren Eintrag selbst halten (Ändern-Ansicht).
const heldBackSignal = new EventTarget();

export function signalHeldBack(): void {
  heldBackSignal.dispatchEvent(new Event('held'));
}

export function useHeldBackSignal(onHeld: () => void): void {
  const onHeldRef = useRef(onHeld);
  useEffect(() => {
    onHeldRef.current = onHeld;
  }, [onHeld]);
  useEffect(() => {
    const listener = () => onHeldRef.current();
    heldBackSignal.addEventListener('held', listener);
    return () => heldBackSignal.removeEventListener('held', listener);
  }, []);
}

// Eigener Eintrag, solange ein Dialog steht, der sich nicht wegwischen lässt (Pflicht-Hinweis): Die Zurück-Geste
// verlässt nur ihn, und er kommt im selben Zug wieder — auch beim zweiten Mal. Ist beim Öffnen ein Rücksprung eines
// Blatts unterwegs, entsteht er erst, wenn dieser angekommen ist; ein `pushState` dazwischen hinterließe einen
// verwaisten Eintrag. Schließt der Dialog, geht es den Schritt zurück, solange der Eintrag noch oben steht. Ein fremder
// Blatt-Eintrag beim Einhängen wird verlassen (`leaveForeignEntry`).
export function useHeldEntry(open: boolean): void {
  useEffect(() => {
    leaveForeignEntry();
  }, []);
  useEffect(() => {
    if (!open) return undefined;
    let key = backInFlight() ? null : pushSheetEntry();
    const onPopState = (event: PopStateEvent) => {
      if (event === skippedEvent) {
        key ??= pushSheetEntry();
        return;
      }
      if (key === null || sheetKeyOf(event.state) === key) return;
      window.history.pushState({ [SHEET_ENTRY]: key }, '');
      signalHeldBack();
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      if (key !== null) stepBackFrom(key);
    };
  }, [open]);
}
