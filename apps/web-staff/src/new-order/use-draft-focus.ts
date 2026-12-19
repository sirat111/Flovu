import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import {
  addressFieldOfPath,
  isLineError,
  isPlaceError,
  type AddressErrorField,
  type CustomerField,
  type DraftStep,
  type DraftWhen,
  type OrderDraft,
  type PreorderField,
} from './order-draft';
import { FIELD_OF_PATH, positionOfPath } from './rejection-paths';
import { focusInOwnArea, stopKeepingInView } from './reveal-line';
import type { OrderPreviewState } from './use-order-preview';
import { isAddressGap, type MissingField } from './create-block';

// Fokus-Steuerung der Seite „Neue Bestellung“: die Elemente, die einen Fokus bekommen, und die Effekte,
// die ihn setzen. Ein Handgriff meldet nur ein Ziel an (`requestFocus`); gesetzt wird es nach dem
// nächsten Zeichnen, wenn das Ziel steht. Jeder Effekt ist ein eigener Hook, weil seine Stelle unter den
// Effekten der Seite das Verhalten trägt: die Seite ruft ihn genau dort auf, wo er laufen muss.

// Wohin der Fokus nach dem nächsten Zeichnen geht: Mengenwahl einer Zeile, die Überschrift des
// Zettels, ein Kundenfeld, ein Feld der Lieferadresse, das Suchfeld, „Bestellung anlegen“, „Erneut
// versuchen“, „Eingabe verwerfen“, die Überschrift des Schritts „Kunde“ oder ein Schritt-Reiter.
export type FocusTarget =
  | { readonly line: string }
  | { readonly edit: string }
  | { readonly category: string }
  | { readonly field: CustomerField }
  | { readonly address: AddressErrorField }
  | { readonly preorder: PreorderField }
  | { readonly tab: DraftStep }
  // „Kombi lösen“ einer gewählten Kombi (Kennung der Kombi) oder „Wählen“ eines Vorschlags (Schlüssel aus
  // `suggestionRowsOf`).
  | { readonly combo: string; readonly button: 'release' | 'pick' }
  | 'search'
  | 'ticket'
  // Summen-Knopf „Gesamtpreis ändern“ (sonst die Überschrift des Zettels).
  | 'sum'
  | 'create'
  | 'retry'
  | 'discard'
  | 'step'
  // „Ja, merken“ unter „Adresse merken?“.
  | 'remember';

// Die Fokusziele der Seite als Refs zum Binden im JSX. `searchFieldRef`: das Suchfeld der Hülle (nach
// „+ Neue Bestellung“ setzt sie den Fokus hinein); ohne sie ein eigenes.
export function useDraftFocusRefs(searchFieldRef: RefObject<HTMLInputElement | null> | undefined) {
  const menuHeadingRef = useRef<HTMLHeadingElement>(null);
  const ticketHeadingRef = useRef<HTMLHeadingElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const discardRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const tabRefs = useRef<Partial<Record<DraftStep, HTMLButtonElement | null>>>({});
  const phoneRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const streetRef = useRef<HTMLInputElement>(null);
  const houseNumberRef = useRef<HTMLInputElement>(null);
  const floorRef = useRef<HTMLInputElement>(null);
  const placeRef = useRef<HTMLSelectElement>(null);
  const placeReadOnlyRef = useRef<HTMLInputElement>(null);
  const preorderDateRef = useRef<HTMLInputElement>(null);
  const preorderClockRef = useRef<HTMLInputElement>(null);
  const rememberRef = useRef<HTMLButtonElement>(null);
  const pendingFocusRef = useRef<FocusTarget | null>(null);
  // Nach der Ablehnung einer Position: die neue Vorschau nennt sie, dann geht der Fokus dorthin.
  const awaitLineFocusRef = useRef(false);
  const ownSearchInputRef = useRef<HTMLInputElement>(null);
  return {
    menuHeadingRef,
    ticketHeadingRef,
    rootRef,
    createRef,
    retryRef,
    discardRef,
    nameRef,
    stepHeadingRef,
    tabRefs,
    phoneRef,
    noteRef,
    streetRef,
    houseNumberRef,
    floorRef,
    placeRef,
    placeReadOnlyRef,
    preorderDateRef,
    preorderClockRef,
    rememberRef,
    searchInputRef: searchFieldRef ?? ownSearchInputRef,
    pendingFocusRef,
    awaitLineFocusRef,
    requestFocus: (target: FocusTarget) => {
      pendingFocusRef.current = target;
    },
  };
}

