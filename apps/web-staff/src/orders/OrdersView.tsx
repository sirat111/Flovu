import { useCallback, useEffect, useReducer, useRef, useState, type RefObject } from 'react';
import type { OpenOrdersResponse } from '@fluvo/schemas';
import type { ListOrdersResult, OrdersApi } from '../api/orders';
import type { OrderPrintCopiesApi } from '../api/printing';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { ORDER_GONE_TEXT, reprintDoneText } from '../amend/ReprintNoticeDialog';
import {
  firstLoadFailureView,
  pageSpeaks,
  stampOf,
  useOutageChanges,
  useReloadOnReturn,
  type ReloadStamp,
} from '../connectivity/page-reload';
import { useOnVisible } from '../connectivity/use-on-visible';
import { useReloadOnRevision } from '../live/use-reload-on-revision';
import { useOverviewCallbacks, type OverviewCallbacks } from '../callbacks/use-overview-callbacks';
import { PrintStatusNotes, printNoteButtonsIn } from '../printing/PrintStatusNotes';
import { useHoldPrintSaid } from '../printing/print-said';
import { knownPrintStatus, type PrintStatusView } from '../printing/use-print-status';
import { ackFailureOverList } from './needs-ack';
import { cannotShowText } from './cannot-show-text';
import { NowBar } from './NowBar';
import { useServerClock } from './order-clock';
import { OrderColumns } from './OrderColumns';
import { OrderDetailSheet, type SheetLayer } from './OrderDetailSheet';
import { OrderLayers, type OrdersViewAmend } from './OrderLayers';
import {
  useDetailReprint,
  useNoticeHeldBack,
  useLinkedReprint,
  useReprintLinks,
} from './use-detail-reprint';
import {
  DoneFoot,
  LoadFailure,
  LoadingState,
  NoOrdersSaid,
  NoOrdersToday,
  OverviewNotices,
  RELOAD_FAILED_SAID,
  STALE_LIST_TITLE,
  sheetAckNotice,
  type LoadFailureKind,
} from './OverviewNotes';
import type { BlockedSaid } from './end-actions';
import { StandingNote } from './StandingNote';
import { Toast } from './Toast';
import type { ListPhase } from './use-command-focus';
import {
  isOwnStepBack,
  pushWhenSettled,
  stepBackShared,
  whenSettled,
} from '../new-order/use-sheet-history';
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
// Knopfdruck, wenn die Seite wieder sichtbar wird und sobald der Server eine Änderung meldet (`live`,
// ADR 0076). Die erledigte Liste wird daneben für die Zahl im Fuß abgerufen; scheitert sie, fehlt nur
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

