import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  type Dispatch,
} from 'react';
import type { CallbackTicketList, CallbackTicketView } from '@fluvo/schemas';
import type { CallbackTicketsApi } from '../api/callback-tickets';
import {
  BACKGROUND_POLL_MS,
  useBackgroundPoll,
  type PollAnswer,
} from '../connectivity/use-background-poll';
import { reportClientError } from '../error-report/client-error-report';
import { useReloadOnRevision, type ReloadOutcome } from '../live/use-reload-on-revision';
import { useServerClock } from '../orders/order-clock';
import { useWorkHold } from '../pwa/work-holds';
import {
  INITIAL_CALLBACKS,
  callbacksReducer,
  hasLeftList,
  openCountOf,
  visibleTickets,
  type CallbackAction,
  type CallbackSaid,
  type ResolveFailureKind,
} from './callback-state';

// Offene Rückruf-Zettel, einmal für die ganze Hülle: abgefragt im Takt des Druckzustands, dazu „Erledigt“. Am Server
// gilt Erledigt endgültig (ADR 0074 B4); deshalb bleibt es erst am Tablet und geht hinaus, wenn „Rückgängig“ abgelaufen
// ist (`commit`). Wer vorher die Ansicht, den Tab oder die Person wechselt oder einen weiteren Zettel erledigt, hat sich
// entschieden: Dann geht es sofort hinaus statt verloren. Scheitert es erst nach „Person wechseln“, sagt es niemand mehr;
// der Zettel bleibt am Server offen und steht bei der nächsten Person wieder in der Liste.
//
// Nummer, Name und Adresse bleiben im Arbeitsspeicher dieser Hülle (Regel 8).

export const CALLBACKS_POLL_MS = BACKGROUND_POLL_MS;

const LIST_ROUTE = '/api/callback-tickets';
const RESOLVE_ROUTE = '/api/callback-tickets/:id/resolve';

const FAILED: ReloadOutcome = { status: 'failed' };

function outcomeOf(
  result: Awaited<ReturnType<CallbackTicketsApi['getCallbackTickets']>>,
): ReloadOutcome {
  if (result.status === 'ok') return { status: 'loaded' };
  if (result.status === 'session_expired') return { status: 'stopped' };
  return { status: 'failed', retryAfterSeconds: result.retryAfterSeconds };
}

export interface CallbackTicketsOptions {
  readonly onSessionExpired?: (() => void) | undefined;
  readonly offline?: boolean | undefined;
  // Die Verbindung wird gerade geprüft: Der Takt fragt weiter, wiederholt wird ein gescheitertes Nachladen so lange nicht.
  readonly checking?: boolean | undefined;
  // Die Übersicht ist nicht zu sehen.
  readonly paused?: boolean | undefined;
  // Kennung des Stands am Server (Live-Meldung); eine andere lädt die Liste sofort nach.
  readonly revision?: string | null | undefined;
  // Neue Zettel, die schon angesagt sind.
  readonly heard?: ReadonlySet<string> | undefined;
}

export interface CallbackTicketsView {
  // Am längsten wartend zuerst, ohne eben erledigte.
  readonly open: readonly CallbackTicketView[];
  // Ältere offene, die der Server nur zählt.
  readonly openMore: number;
  readonly openCount: number;
  // Am Tablet erledigt, auch wenn der Server noch nichts davon weiß.
  readonly hidden: ReadonlySet<string>;
  readonly resolved: readonly CallbackTicketView[];
  readonly fresh: ReadonlySet<string>;
  // Uhr des Servers; `null`, solange keine Liste da ist.
  readonly nowMs: number | null;
  readonly unknownSince: string | null;
  readonly said: CallbackSaid | null;
  readonly failures: ReadonlyMap<string, ResolveFailureKind>;
  // Der Server nennt den Zettel nicht mehr offen.
  readonly hasLeft: (ticket: CallbackTicketView) => boolean;
  // Eben erledigt, „Rückgängig“ noch möglich.
  readonly undoTicket: CallbackTicketView | null;
  readonly markOpened: (ticketId: string) => void;
  readonly resolve: (ticket: CallbackTicketView) => void;
  readonly undo: () => void;
  // „Rückgängig“ ist vorbei: das Erledigen geht an den Server. Ohne etwas Offenes folgenlos.
  readonly commit: () => void;
}

