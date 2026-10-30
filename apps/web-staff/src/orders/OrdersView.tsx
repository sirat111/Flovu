import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { OpenOrdersResponse } from '@fluvo/schemas';
import type { OrdersApi } from '../api/orders';
import { CancelSheet } from './CancelSheet';
import { ConfirmAdvanceDialog } from './ConfirmAdvanceDialog';
import { ackFailureOverList } from './needs-ack';
import { NowBar } from './NowBar';
import { OrderColumns } from './OrderColumns';
import { OrderDetailSheet, type SheetLayer } from './OrderDetailSheet';
import {
  DoneFoot,
  LoadFailure,
  LoadingState,
  OverviewNotices,
  sheetAckNotice,
  staleListTitle,
  StaleListNote,
  type LoadFailureKind,
} from './OverviewNotes';
import { Toast } from './Toast';
import type { ListPhase } from './use-command-focus';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { useOrderCommands } from './use-order-commands';
import { readOrderIdFromUrl, urlWithOrder, urlWithoutOrder } from './order-url';

// Übersicht: offene Bestellungen in Spalten, darunter der Fuß „Erledigt heute: N“ (Prototyp
// annahme-uebersicht; die erledigten Bestellungen selbst zeigt die Seite „Heute“). Lädt beim Öffnen, auf
// Knopfdruck und wenn die Seite wieder sichtbar wird — nie, solange schon ein Abruf läuft, und ohne
// Dauer-Polling. Die erledigte Liste wird daneben nur für die Zahl im Fuß abgerufen; scheitert sie,
// fehlt nur die Zahl, die Übersicht bleibt.
//
// Die Befehle (Beenden, Stornieren, Quittieren) führt `useOrderCommands`. Ihre Ebenen (Rückfrage,
// Grund-Blatt) liegen über Liste und Blatt; alles darunter ist inert, die Hülle erfährt es über
// `onCoverChange`. Zeitzone und heutiger Geschäftstag kommen aus der Sitzung, nicht aus der Uhr des
// Geräts. Eine Zeile öffnet das Detail-Blatt; die Adresse trägt dann nur die Bestell-ID
// (`?order=<uuid>`), damit die Zurück-Taste das Blatt schließt.

type ViewState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly failure: LoadFailureKind }
  | {
      readonly kind: 'ready';
      readonly list: OpenOrdersResponse;
      readonly reloading: boolean;
      // Ansage der Hinweise nach einem Neuladen; `announceId` macht eine gleiche Ansage erneut hörbar.
      readonly announcement: string | null;
      readonly announceId: number;
      // Uhrzeit des Geräts beim letzten gelungenen Laden, für „Stand von“.
      readonly loadedAt: Date;
      // Letztes gescheitertes Neuladen seit dem letzten gelungenen; die Liste bleibt dabei stehen
      // (ADR 0013: im Ausfall wird mit dem letzten Stand auf Papier weitergearbeitet). `failureSeq`
      // zählt, damit jeder Fehlschlag wieder hörbar wird.
      readonly reloadFailure: LoadFailureKind | null;
      readonly failureSeq: number;
    };

type ViewAction =
  | { readonly type: 'reload' }
  | {
      readonly type: 'loaded';
      readonly list: OpenOrdersResponse;
      readonly announce: boolean;
      readonly at: Date;
    }
  | { readonly type: 'failed'; readonly failure: LoadFailureKind };

function reducer(state: ViewState, action: ViewAction): ViewState {
  switch (action.type) {
    case 'reload':
      // Eine geladene Liste bleibt beim Neuladen stehen; ein Fehler weicht dem Laden-Zustand.
      return state.kind === 'ready' ? { ...state, reloading: true } : { kind: 'loading' };
    case 'loaded':
      return {
        kind: 'ready',
        list: action.list,
        reloading: false,
        announcement: action.announce ? notesAnnouncement(action.list) : null,
        announceId: state.kind === 'ready' ? state.announceId + 1 : 0,
        loadedAt: action.at,
        reloadFailure: null,
        failureSeq: state.kind === 'ready' ? state.failureSeq : 0,
      };
    case 'failed':
      // Eine geladene Liste bleibt stehen; die Fehlerfläche nur, solange noch nichts geladen ist.
      return state.kind === 'ready'
        ? {
            ...state,
            reloading: false,
            reloadFailure: action.failure,
            failureSeq: state.failureSeq + 1,
          }
        : { kind: 'failed', failure: action.failure };
  }
}