function failureOf(status: ListOrdersResult['status']): LoadFailureKind {
  return status === 'network' || status === 'timeout' ? status : 'error';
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

// Der Knopf der Zeile dieser Bestellung; über `dataset` statt Selektor, damit keine ID maskiert werden muss.
function rowButtonIn(root: HTMLElement | null, orderId: string): HTMLElement | undefined {
  if (root === null) return undefined;
  return [...root.querySelectorAll<HTMLElement>('button[data-open-id]')].find(
    (button) => button.dataset['openId'] === orderId,
  );
}

export type { OrdersViewAmend } from './OrderLayers';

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
  // Stand je Bon-Exemplar für das Detailblatt; ohne Angabe nennt das Blatt keinen Druckstand.
  readonly printingApi?: OrderPrintCopiesApi | undefined;
  // Druckzustand der Hülle (eine Abfrage für alle Seiten): Hinweis oben; ohne Angabe steht keiner da.
  readonly printStatus?: PrintStatusView | undefined;
  // Rückruf-Zettel der Hülle; ohne Angabe gibt es den Abschnitt „Zurückrufen“ nicht.
  readonly callbacks?: OverviewCallbacks | undefined;
  // Live-Meldung der Hülle: Kennung des Stands (eine andere lädt die Liste nach) und der Anstoß, ihn nach einem eigenen
  // Befehl sofort zu erfragen; ohne Angabe lädt die Übersicht nur aus den übrigen Anlässen.
  readonly ordersRevision?: string | null | undefined;
  readonly onCommandDone?: (() => void) | undefined;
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
  printingApi,
  printStatus: printView,
  callbacks,
  ordersRevision = null,
  onCommandDone,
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
  const runningRef = useRef<{ readonly announce: boolean; readonly say: Say | null } | null>(null);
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
  const printStatus = printView?.status ?? null;
  // Blatt und Ebenen bekommen bei unbekanntem Stand keinen alten (wie auf „Heute“).
  const knownStatus = knownPrintStatus(printView);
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
  // Absagen von Verlaufsschritten, die noch auf einen eigenen Rücksprung warten: der Eintrag des Grund-Blatts und der
  // Schritt zurück beim Schließen (bis dahin öffnet die Ankunft des Rücksprungs das Blatt nicht wieder).
  const { endPendingRef, closePendingRef, openPendingRef } = usePendingSteps();
  // Ein Schließen ohne eigenen Eintrag des Detail-Blatts (Start aus der Adresse) geht erst auf dessen
  // Eintrag zurück; die Adresse wird danach ohne Bestellung ersetzt.
  const clearOnPopRef = useRef(false);
  const closeLayerRef = useRef<() => void>(() => undefined);
  const triggerRef = useRef<HTMLElement | null>(null);
  // Bestellung des Blatts und, wenn „Ansehen“ es öffnete, dessen Stelle unter den Hinweisen.
  const returnRef = useRef<{ readonly orderId: string; readonly noteIndex: number } | null>(null);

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
    async (announce: boolean, say: Say | null = null) => {
      requestRef.current += 1;
      const request = requestRef.current;
      runningRef.current = { announce, say };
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
        } else {
          fail(failureOf(result.status));
        }
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt die Seite nicht im Laden hängen.
        if (current()) fail('error');
      } finally {
        if (request === requestRef.current) runningRef.current = null;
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
      if (expiredRef.current || (runningRef.current !== null && !overtake)) return;
      dispatch({ type: 'reload', fetch: { stamp: { count: changeCount, backCount }, say } });
      void fetchOpen(announce, say);
      void fetchDoneCount();
    },
    [fetchOpen, fetchDoneCount, changeCount, backCount],
  );

  // Neu laden aus einer Handlung (Knopf, „Erneut versuchen"). Ohne Tipp (Rückkehr in den Tab, Rückkehr
  // der Verbindung) still: keine Ansage der Hinweise, kein angesagtes Scheitern.
  const reload = useCallback(() => startReload(true, false, 'hand'), [startReload]);
  const reloadOnReturn = useCallback(() => startReload(false), [startReload]);
  const reloadAfterCommand = useCallback(() => {
    startReload(false, true, 'command');
    onCommandDone?.();
  }, [startReload, onCommandDone]);
  const reloadAfterOutage = useCallback(() => startReload(false, true), [startReload]);
  // Gemeldete Änderung: Ein laufender Abruf kann den Stand davor bringen. Was an ihm hängt (Tipp auf „Neu laden“,
  // Befehl), übernimmt der neue; für sich ist das Nachladen still.
  const reloadOnSignal = useCallback(() => {
    const overtaken = runningRef.current;
    startReload(overtaken?.announce ?? false, true, overtaken?.say ?? null);
  }, [startReload]);
  useReloadOnRevision(ordersRevision, reloadOnSignal);
  const returnPending = useReloadOnReturn(state.fetch.stamp, changes, reloadAfterOutage);

  // Erstes Laden: der Anfangszustand ist schon „lädt".
  useEffect(() => {
    void fetchOpen(false);
    void fetchDoneCount();
  }, [fetchOpen, fetchDoneCount]);

  useOnVisible(reloadOnReturn);

  // Zurück-/Vor-Taste: die Adresse bestimmt, ob und welches Blatt offen ist.
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      // Wartet das Schließen auf diesen Rücksprung, öffnet seine Ankunft das Blatt nicht wieder.
      if (closePendingRef.current !== null && isOwnStepBack(event)) return;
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
  }, [closePendingRef]);

  const openOrder = (id: string, orderNumber: string, trigger: HTMLElement) => {
    triggerRef.current = trigger;
    returnRef.current = {
      orderId: id,
      noteIndex: printNoteButtonsIn(contentRef.current).indexOf(trigger),
    };
    // Wartet ein Schließen noch auf einen eigenen Rücksprung, kommt der Eintrag erst nach ihm und dem Schließen.
    openPendingRef.current?.();
    openPendingRef.current = stepWhenSettled(() => {
      window.history.pushState(orderEntry(id), '', urlWithOrder(id));
      pushedRef.current = true;
      setSelected({ id, orderNumber });
    }, openPendingRef);
  };

  const closeSheet = () => {
    setSelected(null);
    // Wartet schon ein Schließen, bleibt es: Es kennt die Einträge (eigener, Grund-Blatt), die ein zweites nicht mehr sähe.
    if (closePendingRef.current !== null) return;
    // Liegt der Eintrag des Grund-Blatts noch oben, gehen beide in einem Schritt.
    const pushed = pushedRef.current;
    const endEntry = endEntryRef.current;
    pushedRef.current = false;
    endEntryRef.current = false;
    endPendingRef.current?.();
    endPendingRef.current = null;
    // Jeder Schritt erst nach einem eigenen Rücksprung, der noch unterwegs ist.
    const step = closeStep(pushed, endEntry, clearOnPopRef);
    closePendingRef.current = stepWhenSettled(step, closePendingRef);
  };

  // Nach dem Schließen den Fokus an den Knopf zurückgeben, der das Blatt geöffnet hat. Ist er inzwischen weg (der Bon
  // ist gedruckt, die Bestellung erledigt): nach „Ansehen“ auf das nächste andere „Ansehen“, sonst auf die Zeile der
  // Bestellung, sonst auf die Hauptüberschrift — nie ins Leere.
  const sheetOpen = selected !== null;
  const wasOpenRef = useRef(sheetOpen);
  useEffect(() => {
    if (wasOpenRef.current && !sheetOpen) {
      const trigger = triggerRef.current;
      const back = returnRef.current;
      if (trigger !== null && trigger.isConnected) trigger.focus();
      else if (trigger !== null && back !== null) {
        const notes = printNoteButtonsIn(contentRef.current);
        const next =
          back.noteIndex < 0 ? undefined : (notes[back.noteIndex] ?? notes[notes.length - 1]);
        (next ?? rowButtonIn(contentRef.current, back.orderId) ?? headingRef?.current)?.focus();
      }
      triggerRef.current = null;
      returnRef.current = null;
    }
    wasOpenRef.current = sheetOpen;
  }, [sheetOpen, headingRef]);

  // Erst nach dem Effekt „Blatt zu": schließen Blatt und Ebene zugleich, setzt der Befehl den Fokus
  // zuletzt (auf „Neu laden"), nicht der Auslöser des Blatts.
  const reprintLinks = useReprintLinks();
  const commands = useOrderCommands({
    api,
    ...reprintLinks.options,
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
    reprintNotices: amend?.changedBon !== undefined,
  });
  const { layer, stale, ackFailure, lock, toast, dismissToast, blockedSaid } = commands;
  const reprint = useDetailReprint({
    layer,
    selectedId: selected?.id ?? null,
    canRecord: amend?.changedBon !== undefined,
    openReprint: commands.openReprint,
    updateReprint: commands.updateReprint,
    onSettled: reloadAfterCommand,
    onSettledElsewhere: (closing) => commands.closeLayerSaying(reprintDoneText(closing)),
    // Die Bestellung ist fort: Das Blatt zeigt „nicht mehr vorhanden“ still, also sagt die Übersicht es an.
    onGoneElsewhere: () => commands.closeLayerSaying(ORDER_GONE_TEXT),
    linkRef: reprintLinks.linkRef,
  });
  useLinkedReprint(reprintLinks, reprint);
  const onNoticeExpired = useNoticeHeldBack(layer?.kind === 'reprint');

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
    if (endOrderId !== null && !endEntryRef.current && endPendingRef.current === null) {
      // Löst das Grund-Blatt den Pflicht-Hinweis ab, geht dessen Eintrag gerade zurück: erst danach anlegen.
      const pending = pushWhenSettled(endLayerEntry(endOrderId), () => {
        endPendingRef.current = null;
        endEntryRef.current = true;
      });
      endPendingRef.current = pending;
      if (pending === null) endEntryRef.current = true;
    } else if (endOrderId === null && endPendingRef.current !== null) {
      endPendingRef.current();
      endPendingRef.current = null;
    } else if (endOrderId === null && endEntryRef.current) {
      endEntryRef.current = false;
      // Über den gemeinsamen Merker: Geht im selben Zug der Pflicht-Hinweis auf, wartet sein Eintrag auf diesen Schritt.
      stepBackShared();
    }
  }, [endOrderId, endPendingRef]);
  useEffect(() => {
    if (addressOrderId !== null && addressOrderId !== selectedId && !addressBusy) closeLayer();
  }, [addressOrderId, addressBusy, selectedId, closeLayer]);

  // Das Detailblatt allein liest nur und kommt nach einem Neuladen aus der Adresse wieder; jede Ebene darauf
  // (Rückfrage, Storno mit Freitext, Adresse nachtragen) liegt nur im Arbeitsspeicher.
  useWorkHold(layer !== null);
  // Jede Ebene ist ein modaler Dialog über Liste und Blatt: Bis sie zu ist, hörte niemand eine Ansage zum Druck.
  useHoldPrintSaid(layer !== null);

  const callbackLayer = useOverviewCallbacks({
    callbacks,
    timezone,
    offline: isOffline(connection),
    contentRef,
    headingRef,
    onSessionExpired: reportExpired,
    onOpenOrder: openOrder,
    toastShown: toast !== null,
    onDismissToast: dismissToast,
  });

  const covered = sheetOpen || layer !== null || callbackLayer.open;
  useEffect(() => {
    onCoverChange?.(covered);
  }, [covered, onCoverChange]);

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

  const nothingToday = isNothingToday(state, done, connection);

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
        <StandingNote
          message={commands.standing}
          onClose={commands.dismissStanding}
          focusAfter={reloadButtonRef}
        />
        {printView === undefined ? null : (
          <PrintStatusNotes
            status={printStatus}
            unknownSince={printView.unknownSince}
            timezone={timezone}
            onOpen={openOrder}
            fallbackFocusRef={headingRef}
            page="orders"
          />
        )}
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
              incompleteCount={incompleteCountOf(state.list, done)}
              listOutdated={state.outdated && !isOffline(connection)}
              announcement={state.announcement}
              announceId={state.announceId}
              failedSaid={failedSaid}
            />
          </>
        ) : null}
        {/* Auch ohne geladene Bestellungen: Ein Anrufer wartet unabhängig davon. */}
        {callbackLayer.section}
        {state.kind === 'ready' ? (
          <>
            {nothingToday ? (
              <NoOrdersToday callersWaiting={callbackLayer.waiting} />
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
            <DoneFoot
              done={done?.count ?? null}
              onShowToday={onShowToday}
              callbacks={callbackLayer.resolved}
            />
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
          layer={sheetLayerOf(layer)}
          onAdvance={commands.openConfirm}
          onEnd={commands.openEnd}
          onAcknowledge={commands.acknowledgeSheet}
          onAddress={commands.openAddress}
          onAmend={amend === undefined ? undefined : commands.openAmend}
          onNote={amend === undefined ? undefined : commands.openNote}
          onTime={amend === undefined ? undefined : commands.openTime}
          businessDay={businessDay}
          acknowledgeFailure={ackFailure?.orderId === selected.id ? ackFailure.failure : null}
          notice={sheetNotice(ackFailure, reprint.warning, selected.id)}
          onLoaded={reprint.onLoaded}
          onNotFound={reprint.onNotFound}
          reloadKey={commands.sheetReloadKey + reprint.reloads}
          onAcknowledgeSlotChange={commands.onAcknowledgeSlotChange}
          lock={lock}
          connection={connection}
          blockedSaid={sheetSaid(blockedSaid, reprint.said)}
          printingApi={printingApi}
          printStatus={knownStatus}
        />
      ) : null}
      <OrderLayers
        commands={commands}
        onReprintClosed={reprint.onReprintClosed}
        onNoticeChanged={reprint.onNoticeChanged}
        onReprintSending={reprint.onReprintSending}
        onReprintExpiredChange={onNoticeExpired}
        onAmendClosed={reprint.onAmendClosed}
        amend={amend}
        timezone={timezone}
        connection={connection}
        onSessionExpired={onSessionExpired}
        onShowAreaChoice={onShowAreaChoice}
        printer={knownStatus?.printer ?? null}
      />
      {callbackLayer.layers}
      <NoOrdersSaid callersWaiting={nothingToday ? callbackLayer.waiting : 'unknown'} />
      <div className="toast-region" role="status">
        {toast !== null ? <Toast key={toast.id} text={toast.text} onDone={dismissToast} /> : null}
      </div>
    </>
  );
}

