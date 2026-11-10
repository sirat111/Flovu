import { useCallback, useEffect, useReducer, useRef, useState, type RefObject } from 'react';
import type { OpenOrdersResponse } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { OrderAmendApi, OrdersApi } from '../api/orders';
import { AmendPage } from '../amend/AmendPage';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import {
  firstLoadFailureView,
  pageSpeaks,
  stampOf,
  useOutageChanges,
  useReloadOnReturn,
  type ReloadStamp,
} from '../connectivity/page-reload';
import { AddressSheet } from './AddressSheet';
import { CancelSheet } from './CancelSheet';
import { ConfirmAdvanceDialog } from './ConfirmAdvanceDialog';
import { ackFailureOverList } from './needs-ack';
import { NoteSheet } from './NoteSheet';
import { cannotShowText } from './cannot-show-text';
import { NowBar } from './NowBar';
import { useServerClock } from './order-clock';
import { OrderColumns } from './OrderColumns';
import { OrderDetailSheet, type SheetLayer } from './OrderDetailSheet';
import {
  DoneFoot,
  LoadFailure,
  LoadingState,
  NO_ORDERS_TITLE,
  NoOrdersToday,
  OverviewNotices,
  RELOAD_FAILED_SAID,
  STALE_LIST_TITLE,
  sheetAckNotice,
  type LoadFailureKind,
} from './OverviewNotes';
import { TimeSheet } from './TimeSheet';
import { Toast } from './Toast';
import type { ListPhase } from './use-command-focus';
import { useWorkHold } from '../pwa/work-holds';
import { useOrderCommands } from './use-order-commands';
import {
  endLayerEntry,
  isEndLayerEntry,
  orderEntry,
  orderIdOfEntry,
  readOrderIdFromUrl,
  urlWithOrder,
  urlWithoutOrder,
} from './order-url';

// Übersicht: offene Bestellungen in Spalten, darunter der Fuß „Erledigt heute: N“ (Prototyp
// annahme-uebersicht; die erledigten Bestellungen selbst zeigt die Seite „Heute“). Lädt beim Öffnen, auf
// Knopfdruck und wenn die Seite wieder sichtbar wird — nie, solange schon ein Abruf läuft, und ohne
// Dauer-Polling. Die erledigte Liste wird daneben für die Zahl im Fuß abgerufen; scheitert sie, fehlt nur
// die Zahl, die Übersicht bleibt. Ist heute sicher noch nichts da, steht statt der Spalten der Leerzustand:
// dafür müssen beide Listen frisch, vollständig und leer sein, bei bestehender Verbindung. Sein Titel steht
// dann in einer Status-Region, die von Anfang an im Baum hängt: Die Hülle setzt beim Ende des Ladens keinen
// Fokus, und Vorleser hörten sonst nur, dass „wird geladen“ verschwindet. Ein Neuladen ändert den Text nicht
// und sagt deshalb nichts.
//
// Die Befehle (Beenden, Stornieren, Quittieren) führt `useOrderCommands`. Ihre Ebenen (Rückfrage,
// Grund-Blatt) liegen über Liste und Blatt; alles darunter ist inert, die Hülle erfährt es über
// `onCoverChange`. Scheitert ein Neuladen, bleibt die geladene Liste stehen (ADR 0013: bei Ausfall zum
// Nachsehen); sonst steht darüber „Liste nicht aktuell.“, offline/gestört nur die Papier-Meldung der
// Hülle. Wann ein Scheitern angesagt und wann bei der Rückkehr neu geladen wird, regelt
// `connectivity/page-reload`. Zeitzone und heutiger Geschäftstag kommen aus der Sitzung, nicht aus der
// Uhr des Geräts. Eine Zeile öffnet das Detail-Blatt; die Adresse trägt dann nur die Bestell-ID
// (`?order=<uuid>`), damit die Zurück-Taste das Blatt schließt.