export type DraftFocus = ReturnType<typeof useDraftFocusRefs>;

// Fokus nach dem Ausgang des Anlegens: eine sichere Ablehnung führt zum Feld oder zur Position,
// ein unklarer Ausgang zu „Erneut versuchen“. Abgeleitet aus dem Entwurf, gleich welche Seite
// gesendet hat; nur wenn sich der Stand ändert, während diese Seite eingehängt ist — was beim
// Einhängen schon da war, gilt als gesehen (nach einem Wechsel der Ansicht behält die Hülle den
// Fokus auf der Überschrift).
export function useFocusAfterOutcome(
  focus: DraftFocus,
  outcomeKey: string | null,
  draft: OrderDraft,
  when: DraftWhen,
): void {
  const { pendingFocusRef, awaitLineFocusRef } = focus;
  const seenOutcomeRef = useRef(outcomeKey);
  // Im Layout-Effekt wie `useFocusDispatcher`, das danach läuft und das Ziel im selben Zeichnen setzt.
  useLayoutEffect(() => {
    if (outcomeKey === seenOutcomeRef.current) return;
    seenOutcomeRef.current = outcomeKey;
    const { submission } = draft;
    if (submission.kind === 'locked') {
      pendingFocusRef.current = 'retry';
      return;
    }
    if (submission.kind !== 'editing' || submission.rejection === null) return;
    const { error, paths } = submission.rejection;
    const path = paths[0];
    const field = path === undefined ? undefined : FIELD_OF_PATH.get(path);
    const addressField = path === undefined ? undefined : addressFieldOfPath(path);
    const position = path === undefined ? null : positionOfPath(path);
    const line = position === null ? undefined : draft.lines[position];
    if (field !== undefined) pendingFocusRef.current = { field };
    else if (addressField !== undefined) pendingFocusRef.current = { address: addressField };
    else if (line !== undefined) pendingFocusRef.current = { line: line.lineId };
    else if (isLineError(error)) {
      // Die Antwort nennt die Position nicht; die neue Vorschau tut es.
      pendingFocusRef.current = 'ticket';
      awaitLineFocusRef.current = true;
    } else if (isPlaceError(error)) {
      pendingFocusRef.current = { address: 'place' };
    } else if (error === 'requested_time_past' || (error === 'closed' && when === 'preorder')) {
      pendingFocusRef.current = { preorder: 'clock' };
    } else if (error === 'below_minimum_order') {
      // Wie „Artikel ergänzen“: in den Schritt „Artikel“ (setzt der Entwurf), Fokus ins Suchfeld.
      pendingFocusRef.current = 'search';
    } else pendingFocusRef.current = 'create';
    // Nur bei einem neuen Stand; der Entwurf dazu ist der dieser Kennung.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outcomeKey]);
}

type FocusElement = HTMLElement | null | undefined;

// Element zu einem festen Ziel. Ohne Summen-Knopf die Überschrift des Zettels.
function namedElementOf(target: Extract<FocusTarget, string>, focus: DraftFocus): FocusElement {
  switch (target) {
    case 'ticket':
      return focus.ticketHeadingRef.current;
    case 'sum':
      return (
        focus.rootRef.current?.querySelector<HTMLElement>('[data-sum-tap]') ??
        focus.ticketHeadingRef.current
      );
    case 'create':
      return focus.createRef.current;
    case 'retry':
      return focus.retryRef.current;
    case 'discard':
      return focus.discardRef.current;
    case 'step':
      return focus.stepHeadingRef.current;
    case 'search':
      return focus.searchInputRef.current;
    case 'remember':
      return focus.rememberRef.current;
  }
}

// Feld der Lieferadresse; der Ort ist eine Auswahl oder, gesperrt, ein lesbares Feld.
function addressElementOf(field: AddressErrorField, focus: DraftFocus): FocusElement {
  if (field === 'place') return focus.placeRef.current ?? focus.placeReadOnlyRef.current;
  if (field === 'street') return focus.streetRef.current;
  if (field === 'houseNumber') return focus.houseNumberRef.current;
  return focus.floorRef.current;
}

// Element zu einem Ziel mit Schlüssel. Fehlt eine Position oder ihr Knopf, die Überschrift des Zettels.
function keyedElementOf(target: Exclude<FocusTarget, string>, focus: DraftFocus): FocusElement {
  const root = focus.rootRef.current;
  if ('preorder' in target) {
    return (target.preorder === 'date' ? focus.preorderDateRef : focus.preorderClockRef).current;
  }
  if ('address' in target) return addressElementOf(target.address, focus);
  if ('edit' in target) {
    return (
      root?.querySelector<HTMLElement>(`[data-edit-line-id="${CSS.escape(target.edit)}"]`) ??
      focus.ticketHeadingRef.current
    );
  }
  if ('category' in target) {
    return root?.querySelector<HTMLElement>(`[data-category-id="${CSS.escape(target.category)}"]`);
  }
  if ('tab' in target) return focus.tabRefs.current[target.tab];
  if ('combo' in target) {
    return (
      root?.querySelector<HTMLElement>(
        `[data-combo-${target.button}="${CSS.escape(target.combo)}"]`,
      ) ?? focus.ticketHeadingRef.current
    );
  }
  if ('field' in target) {
    if (target.field === 'name') return focus.nameRef.current;
    return target.field === 'phone' ? focus.phoneRef.current : focus.noteRef.current;
  }
  return lineElementOf(root, target.line) ?? focus.ticketHeadingRef.current;
}

// Die Mengenwahl einer Position; ein Teil einer Kombi hat keine, dann sein Knopf „Extras und Notiz“.
function lineElementOf(root: HTMLElement | null | undefined, lineId: string): HTMLElement | null {
  const id = CSS.escape(lineId);
  return (
    root?.querySelector<HTMLElement>(`[data-line-id="${id}"]`) ??
    root?.querySelector<HTMLElement>(`[data-edit-line-id="${id}"]`) ??
    null
  );
}

// Ob ein Fokusziel unter einem inerten Bereich liegt (offenes Blatt): `focus()` bliebe dort ohne Wirkung. Erkannt wird
// nur das Attribut `inert`, mit dem die Seiten ihre Blätter abdecken.
export function isCovered(element: Element | null | undefined): boolean {
  return element instanceof HTMLElement && element.closest('[inert]') !== null;
}

// Setzt das angemeldete Ziel nach jedem Zeichnen, also erst, wenn es steht — etwa nach dem Entfernen die
// neue Zeilenliste. Ein Ziel unter einem inerten Bereich steht noch nicht: Es bleibt angemeldet, bis das Blatt
// der Seite darüber zu ist (alle Ziele liegen unter ihrem `.order`, nicht im Kopf der Hülle). Sonst ginge es
// verloren, wenn die Zurück-Geste das Ziel anmeldet, während noch Effekte eines älteren Zeichnens mit offenem
// Blatt ausstehen.
//
// Im Layout-Effekt: Ein `useEffect` eines früheren Zeichnens kann beim Tipp noch ausstehen. Er liefe vor dem neuen
// Zeichnen und verbrauchte ein Ziel, das erst durch den Tipp entsteht.
export function useFocusDispatcher(focus: DraftFocus): void {
  const { pendingFocusRef } = focus;
  useLayoutEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    const element =
      typeof target === 'string' ? namedElementOf(target, focus) : keyedElementOf(target, focus);
    if (isCovered(element)) return;
    pendingFocusRef.current = null;
    const root = focus.rootRef.current;
    if (inTicket(target) && element instanceof HTMLElement && root !== null) {
      focusInOwnArea(element, root, 'combo' in target ? element.closest('.cart__combo') : null);
      return;
    }
    element?.focus();
  });
  useEffect(() => stopKeepingInView, []);
}