function sheetLayerOf(layer: ReturnType<typeof useOrderCommands>['layer']): SheetLayer {
  if (layer === null) return 'top';
  return layer.kind === 'confirm' || layer.kind === 'reprint' ? 'covered' : 'hidden';
}

function isNothingToday(
  state: ViewState,
  done: DoneToday | null,
  connection: ConnectionStatus,
): boolean {
  return (
    state.kind === 'ready' &&
    state.list.orders.length === 0 &&
    state.list.incomplete.length === 0 &&
    !state.list.truncated &&
    !state.outdated &&
    connection === 'online' &&
    done !== null &&
    done.count === 0 &&
    done.incompleteIds.length === 0
  );
}

// Bestellungen, die sich nicht anzeigen lassen; eine aus beiden Listen zählt einmal.
function incompleteCountOf(list: OpenOrdersResponse, done: DoneToday | null): number {
  return new Set([...list.incomplete.map((item) => item.id), ...(done?.incompleteIds ?? [])]).size;
}

type Cancel = () => void;

// Wartende Verlaufsschritte der Übersicht. Geht sie, legt keiner davon mehr etwas an oder springt zurück.
function usePendingSteps() {
  const endPendingRef = useRef<Cancel | null>(null);
  const closePendingRef = useRef<Cancel | null>(null);
  const openPendingRef = useRef<Cancel | null>(null);
  useEffect(
    () => () => {
      for (const ref of [endPendingRef, closePendingRef, openPendingRef]) {
        ref.current?.();
        ref.current = null;
      }
    },
    [],
  );
  return { endPendingRef, closePendingRef, openPendingRef };
}

