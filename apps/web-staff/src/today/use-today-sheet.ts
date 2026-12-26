import { useEffect, useRef, useState, type RefObject } from 'react';
import { isOwnStepBack, whenSettled } from '../new-order/use-sheet-history';
import { readOrderIdFromUrl, urlWithOrder, urlWithoutOrder } from '../orders/order-url';
import { printNoteButtonsIn } from '../printing/PrintStatusNotes';
import { useTapPause } from '../use-tap-pause';
import { viewFromPath } from '../view-url';

// Welches Detailblatt auf „Heute“ offen ist, über die Adresse wie in der Übersicht: `/heute?order=<uuid>`
// (nur die ID, Regel 8). Öffnen legt einen eigenen Eintrag im Verlauf an (Zustand `{ order: <id> }`),
// damit die Zurück-Taste das Blatt schließt; ein Neuladen mit der ID öffnet es wieder. Schließen geht
// zurück, wenn der aktuelle Eintrag dieser Eintrag ist — auch nach Neuladen oder nach „Bearbeiten“ und
// Zurück —, sonst ersetzt es die Adresse; so entsteht nie ein doppeltes `/heute`. Nach dem Schließen
// steht der Fokus auf dem Knopf, der es geöffnet hat (etwa „Ansehen“ im Hinweis zum Druck); fehlt der, nach „Ansehen“
// auf dem nächsten „Ansehen“, sonst auf dem Knopf der Zeile dieser Bestellung, fehlt auch der (Filter, Suche, Liste
// lädt), auf der Hauptüberschrift — wie in der Übersicht. „Verdeckt“ geht nach oben, damit die Hülle Kopf und Leiste inert macht.

export interface SheetTarget {
  readonly id: string;
  // Aus der Zeile bekannt; beim Öffnen über die Adresse erst mit dem Detail.
  readonly orderNumber: string | null;
}

// Ob ein Eintrag im Verlauf das Blatt dieser Bestellung öffnete.
function isSheetEntry(state: unknown, id: string): boolean {
  return typeof state === 'object' && state !== null && 'order' in state && state.order === id;
}

// Der Knopf der Zeile dieser Bestellung; über `dataset` statt Selektor, damit keine ID maskiert werden
// muss.
function rowButtonOf(id: string): HTMLElement | null {
  for (const button of document.querySelectorAll<HTMLElement>('button[data-open-id]')) {
    if (button.dataset['openId'] === id) return button;
  }
  return null;
}

export function useTodaySheet(
  enabled: boolean,
  onCoverChange: ((covered: boolean) => void) | undefined,
  // Ersatzziel für den Fokus nach dem Schließen.
  fallbackFocusRef: RefObject<HTMLElement | null>,
): {
  readonly selected: SheetTarget | null;
  readonly open: (id: string, orderNumber: string, trigger?: HTMLElement) => void;
  readonly close: () => void;
} {
  const [selected, setSelected] = useState<SheetTarget | null>(() => {
    if (!enabled) return null;
    const id = readOrderIdFromUrl();
    return id === null ? null : { id, orderNumber: null };
  });
  useTapPause(selected?.id ?? '');
  // Die Bestellung, auf deren Knopf der Fokus nach dem Schließen zurückgeht.
  const returnIdRef = useRef<string | null>(selected?.id ?? null);
  // Der Knopf, der das Blatt geöffnet hat; `null` beim Öffnen über die Adresse.
  const triggerRef = useRef<HTMLElement | null>(null);
  // Stelle des auslösenden „Ansehen“ unter den Hinweisen zum Druck; -1, wenn es keines war.
  const noteIndexRef = useRef(-1);

  const open = (id: string, orderNumber: string, trigger?: HTMLElement) => {
    // Schon offen (zweiter Tipp): kein zweiter Eintrag im Verlauf.
    if (selected?.id === id) return;
    returnIdRef.current = id;
    triggerRef.current = trigger ?? null;
    noteIndexRef.current =
      trigger === undefined ? -1 : printNoteButtonsIn(document).indexOf(trigger);
    window.history.pushState({ order: id }, '', urlWithOrder(id));
    setSelected({ id, orderNumber });
  };

  // Ist ein eigener Rücksprung noch unterwegs (etwa der Eintrag des Pflicht-Hinweises nach einer Wahl), schließt das
  // Blatt erst danach: Sonst landete er auf dem Eintrag des Blatts und öffnete es wieder. Ein schon wartendes Schließen
  // bleibt.
  const closePendingRef = useRef<(() => void) | null>(null);
  useEffect(() => () => closePendingRef.current?.(), []);
  const close = () => {
    const id = selected?.id ?? null;
    setSelected(null);
    if (closePendingRef.current !== null) return;
    closePendingRef.current = whenSettled(() => {
      closePendingRef.current = null;
      if (id !== null && isSheetEntry(window.history.state, id)) window.history.back();
      else window.history.replaceState(null, '', urlWithoutOrder());
    });
  };

  // Zurück-/Vor-Taste: die Adresse bestimmt, ob und welches Blatt offen ist — nur solange sie zu „Heute“
  // gehört; führt sie in die Übersicht, baut die Hülle diese Seite ab.
  useEffect(() => {
    if (!enabled) return;
    const onPopState = (event: PopStateEvent) => {
      if (closePendingRef.current !== null && isOwnStepBack(event)) return;
      if (viewFromPath(window.location.pathname) !== 'today') return;
      const id = readOrderIdFromUrl();
      if (id === null) {
        setSelected(null);
        return;
      }
      returnIdRef.current = id;
      triggerRef.current = null;
      noteIndexRef.current = -1;
      setSelected((prev) => (prev?.id === id ? prev : { id, orderNumber: null }));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [enabled]);

  const sheetOpen = selected !== null;
  const wasOpenRef = useRef(sheetOpen);
  useEffect(() => {
    if (wasOpenRef.current && !sheetOpen) {
      const id = returnIdRef.current;
      const opener = triggerRef.current?.isConnected === true ? triggerRef.current : null;
      const notes = noteIndexRef.current < 0 ? [] : printNoteButtonsIn(document);
      const nextNote = notes[noteIndexRef.current] ?? notes[notes.length - 1] ?? null;
      triggerRef.current = null;
      noteIndexRef.current = -1;
      (
        opener ??
        nextNote ??
        (id === null ? null : rowButtonOf(id)) ??
        fallbackFocusRef.current
      )?.focus();
    }
    wasOpenRef.current = sheetOpen;
  }, [sheetOpen, fallbackFocusRef]);

  const onCoverRef = useRef(onCoverChange);
  useEffect(() => {
    onCoverRef.current = onCoverChange;
  }, [onCoverChange]);
  useEffect(() => {
    onCoverRef.current?.(sheetOpen);
  }, [sheetOpen]);
  // Verlässt die Seite die Hülle mit offenem Blatt, ist danach nichts mehr verdeckt.
  useEffect(() => () => onCoverRef.current?.(false), []);

  return { selected, open, close };
}