// Ein Abruf der offenen Liste: Stempel der Verbindungswechsel beim Auslösen und wie sein Scheitern
// angesagt wird — `hand` (Tipp auf „Neu laden“), `command` (nach einem gelungenen Befehl), `null` still.
type Say = 'hand' | 'command';

interface Fetch {
  readonly stamp: ReloadStamp;
  readonly say: Say | null;
}

type ViewState =
  | { readonly kind: 'loading'; readonly fetch: Fetch }
  // Die Sitzung ist abgelaufen, bevor eine Liste stand: nichts mehr zu zeigen, die Hülle wechselt zur
  // Anmeldung.
  | { readonly kind: 'expired'; readonly fetch: Fetch }
  | { readonly kind: 'failed'; readonly failure: LoadFailureKind; readonly fetch: Fetch }
  | {
      readonly kind: 'ready';
      readonly list: OpenOrdersResponse;
      readonly reloading: boolean;
      // Ansage der Hinweise nach einem Neuladen; `announceId` macht eine gleiche Ansage erneut hörbar.
      readonly announcement: string | null;
      readonly announceId: number;
      // Das letzte Neuladen ist gescheitert; die Liste ist der Stand davor.
      readonly outdated: boolean;
      readonly fetch: Fetch;
      // Gescheitertes Neuladen mit Ansage, gesprochen, sobald feststeht, dass die Hülle schweigt.
      readonly failedSay: {
        readonly say: Say;
        readonly stamp: ReloadStamp;
        readonly id: number;
      } | null;
    };

type ViewAction =
  | { readonly type: 'reload'; readonly fetch: Fetch }
  | { readonly type: 'loaded'; readonly list: OpenOrdersResponse; readonly announce: boolean }
  | { readonly type: 'failed'; readonly failure: LoadFailureKind }
  // Die Sitzung ist abgelaufen: das Laden endet, die Hülle zeigt die Anmeldung.
  | { readonly type: 'expired' };

function reducer(state: ViewState, action: ViewAction): ViewState {
  switch (action.type) {
    case 'reload':
      // Eine geladene Liste bleibt beim Neuladen stehen; ein Fehler weicht dem Laden-Zustand.
      return state.kind === 'ready'
        ? { ...state, reloading: true, fetch: action.fetch, failedSay: null }
        : { kind: 'loading', fetch: action.fetch };
    case 'loaded':
      return {
        kind: 'ready',
        list: action.list,
        reloading: false,
        announcement: action.announce
          ? notesAnnouncement(
              action.list,
              state.kind === 'ready' ? state.list.incomplete.length : 0,
            )
          : null,
        announceId: state.kind === 'ready' ? state.announceId + 1 : 0,
        outdated: false,
        fetch: state.fetch,
        failedSay: null,
      };
    case 'failed': {
      if (state.kind !== 'ready')
        return { kind: 'failed', failure: action.failure, fetch: state.fetch };
      const id = state.announceId + 1;
      const { say, stamp } = state.fetch;
      return {
        ...state,
        reloading: false,
        outdated: true,
        announcement: null,
        announceId: id,
        failedSay: say === null ? null : { say, stamp, id },
      };
    }
    case 'expired':
      return state.kind === 'ready'
        ? { ...state, reloading: false }
        : { kind: 'expired', fetch: state.fetch };
  }
}

// Was die Hinweise sagen, als ein Satz für die Live-Region; nie eine Nummer. Nicht anzeigbare Bestellungen nur, wenn
// sich ihre Anzahl seit dem letzten Laden geändert hat: einmal angesagt, nicht bei jedem Neuladen.
function notesAnnouncement(list: OpenOrdersResponse, incompleteBefore: number): string | null {
  const parts: string[] = [];
  if (list.truncated) parts.push('Liste gekürzt: ältere offene Bestellungen sind ausgeblendet.');
  const count = list.incomplete.length;
  if (count > 0 && count !== incompleteBefore) parts.push(cannotShowText(count));
  return parts.length > 0 ? parts.join(' ') : null;
}

const NO_ORDERS: OpenOrdersResponse['orders'] = [];

