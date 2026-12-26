import type { OutageCause } from '../connectivity/outage-cause';
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { CallbackTicketView, DeliveryPlace } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { CallersWaiting } from '../orders/OverviewNotes';
import {
  CALLBACKS_OUTDATED_SAID,
  CallbackSection,
  CallbacksOutdatedNote,
  ResolvedCallbacks,
  type OpenTicketHandler,
} from './CallbackSection';
import { CallbackSheet } from './CallbackSheet';
import { CallbackUndo } from './CallbackUndo';
import type { CallbackTicketsView } from './use-callback-tickets';

// Was die Übersicht mit den Rückruf-Zetteln tut: welches Blatt offen ist, wohin der Fokus danach geht, „Erledigt“ mit
// „Rückgängig“. Liste und Befehl gehören der Hülle (`useCallbackTickets`), damit ein Wechsel der Ansicht nichts verliert.

export interface OverviewCallbacks {
  readonly view: CallbackTicketsView;
  // Karte und Orte für die Namen der Gerichte und die Übernahme.
  readonly ordering: NewOrderApi;
  // Öffnet eine Eingabe mit den Angaben des Zettels und wechselt die Ansicht; sonst der Grund, warum es nicht geht.
  readonly onTakeOver: (
    ticket: CallbackTicketView,
    places: readonly DeliveryPlace[] | null,
  ) => string | null;
}

export interface OverviewCallbacksOptions {
  readonly callbacks: OverviewCallbacks | undefined;
  readonly timezone: string;
  readonly offline: boolean;
  readonly outageCause: OutageCause;
  readonly contentRef: RefObject<HTMLElement | null>;
  readonly headingRef: RefObject<HTMLElement | null> | undefined;
  readonly onSessionExpired: () => void;
  readonly onOpenOrder: (id: string, orderNumber: string, trigger: HTMLElement) => void;
  // Kurzmeldung zu einem Befehl der Übersicht; sie steht an derselben Stelle wie „Rückgängig“.
  readonly toastShown: boolean;
  readonly onDismissToast: () => void;
}

interface OpenSheet {
  readonly ticket: CallbackTicketView;
  readonly trigger: HTMLElement;
}

function ticketButtonIn(root: HTMLElement | null, ticketId: string): HTMLElement | undefined {
  return [...(root?.querySelectorAll<HTMLElement>('button[data-callback-id]') ?? [])].find(
    (button) => button.dataset['callbackId'] === ticketId,
  );
}

// Ein Blatt oder eine Rückfrage der Übersicht liegt offen: Dort bleibt der Fokus.
function closeButtonOfTopSheet(): HTMLElement | null {
  const open = [
    ...document.querySelectorAll<HTMLElement>('[role="dialog"]:not([inert]):not([hidden])'),
  ].pop();
  return open?.querySelector<HTMLElement>('.sheet__close, button') ?? null;
}

// Verschwindet das Ziel des Fokus: der nächste Rückruf, sonst die nächste Sache, zuletzt die Überschrift.
function nextTargetIn(root: HTMLElement | null): HTMLElement | null {
  for (const selector of ['.rows--calls .btn', '.now button', '.row__open']) {
    const found = root?.querySelector<HTMLElement>(selector);
    if (found !== null && found !== undefined) return found;
  }
  return null;
}

function waitingOf(view: CallbackTicketsView | undefined, outdated: boolean): CallersWaiting {
  if (view === undefined) return 'no';
  if (view.openCount > 0 || view.undoTicket !== null) return 'yes';
  return view.nowMs === null || outdated ? 'unknown' : 'no';
}

// Der Zettel des offenen Blatts, wie ihn die Liste gerade nennt; `null`, wenn er dort fehlt.
function liveOf(
  view: CallbackTicketsView | undefined,
  sheet: OpenSheet | null,
): CallbackTicketView | null {
  return view?.open.find((ticket) => ticket.ticket_id === sheet?.ticket.ticket_id) ?? null;
}

