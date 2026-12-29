import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { OpenOrdersResponse } from '@fluvo/schemas';
import type { ListOrdersResult, OrdersApi } from '../api/orders';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import {
  returnedSince,
  stampOf,
  useOutageChanges,
  useReloadOnReturn,
  type OutageChanges,
  type ReloadStamp,
} from '../connectivity/page-reload';
import { useOnVisible } from '../connectivity/use-on-visible';
import { reportClientError } from '../error-report/client-error-report';
import { useReloadOnRevision, type ReloadOutcome } from '../live/use-reload-on-revision';
import { cannotShowText } from './cannot-show-text';
import type { LoadFailureKind } from './OverviewNotes';

// Die offene Liste der Übersicht und die Zahl „Erledigt heute“: Zustand, Abrufe und alle Anlässe zum Neuladen (Öffnen,
// Tipp, Rückkehr in den Tab, Rückkehr der Verbindung, nach einem Befehl, gemeldete Änderung nach ADR 0076). Scheitert
// das Nachladen nach einer gemeldeten Änderung, wiederholt es sich still von selbst (`useReloadOnRevision`): ohne
// „Lädt …“, ohne Ansage, ohne den Fokus zu bewegen.

// Ein Abruf der offenen Liste: Stempel der Verbindungswechsel beim Auslösen und wie sein Scheitern
// angesagt wird — `hand` (Tipp auf „Neu laden“), `command` (nach einem gelungenen Befehl), `null` still.
type Say = 'hand' | 'command';

interface Fetch {
  readonly stamp: ReloadStamp;
  readonly say: Say | null;
}

export type ViewState =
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
      // Stand der Verbindungswechsel beim Abruf dieser Liste.
      readonly loadedStamp: ReloadStamp;
      // Kennung des Stands (ADR 0076), die bei diesem Abruf bekannt war.
      readonly loadedRevision: string | null;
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
  | {
      readonly type: 'loaded';
      readonly list: OpenOrdersResponse;
      readonly revision: string | null;
      readonly announce: boolean;
    }
  | { readonly type: 'failed'; readonly failure: LoadFailureKind }
  // Eine stille Wiederholung ist gescheitert: Die Liste bleibt als nicht aktuell gekennzeichnet, sonst ändert sich
  // nichts, auch keine Ansage.
  | { readonly type: 'failed_quiet' }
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
        loadedStamp: state.fetch.stamp,
        loadedRevision: action.revision,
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
    case 'failed_quiet':
      return state.kind === 'ready' && !state.outdated ? { ...state, outdated: true } : state;
    case 'expired':
      return state.kind === 'ready'
        ? { ...state, reloading: false }
        : { kind: 'expired', fetch: state.fetch };
  }
}

// Kann in der Liste eine neue Bestellung fehlen? Nach einem gescheiterten Neuladen, und bei einem Ausfall oder ohne
// Live-Meldung auch ohne eines: Fasst niemand das Tablet an, lädt nichts neu. Nach der Rückkehr gilt es weiter, bis die
// Liste neu geladen ist. „Wird geprüft“ zählt nicht: Das entscheidet sich in Sekunden, der Satz spränge sonst hin und her.
function useMayMiss(
  state: ViewState,
  now: {
    readonly connection: ConnectionStatus;
    readonly changes: OutageChanges;
    readonly ordersRevision: string | null;
    readonly liveUnknown: boolean;
  },
): boolean {
  // Kommt die Live-Meldung mit einer anderen Kennung zurück, ist die Liste noch die alte. Nur dann: Eine gewöhnliche
  // Änderung ist im Nu geladen und soll den Satz nicht aufblitzen lassen.
  const [liveGap, setLiveGap] = useState(false);
  const behind =
    state.kind === 'ready' &&
    now.ordersRevision !== null &&
    now.ordersRevision !== state.loadedRevision;
  const gap = now.liveUnknown || (liveGap && behind);
  if (gap !== liveGap) setLiveGap(gap);
  return (
    state.kind === 'ready' &&
    (state.outdated ||
      gap ||
      isOffline(now.connection) ||
      returnedSince(state.loadedStamp, now.changes))
  );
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

const STOPPED: ReloadOutcome = { status: 'stopped' };
const SKIPPED: ReloadOutcome = { status: 'skipped' };

// Ein laufender Abruf der offenen Liste.
interface RunningFetch {
  readonly announce: boolean;
  readonly say: Say | null;
  // Stille Wiederholung: Sie hält „Neu laden“ nicht auf.
  readonly quiet: boolean;
  // Kennung des Stands, die beim Auslösen bekannt war.
  readonly revision: string | null;
  outcome: Promise<ReloadOutcome>;
}

export interface DoneToday {
  readonly count: number;
  // Unvollständige erledigte Einträge zählen nicht als erledigt, heute war aber etwas; der Hinweis nennt sie mit.
  readonly incompleteIds: readonly string[];
}

function latestDone(_previous: DoneToday | null, next: DoneToday | null): DoneToday | null {
  return next;
}

// Die Zahl „Erledigt heute“. Fehler blenden sie aus, ohne Fehlerfläche: Die offene Liste ist das Wichtige.
function useDoneCount(api: OrdersApi, mountedRef: RefObject<boolean>, reportExpired: () => void) {
  // Was die erledigte Liste heute sagt; `null`, solange es unbekannt ist.
  // Wie die Liste über einen Reducer gesetzt: das Setzen geschieht erst nach dem Abruf.
  const [done, setDone] = useReducer(latestDone, null);
  const doneRequestRef = useRef(0);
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
  }, [api, mountedRef, reportExpired]);
  return { done, fetchDoneCount };
}