function listPhaseOf(state: ViewState): ListPhase {
  if (state.kind === 'expired') return 'failed';
  if (state.kind !== 'ready') return state.kind;
  return state.reloading ? 'reloading' : 'ready';
}

interface DoneToday {
  readonly count: number;
  // Unvollständige erledigte Einträge zählen nicht als erledigt, heute war aber etwas; der Hinweis nennt sie mit.
  readonly incompleteIds: readonly string[];
}

function latestDone(_previous: DoneToday | null, next: DoneToday | null): DoneToday | null {
  return next;
}

interface Selected {
  readonly id: string;
  readonly orderNumber: string | null;
}

const NO_AREA_CHOICE = () => undefined;

export interface OrdersViewAmend {
  readonly orders: OrderAmendApi;
  // Karte, Orte und Vorschau: dieselben Lesewege wie auf „Neue Bestellung“.
  readonly ordering: NewOrderApi;
  // Tipp-Pausen; hereingereicht, damit Tests ohne echte Wartezeit prüfen.
  readonly previewDelayMs?: number;
  readonly searchDelayMs?: number;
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
  // Verbindungszustand der App; ohne Angabe online.
  readonly connection?: ConnectionStatus;
  // Hauptüberschrift der Übersicht (in der Hülle): Ziel des Fokus, wenn die Fehlerfläche mit ihm weicht.
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  // Bestellung und Notiz ändern; ohne Angabe gibt es beide Wege nicht.
  readonly amend?: OrdersViewAmend;
  // Tipp aufs Logo in der Ansicht „Bestellung ändern“; die anderen Köpfe gehören der Hülle.
  readonly onShowAreaChoice?: () => void;
  // Die offene Liste wurde geladen. Die App frischt daraufhin den Stand für den Ausfall auf; die Seite wartet nicht
  // darauf.
  readonly onOpenListLoaded?: () => void;
}