function OverviewSection({
  view,
  outdatedSince,
  timezone,
  sheet,
  onOpen,
  onRowGone,
}: {
  readonly view: CallbackTicketsView;
  readonly outdatedSince: string | null;
  readonly timezone: string;
  readonly sheet: OpenSheet | null;
  readonly onOpen: OpenTicketHandler;
  readonly onRowGone: (hadFocus: boolean) => void;
}) {
  return (
    <>
      {outdatedSince === null ? null : (
        <CallbacksOutdatedNote since={outdatedSince} timezone={timezone} />
      )}
      <CallbackSection
        view={view}
        openId={sheet?.ticket.ticket_id ?? null}
        timezone={timezone}
        onOpen={onOpen}
        onRowGone={onRowGone}
      />
    </>
  );
}

// Hinter einem offenen Blatt hörte die Ansage niemand; sie kommt, sobald es zu ist.
function OutdatedSaid({
  outdated,
  covered,
}: {
  readonly outdated: boolean;
  readonly covered: boolean;
}) {
  return (
    <p className="visually-hidden" role="status">
      {outdated && !covered ? CALLBACKS_OUTDATED_SAID : null}
    </p>
  );
}

// Jemand anders hat den Zettel erledigt, dessen Zeile den Fokus hatte: Er geht an das Nächste. Mit der Tastatur rollt es
// ins Bild, sonst wäre der Fokus nicht zu sehen (WCAG 2.4.7); nach einem Tipp springt die Seite nicht weg.
function useRowFocus(
  open: CallbackTicketsView['open'] | undefined,
  focusNext: (options?: FocusOptions) => void,
): (hadFocus: boolean) => void {
  const lostRef = useRef<FocusOptions | null>(null);
  useEffect(() => {
    const lost = lostRef.current;
    lostRef.current = null;
    if (lost !== null) focusNext(lost);
  }, [open, focusNext]);
  return useCallback((hadFocus: boolean) => {
    // Die Zeile steht hier noch im Baum und hat den Fokus noch.
    const byKeyboard = document.activeElement?.matches(':focus-visible') === true;
    if (hadFocus) lostRef.current = { preventScroll: !byKeyboard };
  }, []);
}

// `null` statt eines leeren Elements: Daran erkennt der Fuß, ob er überhaupt etwas zu zeigen hat.
function resolvedOf(view: CallbackTicketsView | undefined, timezone: string): ReactNode {
  if (view === undefined || view.nowMs === null || view.resolved.length === 0) return null;
  return <ResolvedCallbacks resolved={view.resolved} nowMs={view.nowMs} timezone={timezone} />;
}