// Der Schritt beim Schließen des Detailblatts: über den eigenen Eintrag (und den des Grund-Blatts) zurück, nach einem
// Start aus der Adresse auf dessen Eintrag zurück, sonst die Adresse ohne Bestellung ersetzen.
function closeStep(
  pushed: boolean,
  endEntry: boolean,
  clearOnPopRef: RefObject<boolean>,
): () => void {
  if (pushed) return () => stepBackShared(endEntry ? -2 : -1);
  if (endEntry) {
    return () => {
      clearOnPopRef.current = true;
      stepBackShared();
    };
  }
  return () => window.history.replaceState(null, '', urlWithoutOrder());
}

// Ein Verlaufsschritt der Übersicht, erst wenn ein eigener Rücksprung angekommen ist (`whenSettled`).
function stepWhenSettled(step: () => void, pendingRef: RefObject<Cancel | null>): Cancel | null {
  return whenSettled(() => {
    pendingRef.current = null;
    step();
  });
}

// Hinweise im Detailblatt: der Fehler beim Quittieren und die Aufforderung, den Fahrer selbst zu informieren, wenn der
// Pflicht-Hinweis nicht protokolliert ist oder werden kann (`useDetailReprint`).
function sheetNotice(
  ackFailure: Parameters<typeof sheetAckNotice>[0],
  warning: string | null,
  orderId: string,
) {
  const ack = sheetAckNotice(ackFailure, orderId);
  if (warning === null) return ack;
  return (
    <>
      {ack}
      <p className="warn-note">{warning}</p>
    </>
  );
}

// Was die Status-Region des Blatts sagt: ein gesperrter Befehl, sonst die Aufforderung zum Pflicht-Hinweis, die kein
// Dialog gesagt hat (`reprintSaid`). Die Region steht von Anfang an im Blatt; ein Vorleser sagt ihre Meldung an.
function sheetSaid(blocked: BlockedSaid | null, reprintSaid: string | null): BlockedSaid | null {
  if (blocked?.where === 'sheet') return blocked;
  return reprintSaid === null ? null : { id: 0, text: reprintSaid, where: 'sheet' };
}