export function OrdersView({
  api,
  timezone,
  businessDay,
  onSessionExpired,
  onCoverChange,
  onShowToday,
  connection = 'online',
  headingRef,
  amend,
  onShowAreaChoice = NO_AREA_CHOICE,
  onOpenListLoaded,
}: OrdersViewProps) {
  const changes = useOutageChanges(connection);
  const [state, dispatch] = useReducer(reducer, stampOf(changes), (stamp): ViewState => ({
    kind: 'loading',
    fetch: { stamp, say: null },
  }));
  // Was die erledigte Liste heute sagt; `null`, solange es unbekannt ist.
  // Wie die Liste über einen Reducer gesetzt: das Setzen geschieht erst nach dem Abruf.
  const [done, setDone] = useReducer(latestDone, null);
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
  const onLoadedRef = useRef(onOpenListLoaded);
  useEffect(() => {
    onLoadedRef.current = onOpenListLoaded;
  }, [onOpenListLoaded]);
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
  // Das Grund-Blatt hat einen eigenen Eintrag über dem des Detail-Blatts, ohne neue Adresse: Die
  // Zurück-Taste schließt zuerst nur das Grund-Blatt. Steht er oben, gilt das hier.
  const endEntryRef = useRef(false);
  // Ein Schließen ohne eigenen Eintrag des Detail-Blatts (Start aus der Adresse) geht erst auf dessen
  // Eintrag zurück; die Adresse wird danach ohne Bestellung ersetzt.
  const clearOnPopRef = useRef(false);
  const closeLayerRef = useRef<() => void>(() => undefined);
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
        setDone({
          count: result.list.orders.length,
          incompleteIds: result.list.incomplete.map((item) => item.id),
        });
      } else {
        setDone(null);
        if (result.status === 'session_expired') reportExpired();
      }
    } catch {
      // Die API wirft vertragsgemäß nicht; tut sie es doch, fehlt nur die Zahl.
      if (current()) setDone(null);
    }
  }, [api, reportExpired]);

  const fetchOpen = useCallback(
    async (announce: boolean) => {
      requestRef.current += 1;
      const request = requestRef.current;
      inFlightRef.current = true;
      const current = () => mountedRef.current && request === requestRef.current;
      const fail = (failure: LoadFailureKind) => dispatch({ type: 'failed', failure });
      try {
        const result = await api.listOrders('open');
        if (!current()) return;
        if (result.status === 'ok') {
          if (result.view === 'open') {
            dispatch({ type: 'loaded', list: result.list, announce });
            onLoadedRef.current?.();
          } else fail('error');
        } else if (result.status === 'session_expired') {
          dispatch({ type: 'expired' });
          reportExpired();
        } else if (result.status === 'network' || result.status === 'timeout') {
          fail(result.status);
        } else {
          fail('error');
        }
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt die Seite nicht im Laden hängen.
        if (current()) fail('error');
      } finally {
        if (request === requestRef.current) inFlightRef.current = false;
      }
    },
    [api, reportExpired],
  );

  // `announce`: die Hinweise der neuen Liste ansagen. Nach einem Befehl spricht schon der Toast oder der
  // Hinweis; eine zweite Ansage darüber würde Vorleser übertönen. `overtake`: ein laufender Abruf kann
  // vor dem Befehl gestartet sein und den alten Stand bringen; deshalb ein neuer, der ihn verwirft.
  // `say`: wie ein Scheitern angesagt wird; der Stempel gilt ab dem Auslösen.
  const { count: changeCount, backCount } = changes;
  const startReload = useCallback(
    (announce: boolean, overtake = false, say: Say | null = null) => {
      // Nach dem Sitzungsende wird nicht mehr geladen.
      if (expiredRef.current || (inFlightRef.current && !overtake)) return;
      dispatch({ type: 'reload', fetch: { stamp: { count: changeCount, backCount }, say } });
      void fetchOpen(announce);
      void fetchDoneCount();
    },
    [fetchOpen, fetchDoneCount, changeCount, backCount],
  );

  // Neu laden aus einer Handlung (Knopf, „Erneut versuchen"). Ohne Tipp (Rückkehr in den Tab, Rückkehr
  // der Verbindung) still: keine Ansage der Hinweise, kein angesagtes Scheitern.
  const reload = useCallback(() => startReload(true, false, 'hand'), [startReload]);
  const reloadOnReturn = useCallback(() => startReload(false), [startReload]);
  const reloadAfterCommand = useCallback(() => startReload(false, true, 'command'), [startReload]);
  const reloadAfterOutage = useCallback(() => startReload(false, true), [startReload]);
  const returnPending = useReloadOnReturn(state.fetch.stamp, changes, reloadAfterOutage);

  // Erstes Laden: der Anfangszustand ist schon „lädt".
  useEffect(() => {
    void fetchOpen(false);
    void fetchDoneCount();
  }, [fetchOpen, fetchDoneCount]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') reloadOnReturn();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [reloadOnReturn]);

  // Zurück-/Vor-Taste: die Adresse bestimmt, ob und welches Blatt offen ist.
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      if (clearOnPopRef.current) {
        clearOnPopRef.current = false;
        pushedRef.current = false;
        window.history.replaceState(null, '', urlWithoutOrder());
        setSelected(null);
        return;
      }
      const id = readOrderIdFromUrl();
      if (endEntryRef.current && !isEndLayerEntry(event.state)) {
        endEntryRef.current = false;
        closeLayerRef.current();
      } else if (!endEntryRef.current && isEndLayerEntry(event.state) && id !== null) {
        // Ein Eintrag des Grund-Blatts ohne offenes Grund-Blatt (Vor-Taste) zählt wie der des Detail-Blatts.
        window.history.replaceState(orderEntry(id), '');
      }
      // Steht wieder der eigene Eintrag des Detail-Blatts oben, schließt „Schließen“ ihn per Zurück.
      pushedRef.current = id !== null && orderIdOfEntry(window.history.state) === id;
      if (id === null) setSelected(null);
      else setSelected((prev) => (prev?.id === id ? prev : { id, orderNumber: null }));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openOrder = (id: string, orderNumber: string, trigger: HTMLElement) => {
    triggerRef.current = trigger;
    window.history.pushState(orderEntry(id), '', urlWithOrder(id));
    pushedRef.current = true;
    setSelected({ id, orderNumber });
  };

  const closeSheet = () => {
    setSelected(null);
    // Liegt der Eintrag des Grund-Blatts noch oben, gehen beide in einem Schritt.
    const pushed = pushedRef.current;
    const endEntry = endEntryRef.current;
    pushedRef.current = false;
    endEntryRef.current = false;
    if (pushed) {
      window.history.go(endEntry ? -2 : -1);
    } else if (endEntry) {
      clearOnPopRef.current = true;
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
    connection,
    ...(amend === undefined ? {} : { amendApi: amend.orders }),
  });
  const { layer, stale, ackFailure, lock, toast, dismissToast, blockedSaid } = commands;

  // Die Zurück-Taste schließt das Detailblatt über die Adresse. Grund-Blatt, Nachtrag, Notiz und die
  // Ansicht „Ändern“ gehören zu ihm und zeigen Personendaten, sie bleiben deshalb nicht allein stehen.
  // Läuft das Speichern noch, schließt es erst mit der Antwort.
  const addressOrderId =
    layer?.kind === 'end' ||
    layer?.kind === 'address' ||
    layer?.kind === 'note' ||
    layer?.kind === 'amend' ||
    (layer?.kind === 'time' && selected !== null)
      ? layer.target.id
      : null;
  const addressBusy = layer?.busy === true;
  const selectedId = selected?.id ?? null;
  const { closeLayer } = commands;
  useEffect(() => {
    closeLayerRef.current = closeLayer;
  }, [closeLayer]);

  // Eintrag des Grund-Blatts: beim Öffnen anlegen; schließt es anders als per Zurück-Taste (Knopf, Escape,
  // Schleier), einen Schritt zurück, damit das nächste Zurück nicht ins Leere geht.
  const endOrderId = layer?.kind === 'end' && selected !== null ? layer.target.id : null;
  useEffect(() => {
    if (endOrderId !== null && !endEntryRef.current) {
      window.history.pushState(endLayerEntry(endOrderId), '');
      endEntryRef.current = true;
    } else if (endOrderId === null && endEntryRef.current) {
      endEntryRef.current = false;
      window.history.back();
    }
  }, [endOrderId]);
  useEffect(() => {
    if (addressOrderId !== null && addressOrderId !== selectedId && !addressBusy) closeLayer();
  }, [addressOrderId, addressBusy, selectedId, closeLayer]);

  // Das Detailblatt allein liest nur und kommt nach einem Neuladen aus der Adresse wieder; jede Ebene darauf
  // (Rückfrage, Storno mit Freitext, Adresse nachtragen) liegt nur im Arbeitsspeicher.
  useWorkHold(layer !== null);

  const covered = sheetOpen || layer !== null;
  useEffect(() => {
    onCoverChange?.(covered);
  }, [covered, onCoverChange]);

  const sheetLayer: SheetLayer =
    layer === null ? 'top' : layer.kind === 'confirm' ? 'covered' : 'hidden';

  // Fehlerfläche erscheint statt der Liste (nur online; offline/gestört steht die Papier-Meldung der
  // Hülle, während der Prüfung der Ladehinweis): Fokus auf ihre Überschrift, damit sie angesagt wird.
  const failureView =
    state.kind === 'failed' ? firstLoadFailureView(connection, returnPending) : null;
  const failure = state.kind === 'failed' && failureView === 'failure' ? state.failure : null;
  const failedSay = state.kind === 'ready' ? state.failedSay : null;
  const failedSaid =
    failedSay !== null && pageSpeaks(failedSay.stamp, changes)
      ? { text: failedSay.say === 'hand' ? RELOAD_FAILED_SAID : STALE_LIST_TITLE, id: failedSay.id }
      : null;
  // Weicht die Fehlerfläche mit dem Fokus („Erneut versuchen“), geht er an die Hauptüberschrift. Nur wenn
  // er zuletzt in der Fläche lag: ein Neuladen ohne Zutun zieht ihn nicht von anderswo weg. Verschwindet
  // das fokussierte Element, kommt ein `blur` ohne neues Ziel; das zählt nicht als Verlassen.
  const focusInFailureRef = useRef(false);
  useEffect(() => {
    if (failure !== null) {
      errorHeadingRef.current?.focus();
    } else if (focusInFailureRef.current) {
      focusInFailureRef.current = false;
      headingRef?.current?.focus();
    }
  }, [failure, headingRef]);

  const listed = state.kind === 'ready' ? state.list : null;
  const clock = useServerClock(
    listed?.server_time ?? null,
    listed?.preorder_highlight_minutes ?? 0,
    listed?.orders.some((order) => order.due_at !== null) ?? false,
  );

  const nothingToday =
    state.kind === 'ready' &&
    state.list.orders.length === 0 &&
    state.list.incomplete.length === 0 &&
    !state.list.truncated &&
    !state.outdated &&
    connection === 'online' &&
    done !== null &&
    done.count === 0 &&
    done.incompleteIds.length === 0;

  return (
    <>
      <div ref={contentRef} className="overview__content" inert={covered}>
        <div className="overview__bar">
          {state.kind === 'ready' ? (
            <button
              ref={reloadButtonRef}
              type="button"
              className="btn overview__reload"
              // Nie stumm deaktiviert: während des Ladens sagt die Beschriftung, was passiert.
              aria-busy={state.reloading}
              aria-disabled={state.reloading}
              onClick={state.reloading ? undefined : reload}
            >
              {state.reloading ? 'Lädt …' : 'Neu laden'}
            </button>
          ) : null}
        </div>
        {state.kind === 'loading' || failureView === 'loading' ? <LoadingState /> : null}
        {failure !== null ? (
          <div
            onFocus={() => {
              focusInFailureRef.current = true;
            }}
            onBlur={(event) => {
              if (event.relatedTarget !== null) focusInFailureRef.current = false;
            }}
          >
            <LoadFailure failure={failure} headingRef={errorHeadingRef} onRetry={reload} />
          </div>
        ) : null}
        {state.kind === 'ready' ? (
          <>
            <NowBar
              orders={state.list.orders}
              timezone={timezone}
              businessDay={businessDay}
              clock={clock}
              onOpen={openOrder}
              onAcknowledge={commands.acknowledgeBar}
              onAdvance={commands.openConfirm}
              onTime={amend === undefined ? undefined : commands.openTime}
              lock={lock}
            />
            <OverviewNotices
              stale={stale}
              ackFailure={ackFailureOverList(ackFailure, sheetOpen, state.list.orders)}
              list={state.list}
              incompleteCount={
                new Set([
                  ...state.list.incomplete.map((item) => item.id),
                  ...(done?.incompleteIds ?? []),
                ]).size
              }
              listOutdated={state.outdated && !isOffline(connection)}
              announcement={state.announcement}
              announceId={state.announceId}
              failedSaid={failedSaid}
            />
            {nothingToday ? (
              <NoOrdersToday />
            ) : (
              <OrderColumns
                orders={state.list.orders}
                timezone={timezone}
                businessDay={businessDay}
                clock={clock}
                onOpen={openOrder}
                onAdvance={commands.openConfirm}
                onAcknowledge={commands.acknowledgeRow}
                lock={lock}
              />
            )}
            <DoneFoot done={done?.count ?? null} onShowToday={onShowToday} />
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
          onAddress={commands.openAddress}
          onAmend={amend === undefined ? undefined : commands.openAmend}
          onNote={amend === undefined ? undefined : commands.openNote}
          onTime={amend === undefined ? undefined : commands.openTime}
          businessDay={businessDay}
          acknowledgeFailure={ackFailure?.orderId === selected.id ? ackFailure.failure : null}
          notice={sheetAckNotice(ackFailure, selected.id)}
          reloadKey={commands.sheetReloadKey}
          onAcknowledgeSlotChange={commands.onAcknowledgeSlotChange}
          lock={lock}
          connection={connection}
          blockedSaid={blockedSaid?.where === 'sheet' ? blockedSaid : null}
        />
      ) : null}
      {layer?.kind === 'end' ? (
        <CancelSheet
          kind={layer.endKind}
          target={layer.target}
          detail={layer.detail}
          busy={layer.busy}
          failure={layer.failure}
          blockedReason={lock.blockedReason ?? null}
          blockedSaid={blockedSaid?.where === 'layer' ? blockedSaid : null}
          onBlockedTap={commands.sayIfBlocked}
          onBack={commands.closeLayer}
          onConfirm={commands.confirmEnd}
        />
      ) : null}
      {layer?.kind === 'address' ? (
        <AddressSheet
          target={layer.target}
          detail={layer.detail}
          busy={layer.busy}
          failure={layer.failure}
          blockedReason={lock.blockedReason ?? null}
          blockedSaid={blockedSaid?.where === 'layer' ? blockedSaid : null}
          onBlockedTap={commands.sayIfBlocked}
          onBack={commands.closeLayer}
          onSave={commands.saveAddress}
        />
      ) : null}
      {layer?.kind === 'note' ? (
        <NoteSheet
          target={layer.target}
          detail={layer.detail}
          busy={layer.busy}
          failure={layer.failure}
          blockedReason={lock.blockedReason ?? null}
          blockedSaid={blockedSaid?.where === 'layer' ? blockedSaid : null}
          onBlockedTap={commands.sayIfBlocked}
          onBack={commands.closeLayer}
          onSave={commands.saveNote}
        />
      ) : null}
      {layer?.kind === 'time' && amend !== undefined ? (
        <TimeSheet
          api={amend.orders}
          target={layer.target}
          timezone={timezone}
          busy={layer.busy}
          failure={layer.failure}
          blockedReason={lock.blockedReason ?? null}
          blockedSaid={blockedSaid?.where === 'layer' ? blockedSaid : null}
          onBlockedTap={commands.sayIfBlocked}
          onBack={commands.closeLayer}
          onSessionExpired={onSessionExpired}
          onSave={commands.saveTime}
        />
      ) : null}
      {layer?.kind === 'amend' && amend !== undefined ? (
        <AmendPage
          key={layer.target.id}
          api={amend.ordering}
          order={layer.detail}
          timezone={timezone}
          connection={connection}
          blockedSaid={blockedSaid?.where === 'layer' ? blockedSaid : null}
          onSessionExpired={onSessionExpired}
          onSend={commands.sendAmend}
          onLeave={commands.closeLayer}
          onDone={() => commands.finishAmend(layer.target.orderNumber)}
          onShowAreaChoice={onShowAreaChoice}
          {...(amend.previewDelayMs === undefined ? {} : { previewDelayMs: amend.previewDelayMs })}
          {...(amend.searchDelayMs === undefined ? {} : { searchDelayMs: amend.searchDelayMs })}
        />
      ) : null}
      {layer?.kind === 'confirm' ? (
        <ConfirmAdvanceDialog
          target={layer.target}
          busy={layer.busy}
          failure={layer.failure}
          blockedReason={lock.blockedReason ?? null}
          blockedSaid={blockedSaid?.where === 'layer' ? blockedSaid : null}
          onConfirm={commands.confirmAdvance}
          onCancel={commands.closeLayer}
        />
      ) : null}
      <p className="visually-hidden" role="status">
        {nothingToday ? NO_ORDERS_TITLE : null}
      </p>
      <div className="toast-region" role="status">
        {toast !== null ? <Toast key={toast.id} text={toast.text} onDone={dismissToast} /> : null}
      </div>
    </>
  );
}