export function useOverviewCallbacks({
  callbacks,
  timezone,
  offline,
  outageCause,
  contentRef,
  headingRef,
  onSessionExpired,
  onOpenOrder,
  toastShown,
  onDismissToast,
}: OverviewCallbacksOptions) {
  const view = callbacks?.view;
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const focusNext = useCallback(
    (options?: FocusOptions) => {
      (nextTargetIn(contentRef.current) ?? headingRef?.current)?.focus(options);
    },
    [contentRef, headingRef],
  );

  const openSheet = (ticket: CallbackTicketView, trigger: HTMLElement) => {
    // Im Blatt wäre „Rückgängig“ nicht zu erreichen; wer den nächsten Zettel öffnet, hat sich entschieden.
    view?.commit();
    view?.markOpened(ticket.ticket_id);
    setSheet({ ticket, trigger });
  };
  const closeSheet = useCallback(() => setSheet(null), []);

  // Nach dem Schließen zurück auf die Zeile; fehlt sie, auf das Nächste. Nach „Erledigt“ hat „Rückgängig“ den Fokus.
  const shownRef = useRef<OpenSheet | null>(sheet);
  const resolvedRef = useRef(false);
  useEffect(() => {
    const before = shownRef.current;
    shownRef.current = sheet;
    if (before === null || sheet !== null) return;
    if (resolvedRef.current) {
      resolvedRef.current = false;
      return;
    }
    if (before.trigger.isConnected) before.trigger.focus();
    else focusNext();
  }, [sheet, focusNext]);

  // Die Meldung mit „Rückgängig“ geht. Stand der Fokus auf ihr, braucht er einen Platz: nach „Rückgängig“ die Zeile,
  // sonst das Nächste; in einem offenen Blatt bleibt er dort.
  const undoId = view?.undoTicket?.ticket_id ?? null;
  const lostFocusRef = useRef(false);
  const reopenedRef = useRef<string | null>(null);
  const [undone, setUndone] = useState(0);
  useEffect(() => {
    const lost = lostFocusRef.current;
    const reopened = reopenedRef.current;
    lostFocusRef.current = false;
    reopenedRef.current = null;
    if (undoId !== null || !lost) return;
    const inSheet = closeButtonOfTopSheet();
    const row = reopened === null ? undefined : ticketButtonIn(contentRef.current, reopened);
    if (inSheet !== null) inSheet.focus();
    else if (row !== undefined) row.focus();
    // Wer inzwischen weitergerollt ist, dem springt die Seite nicht weg.
    else focusNext({ preventScroll: true });
  }, [undoId, contentRef, focusNext]);

  const onRowGone = useRowFocus(view?.open, focusNext);

  // Eine Meldung zur Zeit: Kommt eine zu einem Befehl der Übersicht, ist „Rückgängig“ vorbei.
  const commit = view?.commit;
  useEffect(() => {
    if (toastShown) commit?.();
  }, [toastShown, commit]);

  const live = liveOf(view, sheet);
  const layers =
    callbacks === undefined || view === undefined ? null : (
      <>
        {sheet !== null && view.nowMs !== null ? (
          <CallbackSheet
            ticket={live ?? sheet.ticket}
            gone={live === null && view.hasLeft(sheet.ticket)}
            nowMs={view.nowMs}
            timezone={timezone}
            offline={offline}
            outageCause={outageCause}
            ordering={callbacks.ordering}
            onClose={closeSheet}
            onSessionExpired={onSessionExpired}
            onResolve={() => {
              onDismissToast();
              resolvedRef.current = true;
              view.resolve(live ?? sheet.ticket);
              closeSheet();
            }}
            onShowOrder={(order) => {
              // Erst ist dieses Blatt zu und der Fokus wieder in der Liste, dann öffnet das der Bestellung.
              flushSync(closeSheet);
              onOpenOrder(order.order_id, order.order_number, sheet.trigger);
            }}
            onTakeOver={(places) => callbacks.onTakeOver(live ?? sheet.ticket, places)}
          />
        ) : null}
        {undoId !== null ? (
          <CallbackUndo
            key={undoId}
            onUndo={() => {
              reopenedRef.current = undoId;
              setUndone((count) => count + 1);
              view.undo();
            }}
            onExpired={view.commit}
            onGone={(hadFocus) => {
              lostFocusRef.current = hadFocus;
            }}
          />
        ) : null}
      </>
    );

  // Im Ausfall sagt schon der Hinweis der Hülle, dass nichts aktuell ist.
  const outdatedSince = offline ? null : (view?.unknownSince ?? null);
  return {
    open: sheet !== null,
    // Wie oft jemand „Rückgängig“ angetippt hat; geht die Meldung von selbst, zählt das nicht.
    undone,
    waiting: waitingOf(view, outdatedSince !== null),
    section: view && (
      <OverviewSection
        view={view}
        outdatedSince={outdatedSince}
        timezone={timezone}
        sheet={sheet}
        onOpen={openSheet}
        onRowGone={onRowGone}
      />
    ),
    resolved: resolvedOf(view, timezone),
    layers: (
      <>
        {layers}
        <OutdatedSaid outdated={outdatedSince !== null} covered={sheet !== null} />
      </>
    ),
  };
}