export interface OpenOrdersOptions {
  readonly api: OrdersApi;
  readonly connection: ConnectionStatus;
  readonly ordersRevision: string | null;
  // Der Stand ist seit einer Weile nicht abrufbar, eine Änderung käme also nicht an.
  readonly liveUnknown: boolean;
  readonly onSessionExpired: () => void;
  readonly onOpenListLoaded: (() => void) | undefined;
  readonly onCommandDone: (() => void) | undefined;
}

export interface OpenOrders {
  readonly state: ViewState;
  readonly done: DoneToday | null;
  readonly changes: OutageChanges;
  // Die Verbindung ist zurück, das Neuladen dazu steht noch aus.
  readonly returnPending: boolean;
  // Der Liste kann eine neue Bestellung fehlen.
  readonly mayMiss: boolean;
  readonly reload: () => void;
  readonly reloadAfterCommand: () => void;
  // Meldet die abgelaufene Sitzung einmal nach oben; danach wird nicht mehr geladen.
  readonly reportExpired: () => void;
}

export function useOpenOrders({
  api,
  connection,
  ordersRevision,
  liveUnknown,
  onSessionExpired,
  onOpenListLoaded,
  onCommandDone,
}: OpenOrdersOptions): OpenOrders {
  const changes = useOutageChanges(connection);
  const [state, dispatch] = useReducer(reducer, stampOf(changes), (stamp): ViewState => ({
    kind: 'loading',
    fetch: { stamp, say: null },
  }));
  // Läuft ein Abruf, startet Neu laden keinen zweiten; nur das Ergebnis des jüngsten Abrufs zählt.
  const runningRef = useRef<RunningFetch | null>(null);
  // Vor allen Abrufen dieses Zugs gesetzt: Jeder merkt sich, welche Kennung er kannte.
  const revisionRef = useRef(ordersRevision);
  useLayoutEffect(() => {
    revisionRef.current = ordersRevision;
  });
  // Jeder geglückte Abruf, gleich aus welchem Anlass, hat die Kennung geladen, die bei seinem Beginn bekannt war.
  const noteLoadedRef = useRef<(revision: string | null) => void>(() => undefined);
  const requestRef = useRef(0);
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
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const { done, fetchDoneCount } = useDoneCount(api, mountedRef, reportExpired);

  // `quiet`: stille Wiederholung nach einem gescheiterten Nachladen. Sie zeigt kein „Lädt …“ und sagt nichts an; nur
  // ihr Erfolg ändert, was dasteht.
  const fetchOpen = useCallback(
    (announce: boolean, say: Say | null = null, quiet = false): Promise<ReloadOutcome> => {
      requestRef.current += 1;
      const request = requestRef.current;
      const revision = revisionRef.current;
      const current = () => mountedRef.current && request === requestRef.current;
      const fail = (failure: LoadFailureKind, retryAfterSeconds?: number): ReloadOutcome => {
        dispatch(quiet ? { type: 'failed_quiet' } : { type: 'failed', failure });
        return { status: 'failed', retryAfterSeconds };
      };
      const run = async (): Promise<ReloadOutcome> => {
        try {
          const result = await api.listOrders('open');
          if (!current()) return SKIPPED;
          if (result.status === 'ok') {
            if (result.view !== 'open') return fail('error');
            dispatch({ type: 'loaded', list: result.list, revision, announce });
            noteLoadedRef.current(revision);
            onLoadedRef.current?.();
            return { status: 'loaded' };
          }
          if (result.status === 'session_expired') {
            dispatch({ type: 'expired' });
            reportExpired();
            return STOPPED;
          }
          return fail(failureOf(result.status), result.retryAfterSeconds);
        } catch (error) {
          // Die API wirft vertragsgemäß nicht; tut sie es doch, ist das ein Fehler auf unserer Seite (ADR 0060), und
          // die Seite bleibt nicht im Laden hängen.
          reportClientError('client.unexpected', { error, route: '/api/orders' });
          return current() ? fail('error') : SKIPPED;
        } finally {
          if (runningRef.current === running) runningRef.current = null;
        }
      };
      const running: RunningFetch = {
        announce,
        say,
        quiet,
        revision,
        outcome: Promise.resolve(SKIPPED),
      };
      runningRef.current = running;
      running.outcome = run();
      return running.outcome;
    },
    [api, reportExpired],
  );

  // `announce`: die Hinweise der neuen Liste ansagen. Nach einem Befehl spricht schon der Toast oder der
  // Hinweis; eine zweite Ansage darüber würde Vorleser übertönen. `overtake`: ein laufender Abruf kann
  // vor dem Befehl gestartet sein und den alten Stand bringen; deshalb ein neuer, der ihn verwirft.
  // `say`: wie ein Scheitern angesagt wird; der Stempel gilt ab dem Auslösen.
  const { count: changeCount, backCount } = changes;
  const startReload = useCallback(
    (announce: boolean, overtake = false, say: Say | null = null): Promise<ReloadOutcome> => {
      // Nach dem Sitzungsende wird nicht mehr geladen.
      if (expiredRef.current) return Promise.resolve(STOPPED);
      // Eine stille Wiederholung hält niemanden auf: Ein Tipp oder die Rückkehr in den Tab löst sie ab.
      const running = runningRef.current;
      if (running !== null && !running.quiet && !overtake) return running.outcome;
      dispatch({ type: 'reload', fetch: { stamp: { count: changeCount, backCount }, say } });
      void fetchDoneCount();
      return fetchOpen(announce, say);
    },
    [fetchOpen, fetchDoneCount, changeCount, backCount],
  );

  // Neu laden aus einer Handlung (Knopf, „Erneut versuchen"). Ohne Tipp (Rückkehr in den Tab, Rückkehr
  // der Verbindung) still: keine Ansage der Hinweise, kein angesagtes Scheitern.
  const reload = useCallback(() => {
    void startReload(true, false, 'hand');
  }, [startReload]);
  const reloadOnReturn = useCallback(() => {
    void startReload(false);
  }, [startReload]);
  const reloadAfterCommand = useCallback(() => {
    void startReload(false, true, 'command');
    onCommandDone?.();
  }, [startReload, onCommandDone]);
  const reloadAfterOutage = useCallback(() => {
    void startReload(false, true);
  }, [startReload]);
  // Gemeldete Änderung: Ein laufender Abruf kann den Stand davor bringen. Was an ihm hängt (Tipp auf „Neu laden“,
  // Befehl), übernimmt der neue; für sich ist das Nachladen still. Kannte der laufende Abruf die Kennung schon, genügt
  // er. Eine Wiederholung nach einem Fehlschlag (`retry`) läuft still neben dem, was dasteht.
  const reloadOnSignal = useCallback(
    (retry: boolean): Promise<ReloadOutcome> => {
      if (expiredRef.current) return Promise.resolve(STOPPED);
      const running = runningRef.current;
      if (running !== null && running.revision === revisionRef.current) return running.outcome;
      if (!retry) return startReload(running?.announce ?? false, true, running?.say ?? null);
      void fetchDoneCount();
      return fetchOpen(false, null, true);
    },
    [startReload, fetchOpen, fetchDoneCount],
  );
  // Erstes Laden: der Anfangszustand ist schon „lädt".
  useEffect(() => {
    void fetchOpen(false);
    void fetchDoneCount();
  }, [fetchOpen, fetchDoneCount]);
  // Ohne feststehende Verbindung ruht das Wiederholen: Dann spricht die Hülle, und bei der Rückkehr lädt die Seite
  // ohnehin neu. Auch das erste Laden zählt erst, wenn es geglückt ist; es läuft schon (Effekt darüber).
  const { noteLoaded } = useReloadOnRevision(ordersRevision, reloadOnSignal, {
    blocked: connection !== 'online',
    loadedAtMount: false,
  });
  useEffect(() => {
    noteLoadedRef.current = noteLoaded;
  }, [noteLoaded]);
  const returnPending = useReloadOnReturn(state.fetch.stamp, changes, reloadAfterOutage);

  useOnVisible(reloadOnReturn);
  return {
    state,
    done,
    changes,
    returnPending,
    mayMiss: useMayMiss(state, { connection, changes, ordersRevision, liveUnknown }),
    reload,
    reloadAfterCommand,
    reportExpired,
  };
}