// Die Liste der Zettel: im Takt abgefragt, dazu sofort, wenn der Server eine andere Kennung nennt (ADR 0076). Scheitert
// dieses Nachladen, folgt von selbst ein neuer Versuch (`useReloadOnRevision`), ohne auf den Takt zu warten.
function useTicketList(
  api: CallbackTicketsApi | undefined,
  dispatch: Dispatch<CallbackAction>,
  {
    onSessionExpired,
    offline = false,
    paused = false,
    checking = false,
    revision = null,
    heard,
  }: CallbackTicketsOptions,
) {
  // Vor der Abfrage, damit eine Abfrage aus demselben Zug schon die neue Kennung kennt.
  const revisionRef = useRef(revision);
  useLayoutEffect(() => {
    revisionRef.current = revision;
  });
  // Jede geglückte Abfrage, gleich aus welchem Anlass, hat die Kennung geladen, die bei ihrem Beginn bekannt war.
  const noteLoadedRef = useRef<(loaded: string | null) => void>(() => undefined);
  // Die laufende Abfrage: welche Kennung sie kannte und wie sie ausgeht.
  const askingRef = useRef<{
    readonly known: string | null;
    readonly outcome: Promise<ReloadOutcome>;
  } | null>(null);
  const ask = useMemo(
    () =>
      api === undefined
        ? undefined
        : async (): Promise<PollAnswer<CallbackTicketList>> => {
            const known = revisionRef.current;
            const request = api.getCallbackTickets();
            const asking = { known, outcome: request.then(outcomeOf, () => FAILED) };
            askingRef.current = asking;
            try {
              const result = await request;
              if (result.status !== 'ok') return result;
              noteLoadedRef.current(known);
              return { status: 'ok', value: result.list };
            } finally {
              if (askingRef.current === asking) askingRef.current = null;
            }
          },
    [api],
  );
  const { unknownSince, refresh, refreshAndWait } = useBackgroundPoll(ask, {
    route: LIST_ROUTE,
    onValue: (list) => dispatch({ type: 'loaded', list, heard }),
    onSessionExpired,
    offline,
    paused,
  });
  // Ruht die Abfrage, zählt das wie ein Fehlschlag: Der nächste Versuch kommt mit wachsendem Abstand; fragt sie
  // inzwischen von selbst wieder, erledigt sich das Nachladen darüber.
  const reloadOnSignal = useCallback(async (): Promise<ReloadOutcome> => {
    // Eine laufende Abfrage, die diese Kennung schon kannte, genügt.
    const asking = askingRef.current;
    if (asking !== null && asking.known === revisionRef.current) return asking.outcome;
    const outcome = await refreshAndWait();
    if (outcome.status === 'ok') return { status: 'loaded' };
    if (outcome.status === 'stopped') return { status: 'stopped' };
    return outcome.status === 'failed' ? outcome : FAILED;
  }, [refreshAndWait]);
  const { noteLoaded } = useReloadOnRevision(revision, reloadOnSignal, {
    blocked: api === undefined || offline || paused || checking,
    loadedAtMount: false,
  });
  useEffect(() => {
    noteLoadedRef.current = noteLoaded;
  });
  return { unknownSince, refresh };
}

export function useCallbackTickets(
  api: CallbackTicketsApi | undefined,
  {
    onSessionExpired,
    offline = false,
    paused = false,
    checking = false,
    revision = null,
    heard,
  }: CallbackTicketsOptions = {},
): CallbackTicketsView {
  const [state, dispatch] = useReducer(callbacksReducer, INITIAL_CALLBACKS);
  const { unknownSince, refresh } = useTicketList(api, dispatch, {
    onSessionExpired,
    offline,
    paused,
    checking,
    revision,
    heard,
  });

  const onExpiredRef = useRef(onSessionExpired);
  const offlineRef = useRef(offline);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
    offlineRef.current = offline;
  });

  // Maßgeblich für `commit`, synchron: Mehrere Anlässe (Frist, Tab, Ansicht) treffen sich, gesendet wird einmal.
  const pendingRef = useRef<string | null>(null);

  const commit = useCallback(() => {
    const ticketId = pendingRef.current;
    if (ticketId === null || api === undefined) return;
    pendingRef.current = null;
    const fail = (kind: ResolveFailureKind) => dispatch({ type: 'failed', ticketId, kind });
    // Die Verbindung ging während der Frist verloren: gar nicht erst senden, dann ist der Ausgang sicher.
    if (offlineRef.current) {
      fail('rejected');
      return;
    }
    dispatch({ type: 'sending', ticketId });
    const send = async () => {
      try {
        const result = await api.resolveCallbackTicket(ticketId);
        switch (result.status) {
          // Schon erledigt oder nicht mehr da: so oder so wartet niemand mehr.
          case 'ok':
          case 'not_found':
            dispatch({ type: 'settled', ticketId });
            break;
          case 'session_expired':
            fail('rejected');
            onExpiredRef.current?.();
            return;
          case 'rejected':
          case 'unclear':
            fail(result.status);
            break;
        }
      } catch (error) {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, ist der Ausgang offen (ADR 0060).
        reportClientError('client.unexpected', { error, route: RESOLVE_ROUTE });
        fail('unclear');
      }
      refresh();
    };
    void send();
  }, [api, refresh]);

  const resolve = useCallback(
    (ticket: CallbackTicketView) => {
      commit();
      pendingRef.current = ticket.ticket_id;
      dispatch({ type: 'resolve', ticket });
    },
    [commit],
  );
  const undo = useCallback(() => {
    if (pendingRef.current === null) return;
    pendingRef.current = null;
    dispatch({ type: 'undo' });
  }, []);
  const markOpened = useCallback((ticketId: string) => dispatch({ type: 'opened', ticketId }), []);

  useEffect(() => {
    if (paused) commit();
  }, [paused, commit]);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') commit();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', commit);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', commit);
      commit();
    };
  }, [commit]);
  useWorkHold(state.undo !== null || state.sending.size > 0);

  const open = useMemo(() => visibleTickets(state), [state]);
  const clock = useServerClock(state.list?.checked_at ?? null, 0, !paused && state.list !== null);
  return {
    open,
    openMore: state.list?.open_more ?? 0,
    openCount: openCountOf(state),
    hidden: state.hidden,
    resolved: state.list?.resolved ?? [],
    fresh: state.fresh,
    nowMs: clock?.nowMs ?? null,
    unknownSince,
    said: state.said,
    failures: state.failures,
    hasLeft: (ticket) => state.hidden.has(ticket.ticket_id) || hasLeftList(state, ticket),
    undoTicket: state.undo,
    markOpened,
    resolve,
    undo,
    commit,
  };
}