// Ziele im Zettel: Sie sollen im Positionsbereich ganz zu sehen sein und bleiben (`focusInOwnArea`).
function inTicket(
  target: FocusTarget,
): target is Extract<
  FocusTarget,
  { readonly combo: string } | { readonly edit: string } | { readonly line: string }
> {
  return typeof target !== 'string' && ('combo' in target || 'edit' in target || 'line' in target);
}

// Nach einer abgelehnten Position: sobald die neue Vorschau sie nennt, Fokus auf ihre Mengenwahl.
export function useLineFocusAfterPreview(
  focus: DraftFocus,
  state: OrderPreviewState,
  lines: OrderDraft['lines'],
): void {
  const { awaitLineFocusRef, rootRef } = focus;
  useEffect(() => {
    if (!awaitLineFocusRef.current) return;
    if (state.kind === 'pending') return;
    awaitLineFocusRef.current = false;
    if (state.kind !== 'ready') return;
    const { goods } = state.preview.quote;
    if (goods.ok) return;
    const line = lines[goods.item_index];
    const group = line === undefined ? null : lineElementOf(rootRef.current, line.lineId);
    group?.focus();
    // Die Refs bleiben für die Lebensdauer der Seite dieselben; Auslöser sind Vorschau und Zeilen.
  }, [state, lines, awaitLineFocusRef, rootRef]);
}