// Was die Hinweise sagen, als ein Satz für die Live-Region; nur Nummern, keine Personendaten.
function notesAnnouncement(list: OpenOrdersResponse): string | null {
  const parts: string[] = [];
  if (list.truncated) parts.push('Liste gekürzt: ältere offene Bestellungen sind ausgeblendet.');
  for (const item of list.incomplete) {
    parts.push(`Bitte ansehen: Bestellung ${item.order_number} ist unvollständig gespeichert.`);
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

const NO_ORDERS: OpenOrdersResponse['orders'] = [];

const systemClock = (): Date => new Date();

function listPhaseOf(state: ViewState): ListPhase {
  if (state.kind !== 'ready') return state.kind;
  return state.reloading ? 'reloading' : 'ready';
}

function latestCount(_previous: number | null, next: number | null): number | null {
  return next;
}

interface Selected {
  readonly id: string;
  readonly orderNumber: string | null;
}

export interface OrdersViewProps {
  readonly api: OrdersApi;
  readonly timezone: string;
  readonly businessDay: string;
  readonly onSessionExpired: () => void;
  // Liegt ein Blatt oder eine Rückfrage offen, macht die Hülle Kopf und Leiste inert.
  readonly onCoverChange?: (covered: boolean) => void;
  // Ist es gesetzt, wechselt der Fuß ohne Neuladen zur Seite „Heute“.
  readonly onShowToday?: () => void;
  // Verbindung laut Hülle: nur online steht der Hinweis zu einem gescheiterten Neuladen (sonst nennt
  // der Hinweis der Hülle den letzten Stand).
  readonly connection?: ConnectionStatus;
  // Uhr für „Stand von“ (hereingereicht, damit testbar).
  readonly now?: () => Date;
}

export function OrdersView({
  api,
  timezone,
  businessDay,
  onSessionExpired,
  onCoverChange,
  onShowToday,
  connection = 'online',
  now = systemClock,
}: OrdersViewProps) {
  const [state, dispatch] = useReducer(reducer, { kind: 'loading' });
  const nowRef = useRef(now);
  useEffect(() => {
    nowRef.current = now;
  }, [now]);
  // Anzahl der heute erledigten Bestellungen für den Fuß; `null`, solange sie unbekannt ist.
  // Wie die Liste über einen Reducer gesetzt: das Setzen geschieht erst nach dem Abruf.
  const [doneCount, setDoneCount] = useReducer(latestCount, null);
  // Läuft ein Abruf, startet Neu laden keinen zweiten; nur das Ergebnis des jüngsten Abrufs zählt.
  const inFlightRef = useRef(false);
  const requestRef = useRef(0);
  const doneRequestRef = useRef(0);
  // Beide Abrufe können dieselbe abgelaufene Sitzung melden; nach oben geht sie nur einmal.
  const expiredRef = useRef(false);
  const mountedRef = useRef(true);
  // Immer der aktuelle Rückruf, ohne dass ein neuer Rückruf das Laden neu anstößt.
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);
  const reportExpired = useCallback(() => {
    if (expiredRef.current) return;
    expiredRef.current = true;
    onExpiredRef.current();
  }, []);
  const errorHeadingRef = useRef<HTMLHeadingElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const reloadButtonRef = useRef<HTMLButtonElement>(null);

  // Detail-Blatt: beim Start direkt aus der Adresse, sonst aus einer Zeile.
  const [selected, setSelected] = useState<Selected | null>(() => {
    const id = readOrderIdFromUrl();
    return id === null ? null : { id, orderNumber: null };
  });
  // Hat diese Ansicht den Adress-Eintrag selbst angelegt? Dann schließt „Zurück" ihn wieder.
  const pushedRef = useRef(false);
  const triggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Nur die Zahl: Fehler blenden sie aus, ohne Fehlerfläche — die offene Liste ist das Wichtige.
  const fetchDoneCount = useCallback(async () => {
    doneRequestRef.current += 1;
    const request = doneRequestRef.current;
    const current = () => mountedRef.current && request === doneRequestRef.current;
    try {
      const result = await api.listOrders('done');
      if (!current()) return;
      if (result.status === 'ok' && result.view === 'done') {
        // Unvollständige Einträge zählen nicht: sie stehen in keiner Liste und haben keinen
        // Endzustand, den die Zahl „erledigt“ verspräche.
        setDoneCount(result.list.orders.length);
      } else {
        setDoneCount(null);
        if (result.status === 'session_expired') reportExpired();
      }
    } catch {
      // Die API wirft vertragsgemäß nicht; tut sie es doch, fehlt nur die Zahl.
      if (current()) setDoneCount(null);
    }
  }, [api, reportExpired]);

  const fetchOpen = useCallback(
    async (announce: boolean) => {
      requestRef.current += 1;
      const request = requestRef.current;
      inFlightRef.current = true;
      const current = () => mountedRef.current && request === requestRef.current;
      try {
        const result = await api.listOrders('open');
        if (!current()) return;
        if (result.status === 'ok') {
          if (result.view === 'open') {
            dispatch({ type: 'loaded', list: result.list, announce, at: nowRef.current() });
          } else dispatch({ type: 'failed', failure: 'error' });
        } else if (result.status === 'session_expired') {
          reportExpired();
        } else if (result.status === 'network' || result.status === 'timeout') {
          dispatch({ type: 'failed', failure: result.status });
        } else {
          dispatch({ type: 'failed', failure: 'error' });
        }
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt die Seite nicht im Laden hängen.
        if (current()) dispatch({ type: 'failed', failure: 'error' });
      } finally {
        if (request === requestRef.current) inFlightRef.current = false;
      }
    },
    [api, reportExpired],
  );

  // `announce`: die Hinweise der neuen Liste ansagen. Nach einem Befehl spricht schon der Toast oder der
  // Hinweis; eine zweite Ansage darüber würde Vorleser übertönen. `overtake`: ein laufender Abruf kann
  // vor dem Befehl gestartet sein und den alten Stand bringen; deshalb ein neuer, der ihn verwirft.
  const startReload = useCallback(
    (announce: boolean, overtake = false) => {
      if (inFlightRef.current && !overtake) return;
      dispatch({ type: 'reload' });
      void fetchOpen(announce);
      void fetchDoneCount();
    },
    [fetchOpen, fetchDoneCount],
  );

  // Neu laden aus einer Handlung (Knopf, „Erneut versuchen", Seite wieder sichtbar).
  const reload = useCallback(() => startReload(true), [startReload]);
  const reloadAfterCommand = useCallback(() => startReload(false, true), [startReload]);

  // Erstes Laden: der Anfangszustand ist schon „lädt".
  useEffect(() => {
    void fetchOpen(false);
    void fetchDoneCount();
  }, [fetchOpen, fetchDoneCount]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') reload();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [reload]);

  // Zurück-/Vor-Taste: die Adresse bestimmt, ob und welches Blatt offen ist.
  useEffect(() => {
    const onPopState = () => {
      pushedRef.current = false;
      const id = readOrderIdFromUrl();
      if (id === null) setSelected(null);
      else setSelected((prev) => (prev?.id === id ? prev : { id, orderNumber: null }));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openOrder = (id: string, orderNumber: string, trigger: HTMLElement) => {
    triggerRef.current = trigger;
    window.history.pushState({ order: id }, '', urlWithOrder(id));
    pushedRef.current = true;
    setSelected({ id, orderNumber });
  };

  const closeSheet = () => {
    setSelected(null);
    if (pushedRef.current) {
      pushedRef.current = false;
      window.history.back();
    } else {
      window.history.replaceState(null, '', urlWithoutOrder());
    }
  };

  // Nach dem Schließen den Fokus an die Zeile zurückgeben, die das Blatt geöffnet hat.
  const sheetOpen = selected !== null;
  const wasOpenRef = useRef(sheetOpen);
  useEffect(() => {
    if (wasOpenRef.current && !sheetOpen) {
      const trigger = triggerRef.current;
      if (trigger !== null && trigger.isConnected) trigger.focus();
      triggerRef.current = null;
    }
    wasOpenRef.current = sheetOpen;
  }, [sheetOpen]);

  // Erst nach dem Effekt „Blatt zu": schließen Blatt und Ebene zugleich, setzt der Befehl den Fokus
  // zuletzt (auf „Neu laden"), nicht der Auslöser des Blatts.
  const commands = useOrderCommands({
    api,
    openSheetId: selected?.id ?? null,
    orders: state.kind === 'ready' ? state.list.orders : NO_ORDERS,
    listPhase: listPhaseOf(state),
    closeSheetAfterCommand: () => {
      // Der Auslöser verschwindet mit dem neuen Stand; den Fokus setzt der Befehl.
      triggerRef.current = null;
      closeSheet();
    },
    reloadAfterCommand,
    onExpired: reportExpired,
    contentRef,
    reloadButtonRef,
  });
  const { layer, stale, ackFailure, lock, toast, dismissToast } = commands;

  const covered = sheetOpen || layer !== null;
  useEffect(() => {
    onCoverChange?.(covered);
  }, [covered, onCoverChange]);

  const sheetLayer: SheetLayer =
    layer === null ? 'top' : layer.kind === 'end' ? 'hidden' : 'covered';

  // Fehlerfläche erscheint statt der Liste: Fokus auf ihre Überschrift, damit sie angesagt wird.
  const failure = state.kind === 'failed' ? state.failure : null;
  useEffect(() => {
    if (failure !== null) errorHeadingRef.current?.focus();
  }, [failure]);
  const staleTitle =
    state.kind === 'ready' && state.reloadFailure !== null && connection === 'online'
      ? staleListTitle(state.reloadFailure, state.loadedAt, timezone)
      : null;

  return (
    <>
      <div ref={contentRef} className="overview__content" inert={covered}>
        <div className="overview__bar">
          {state.kind === 'ready' ? (
            <button
              ref={reloadButtonRef}
              type="button"
              className="btn overview__reload"
              aria-busy={state.reloading}
              onClick={reload}
            >
              Neu laden
            </button>
          ) : null}
        </div>
        {state.kind === 'loading' ? <LoadingState /> : null}
        {state.kind === 'failed' ? (
          <LoadFailure failure={state.failure} headingRef={errorHeadingRef} onRetry={reload} />
        ) : null}
        {state.kind === 'ready' ? (
          <>
            {staleTitle === null ? null : <StaleListNote title={staleTitle} />}
            <p className="visually-hidden" role="status">
              {staleTitle === null ? null : <span key={state.failureSeq}>{staleTitle}</span>}
            </p>
            <NowBar
              orders={state.list.orders}
              timezone={timezone}
              onOpen={openOrder}
              onAcknowledge={commands.acknowledgeBar}
              lock={lock}
            />
            <OverviewNotices
              stale={stale}
              ackFailure={ackFailureOverList(ackFailure, sheetOpen, state.list.orders)}
              list={state.list}
              announcement={state.announcement}
              announceId={state.announceId}
            />
            <OrderColumns
              orders={state.list.orders}
              timezone={timezone}
              businessDay={businessDay}
              onOpen={openOrder}
              onAdvance={commands.openConfirm}
              onAcknowledge={commands.acknowledgeRow}
              lock={lock}
            />
            <DoneFoot done={doneCount} onShowToday={onShowToday} />
          </>
        ) : null}
      </div>
      {selected !== null ? (
        <OrderDetailSheet
          key={selected.id}
          api={api}
          orderId={selected.id}
          orderNumber={selected.orderNumber}
          timezone={timezone}
          onClose={closeSheet}
          onSessionExpired={onSessionExpired}
          layer={sheetLayer}
          onAdvance={commands.openConfirm}
          onEnd={commands.openEnd}
          onAcknowledge={commands.acknowledgeSheet}
          acknowledgeFailure={ackFailure?.orderId === selected.id ? ackFailure.failure : null}
          notice={sheetAckNotice(ackFailure, selected.id)}
          reloadKey={commands.sheetReloadKey}
          onAcknowledgeSlotChange={commands.onAcknowledgeSlotChange}
          lock={lock}
        />
      ) : null}
      {layer?.kind === 'end' ? (
        <CancelSheet
          kind={layer.endKind}
          target={layer.target}
          busy={layer.busy}
          failure={layer.failure}
          onBack={commands.closeLayer}
          onConfirm={commands.confirmEnd}
        />
      ) : null}
      {layer?.kind === 'confirm' ? (
        <ConfirmAdvanceDialog
          target={layer.target}
          busy={layer.busy}
          failure={layer.failure}
          onConfirm={commands.confirmAdvance}
          onCancel={commands.closeLayer}
        />
      ) : null}
      <div className="toast-region" role="status">
        {toast !== null ? <Toast key={toast.id} text={toast.text} onDone={dismissToast} /> : null}
      </div>
    </>
  );
}