// Über „… öffnen“ der Hülle geöffnet (`focusNotice`): Fokus auf den Hinweis im Zettel statt auf die
// Hauptüberschrift; danach meldet die Seite es der Hülle.
export function useNoticeFocus(
  focus: DraftFocus,
  focusNotice: boolean,
  onNoticeFocused: (() => void) | undefined,
): void {
  const { rootRef, createRef } = focus;
  const onNoticeFocusedRef = useRef(onNoticeFocused);
  useEffect(() => {
    onNoticeFocusedRef.current = onNoticeFocused;
  }, [onNoticeFocused]);
  useEffect(() => {
    if (!focusNotice) return;
    const root = rootRef.current;
    const target =
      // Bei einer Sperre zuerst ihr Titel: er nennt den Grund, den „Erneut versuchen“ allein nicht sagt.
      root?.querySelector<HTMLElement>('.ticket__alert [tabindex="-1"]') ??
      root?.querySelector<HTMLElement>('.ticket__alert button') ??
      root?.querySelector<HTMLElement>('.ticket__notice [tabindex="-1"]') ??
      createRef.current;
    target?.focus();
    onNoticeFocusedRef.current?.();
    // Die Refs bleiben für die Lebensdauer der Seite dieselben; Auslöser ist allein `focusNotice`.
  }, [focusNotice, rootRef, createRef]);
}

// Zuletzt fokussiertes Element der Seite: verschwindet es beim Wechsel der Verbindung (ein Knopf zum
// Neuladen, der offline nicht hilft), geht der Fokus auf einen bleibenden Nachbarn statt ins Leere.
// Geht der Fokus woandershin oder ins Leere, während das Element noch steht (Tipp daneben), ist es kein
// Ziel mehr; ebenso nach einer Behandlung — so holt kein veraltetes Ziel den Fokus zurück.
export function useRefocusAfterLoss(focus: DraftFocus, offline: boolean): void {
  const { rootRef, ticketHeadingRef, searchInputRef, placeRef, placeReadOnlyRef, menuHeadingRef } =
    focus;
  const lastFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      lastFocusRef.current =
        target instanceof HTMLElement && rootRef.current?.contains(target) === true ? target : null;
    };
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget !== null) return;
      const target = event.target;
      // Erst nach dem Ereignis entscheiden: verschwand das Element, bleibt es das Ziel für den Nachbarn.
      queueMicrotask(() => {
        if (
          target instanceof HTMLElement &&
          target.isConnected &&
          lastFocusRef.current === target
        ) {
          lastFocusRef.current = null;
        }
      });
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
    // `rootRef` stammt aus `useDraftFocusRefs` und bleibt für die Lebensdauer der Seite derselbe: der
    // Effekt läuft einmal.
  }, [rootRef]);
  useLayoutEffect(() => {
    const last = lastFocusRef.current;
    if (last === null || last.isConnected) return;
    lastFocusRef.current = null;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    switch (last.dataset['refocus']) {
      case 'ticket':
        ticketHeadingRef.current?.focus();
        return;
      case 'search':
        searchInputRef.current?.focus();
        return;
      case 'place':
        (placeRef.current ?? placeReadOnlyRef.current)?.focus();
        return;
      case 'menu':
        menuHeadingRef.current?.focus();
        return;
      default:
        return;
    }
    // Die Überschriften und der Ort sind Refs aus `useDraftFocusRefs`, beständig für die Lebensdauer
    // der Seite; das Suchfeld kann die Hülle hereinreichen. Auslöser ist der Wechsel der Verbindung.
  }, [offline, searchInputRef, ticketHeadingRef, placeRef, placeReadOnlyRef, menuHeadingRef]);
}

// Wohin „Zurück zum Ausfüllen“ führt: ins leere Feld, bei der offenen Frage „Adresse merken?“ auf „Ja, merken“.
export function fillTargetOf(field: MissingField['field']): FocusTarget {
  if (field === 'remember') return 'remember';
  return isAddressGap(field) ? { address: field } : { field };
}
