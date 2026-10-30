import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import type { PersonForDevice, SessionInfo } from '@fluvo/schemas';
import { Shell } from './Shell';
import { createNewOrderApi, type NewOrderApi } from './api/new-order';
import { createHealthApi, type HealthApi } from './api/health';
import { DEFAULT_TIMEOUT_MS } from './api/http';
import { isOffline, type ConnectionStatus } from './connectivity/connectivity';
import { createTransportSignal, type TransportSignal } from './connectivity/transport-signal';
import { useConnectivity, type ConnectivityTicker } from './connectivity/use-connectivity';
import { NO_OUTAGE_MARKS, nextOutageMarks, type OutageMarks } from './new-order/outage-marks';
import { newDraftId } from './new-order/order-draft';
import {
  hasPendingSubmission,
  useDraftsStore,
  type DraftsStore,
} from './new-order/use-drafts-store';
import { ErrorBoundary } from './ErrorBoundary';
import {
  createAuthApi,
  type AuthApi,
  type GetSessionResult,
  type ListPeopleResult,
  type LoginResult,
} from './api/auth';
import {
  createOrdersApi,
  type DayOrdersApi,
  type DaySearchApi,
  type OrderHistoryApi,
  type OrdersApi,
} from './api/orders';
import { Brand, NoteIcon, UserIcon } from './icons';
import {
  clearDeviceCode,
  readDeviceCode,
  takeDeviceCodeFromFragment,
  writeDeviceCode,
} from './device-token';
import { NavBar, type NavPerson } from './NavBar';
import { formatClock } from './orders/format';
import { readOrderIdFromUrl } from './orders/order-url';
import { pathForView, viewFromPath, type ShellView } from './view-url';

// Anmelde-Oberflaeche der Annahme-PWA (ADR 0025/0036/0037, Prototyp annahme-anmelden). Ein Bildschirm
// je Zustand: Laden, Verbindungs-/Startfehler, Einrichten, Code bestaetigen, Speicher nicht moeglich,
// „nicht eingerichtet", Anmelden (Personen + PIN), Sitzung wird geladen, angemeldete Huelle. Die
// Anmeldeseite gibt es auch bei bestehender Sitzung als Personenwechsel (Prototyp, Zustand „wechsel"):
// mit Hinweis, wer angemeldet ist, Abmelden-Knopf und der Leiste zurück zur Übersicht. Jeder
// Fehlerweg ist sichtbar mit „Erneut versuchen" — nie ein ewiger Spinner, nie ein toter Knopf. Die API
// wird hereingereicht (Standard: echtes fetch). Geraete-Code und PIN stehen nie in URL/Log.

const PIN_MIN = 4; // Anmelden ab 4 Ziffern (ADR 0025)
const PIN_MAX = 6;

type PinError =
  'invalid' | 'locked' | 'throttled' | 'network' | 'timeout' | 'bad_request' | 'error';
type LoadError = 'throttled' | 'bad_request' | 'network' | 'timeout' | 'error';
type ConnectVariant = 'network' | 'timeout' | 'error';
type PeopleState = 'loading' | readonly PersonForDevice[];

// Bestehende Sitzung, von der aus der Personenwechsel geöffnet wurde. Zurück zur Übersicht braucht
// keinen Serveraufruf; meldet sich jemand an, ersetzt der Server die Sitzung des Geräts.
interface ActiveSession {
  readonly session: SessionInfo;
  readonly loggingOut: boolean;
  readonly logoutError: boolean;
}

type State =
  | { readonly screen: 'loading' }
  | { readonly screen: 'start_error'; readonly variant: ConnectVariant }
  | { readonly screen: 'setup'; readonly emptySubmit: boolean }
  | { readonly screen: 'storage_unavailable' }
  | { readonly screen: 'confirm_code'; readonly incoming: string }
  | { readonly screen: 'device_unknown' }
  | {
      readonly screen: 'signin';
      readonly people: PeopleState;
      readonly peopleError: LoadError | null;
      readonly selectedId: string | null;
      readonly pin: string;
      readonly error: PinError | null;
      readonly expired: boolean;
      readonly submitting: boolean;
      // Zählt jede Auswahländerung; ein Login-Ergebnis zählt nur, wenn der Zähler noch stimmt — so
      // gewinnt kein Ergebnis eines abgebrochenen Versuchs (ADR 0037, Review).
      readonly generation: number;
      readonly active: ActiveSession | null;
    }
  | { readonly screen: 'entering'; readonly error: ConnectVariant | null }
  | { readonly screen: 'shell'; readonly session: SessionInfo };

type Action =
  | { readonly type: 'restart' }
  | { readonly type: 'start_ok'; readonly session: SessionInfo }
  | { readonly type: 'start_error'; readonly variant: ConnectVariant }
  | { readonly type: 'need_setup' }
  | { readonly type: 'setup_empty' }
  | { readonly type: 'storage_unavailable' }
  | { readonly type: 'confirm_code'; readonly incoming: string }
  | { readonly type: 'to_device_unknown' }
  | { readonly type: 'to_signin'; readonly expired: boolean }
  | { readonly type: 'people_loaded'; readonly people: readonly PersonForDevice[] }
  | { readonly type: 'people_failed'; readonly error: LoadError }
  | { readonly type: 'retry_people' }
  | { readonly type: 'select'; readonly id: string }
  | { readonly type: 'unpick' }
  | { readonly type: 'digit'; readonly d: string }
  | { readonly type: 'del' }
  | { readonly type: 'submitting' }
  | { readonly type: 'login_result'; readonly generation: number; readonly result: LoginResult }
  | { readonly type: 'entering_failed'; readonly variant: ConnectVariant }
  | { readonly type: 'retry_entering' }
  | { readonly type: 'to_shell'; readonly session: SessionInfo }
  | { readonly type: 'switch_person' }
  | { readonly type: 'back_to_shell' }
  | { readonly type: 'logout_pending' }
  | { readonly type: 'logout_failed' };

function signinBase(expired: boolean, active: ActiveSession | null = null): State {
  return {
    screen: 'signin',
    people: 'loading',
    peopleError: null,
    selectedId: null,
    pin: '',
    error: null,
    expired,
    submitting: false,
    generation: 0,
    active,
  };
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'restart':
      return { screen: 'loading' };
    case 'start_ok':
    case 'to_shell':
      return { screen: 'shell', session: action.session };
    case 'start_error':
      return { screen: 'start_error', variant: action.variant };
    case 'need_setup':
      return { screen: 'setup', emptySubmit: false };
    case 'storage_unavailable':
      return { screen: 'storage_unavailable' };
    case 'confirm_code':
      return { screen: 'confirm_code', incoming: action.incoming };
    case 'to_device_unknown':
      return { screen: 'device_unknown' };
    case 'to_signin':
      return signinBase(action.expired);
    default:
      break;
  }

  if (state.screen === 'setup' && action.type === 'setup_empty') {
    return { ...state, emptySubmit: true };
  }

  if (state.screen === 'entering') {
    if (action.type === 'entering_failed') return { ...state, error: action.variant };
    if (action.type === 'retry_entering') return { ...state, error: null };
    return state;
  }

  if (state.screen === 'shell') {
    if (action.type === 'switch_person') {
      return signinBase(false, { session: state.session, loggingOut: false, logoutError: false });
    }
    return state;
  }

  if (state.screen !== 'signin') return state;
  const active = state.active;
  if (active !== null) {
    if (action.type === 'back_to_shell') return { screen: 'shell', session: active.session };
    if (action.type === 'logout_pending') {
      return { ...state, active: { ...active, loggingOut: true, logoutError: false } };
    }
    if (action.type === 'logout_failed') {
      return { ...state, active: { ...active, loggingOut: false, logoutError: true } };
    }
  }
  switch (action.type) {
    case 'people_loaded':
      return { ...state, people: action.people, peopleError: null };
    case 'people_failed':
      return { ...state, peopleError: action.error };
    case 'retry_people':
      return { ...state, people: 'loading', peopleError: null };
    case 'select':
      return {
        ...state,
        selectedId: action.id,
        pin: '',
        error: null,
        submitting: false,
        generation: state.generation + 1,
      };
    case 'unpick':
      return {
        ...state,
        selectedId: null,
        pin: '',
        error: null,
        submitting: false,
        generation: state.generation + 1,
      };
    case 'digit':
      if (state.submitting || state.pin.length >= PIN_MAX) return state;
      return {
        ...state,
        pin: state.pin + action.d,
        error: state.error === 'invalid' ? null : state.error,
      };
    case 'del':
      if (state.submitting) return state;
      return { ...state, pin: state.pin.slice(0, -1) };
    case 'submitting':
      return { ...state, submitting: true, error: null };
    case 'login_result':
      // Ergebnis eines abgebrochenen Versuchs (Person gewechselt) verwerfen.
      if (action.generation !== state.generation) return state;
      if (action.result.status === 'ok') return { screen: 'entering', error: null };
      return { ...state, submitting: false, pin: '', error: action.result.status };
    default:
      return state;
  }
}

function CheckIcon() {
  return (
    <svg
      className="icon person__check"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 13l4 4L19 7" />
    </svg>
  );
}

const PIN_ERROR_TEXT: Record<PinError, { readonly title: string; readonly detail: string }> = {
  invalid: { title: 'PIN stimmt nicht.', detail: 'Noch einmal eingeben.' },
  locked: {
    title: 'Zu viele falsche Versuche.',
    detail: 'Anmelden ist gesperrt. In 5 Minuten noch einmal versuchen.',
  },
  throttled: { title: 'Zu viele Versuche.', detail: 'Einen Moment warten und erneut versuchen.' },
  network: { title: 'Keine Verbindung.', detail: 'Anmelden geht erst wieder mit Internet.' },
  timeout: { title: 'Das hat zu lange gedauert.', detail: 'Bitte erneut versuchen.' },
  bad_request: { title: 'Anmelden nicht möglich.', detail: 'Bitte erneut versuchen.' },
  error: { title: 'Etwas ist schiefgelaufen.', detail: 'Bitte erneut versuchen.' },
};

const LOAD_ERROR_TEXT: Record<LoadError, { readonly title: string; readonly detail: string }> = {
  network: {
    title: 'Keine Verbindung.',
    detail: 'Die Personen ließen sich nicht laden. Mit Internet erneut versuchen.',
  },
  throttled: { title: 'Zu viele Versuche.', detail: 'Einen Moment warten und erneut versuchen.' },
  timeout: {
    title: 'Das hat zu lange gedauert.',
    detail: 'Die Personen ließen sich nicht laden. Bitte erneut versuchen.',
  },
  bad_request: {
    title: 'Etwas ist schiefgelaufen.',
    detail: 'Die Personen ließen sich nicht laden.',
  },
  error: {
    title: 'Etwas ist schiefgelaufen.',
    detail: 'Die Personen ließen sich nicht laden.',
  },
};

const CONNECT_TEXT: Record<ConnectVariant, { readonly title: string; readonly detail: string }> = {
  network: {
    title: 'Keine Verbindung.',
    detail: 'Sobald wieder Internet da ist, erneut versuchen.',
  },
  timeout: {
    title: 'Das hat zu lange gedauert.',
    detail: 'Bitte erneut versuchen.',
  },
  error: { title: 'Etwas ist schiefgelaufen.', detail: 'Bitte erneut versuchen.' },
};

function PersonTile({
  person,
  selected,
  signedIn,
  onPick,
}: {
  readonly person: PersonForDevice;
  readonly selected: boolean;
  readonly signedIn: boolean;
  readonly onPick: () => void;
}) {
  // Person wechseln bleibt auch während eines laufenden Logins möglich; ein veraltetes Ergebnis wird
  // über die Generation verworfen (Review), statt die Auswahl zu sperren.
  return (
    <li>
      <button type="button" className="person" aria-pressed={selected} onClick={onPick}>
        <UserIcon />
        <span className="person__name">
          {person.display_name}
          {person.role === 'owner' ? <small>Inhaber</small> : null}
          {signedIn ? <small>angemeldet</small> : null}
        </span>
        {selected ? (
          <>
            <CheckIcon />
            <span className="visually-hidden">, gewählt</span>
          </>
        ) : null}
      </button>
    </li>
  );
}

// Die nächste Person beginnt in der Übersicht unter `/`, ohne Blatt und ohne Ansicht der vorigen.
function startAtOverview(): void {
  const elsewhere =
    readOrderIdFromUrl() !== null || viewFromPath(window.location.pathname) !== 'orders';
  if (elsewhere) window.history.replaceState(null, '', pathForView('orders'));
}

export interface AppProps {
  readonly api?: AuthApi;
  readonly ordersApi?: OrdersApi;
  readonly dayOrdersApi?: DayOrdersApi;
  readonly daySearchApi?: DaySearchApi;
  readonly orderHistoryApi?: OrderHistoryApi;
  readonly newOrderApi?: NewOrderApi;
  // Takt der Sitzungsprüfung, solange die Hülle steht: ruft `onTick` regelmäßig, liefert ein Ende.
  // Hereingereicht, damit Tests den Takt selbst schlagen.
  readonly sessionTicker?: SessionTicker;
  // Meldungen der Anfragen an den Verbindungszustand; die Standard-APIs melden an das Standard-Signal.
  readonly transport?: TransportSignal;
  // Prüfung der Erreichbarkeit, wenn eine Anfrage scheitert oder solange offline.
  readonly healthApi?: HealthApi;
  // Takt der Prüfungen, solange offline; hereingereicht, damit Tests ihn schlagen.
  readonly connectivityTicker?: ConnectivityTicker;
  // Verzögerung der Kurzansage, wenn die Hülle schon im Ausfall erscheint; ohne Angabe die der Hülle.
  readonly outageSayDelayMs?: number;
}

export type SessionTicker = (onTick: () => void) => () => void;

// Ein Kiosk-Tablet verliert nie den Fokus: alle 5 Minuten die Sitzung leicht nachfragen, damit Ablauf und
// Wechsel des Geschäftstags auch ohne Fokuswechsel ankommen.
const SESSION_CHECK_MS = 5 * 60 * 1000;
const defaultSessionTicker: SessionTicker = (onTick) => {
  const timer = setInterval(onTick, SESSION_CHECK_MS);
  return () => clearInterval(timer);
};

const defaultTransport = createTransportSignal();
const defaultApi = createAuthApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOrdersApi = createOrdersApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultNewOrderApi = createNewOrderApi(fetch, DEFAULT_TIMEOUT_MS, Date.now, defaultTransport);
const defaultHealthApi = createHealthApi();

// Offene Eingaben gehören dem Tablet, nicht der Sitzung: sie überstehen Personenwechsel und neue
// Anmeldung, weil die Hülle dabei aushängt, die App aber bleibt (nur im Arbeitsspeicher). Der Speicher
// liegt über der Fehlergrenze der Bildschirme: stürzt eine Ansicht ab, bleiben Entwürfe und die Warnung
// beim Verlassen der Seite erhalten. Ebenso der Verbindungszustand (ADR 0013), die Marken der Eingaben,
// die während einer Störung offen waren, und „Verbindung wieder da“ bis „Alles nachgetragen“: sie
// überstehen den Wechsel der Ansicht, Personenwechsel und neue Anmeldung.
export function App(props: AppProps) {
  const drafts = useDraftsStore(newDraftId);
  const connection = useConnectivity({
    health: props.healthApi ?? defaultHealthApi,
    transport: props.transport ?? defaultTransport,
    ticker: props.connectivityTicker,
  });
  const [outageMarks, setOutageMarks] = useState(NO_OUTAGE_MARKS);
  const nextMarks = nextOutageMarks(outageMarks, drafts.state.drafts, connection);
  if (nextMarks !== outageMarks) setOutageMarks(nextMarks);
  // Wieder online nach einer Störung (abgeleitet beim Zeichnen); ein neuer Ausfall nimmt es zurück.
  const [seenConnection, setSeenConnection] = useState(connection);
  const [reconnected, setReconnected] = useState(false);
  if (seenConnection !== connection) {
    setSeenConnection(connection);
    if (isOffline(connection)) setReconnected(false);
    else if (connection === 'online' && isOffline(seenConnection)) setReconnected(true);
  }
  const recovered = useCallback(() => setReconnected(false), []);
  return (
    <ErrorBoundary canReturn>
      <AppScreens
        {...props}
        drafts={drafts}
        connection={connection}
        outageMarks={nextMarks}
        reconnected={reconnected}
        onRecovered={recovered}
      />
    </ErrorBoundary>
  );
}

function AppScreens({
  api = defaultApi,
  ordersApi = defaultOrdersApi,
  dayOrdersApi = defaultOrdersApi,
  daySearchApi = defaultOrdersApi,
  orderHistoryApi = defaultOrdersApi,
  newOrderApi = defaultNewOrderApi,
  sessionTicker = defaultSessionTicker,
  drafts,
  connection,
  outageMarks,
  reconnected,
  onRecovered,
  outageSayDelayMs,
}: AppProps & {
  readonly drafts: DraftsStore;
  readonly connection: ConnectionStatus;
  readonly outageMarks: OutageMarks;
  readonly reconnected: boolean;
  readonly onRecovered: () => void;
}) {
  const [state, dispatch] = useReducer(reducer, { screen: 'loading' });
  // Muss das Tablet neu eingerichtet werden, gehören die Eingaben zu keinem Gerät mehr: verwerfen. Ein
  // Personenwechsel oder eine neue Anmeldung lässt sie stehen.
  const { clear: clearDrafts } = drafts;
  const deviceReset =
    state.screen === 'setup' ||
    state.screen === 'device_unknown' ||
    state.screen === 'confirm_code';
  // Schon im ersten Zeichnen des Bildschirms (vor dem Leeren im Effekt) und danach.
  const resetWhilePending =
    deviceReset && (hasPendingSubmission(drafts.state) || drafts.clearedWhilePending);
  useEffect(() => {
    if (deviceReset) clearDrafts();
  }, [deviceReset, clearDrafts]);
  // Eingaben mit Kundenangaben bleiben höchstens bis zum Ende des Geschäftstags. Den Tag meldet der
  // Server mit jeder Sitzung (Start, Anmeldung, Rückkehr ans Tablet); eine eigene Uhr gibt es dafür nicht.
  const { observeBusinessDay } = drafts;
  const businessDay = state.screen === 'shell' ? state.session.business_day : null;
  useEffect(() => {
    if (businessDay !== null) observeBusinessDay(businessDay);
  }, [businessDay, observeBusinessDay]);
  const bootedRef = useRef(false);

  // Fokus-Ziele je Fläche (fluvo-accessibility: Fokus bei jedem Flächenwechsel führen).
  const startErrorRef = useRef<HTMLHeadingElement>(null);
  const setupHeadingRef = useRef<HTMLHeadingElement>(null);
  const storageRef = useRef<HTMLHeadingElement>(null);
  const confirmRef = useRef<HTMLHeadingElement>(null);
  const deviceUnknownRef = useRef<HTMLHeadingElement>(null);
  // Zeigt mal auf den Lade-Status (<p>), mal auf die Fehler-Überschrift (<h1>) — darum ein Callback-Ref.
  const enteringRef = useRef<HTMLElement | null>(null);
  const setEnteringRef = (element: HTMLElement | null): void => {
    enteringRef.current = element;
  };
  const shellHeadingRef = useRef<HTMLHeadingElement>(null);
  const peopleHeadingRef = useRef<HTMLHeadingElement>(null);
  const expiredNoteRef = useRef<HTMLDivElement>(null);
  const switchNoteRef = useRef<HTMLDivElement>(null);
  const peopleErrorRef = useRef<HTMLDivElement>(null);
  const pinHeadingRef = useRef<HTMLHeadingElement>(null);

  // Start: Fragment einmal lesen (und sofort aus der Adresse entfernen), dann die Sitzung prüfen.
  useEffect(() => {
    if (state.screen !== 'loading') return;
    if (!bootedRef.current) {
      bootedRef.current = true;
      const incoming = takeDeviceCodeFromFragment();
      if (incoming !== null) {
        const stored = readDeviceCode();
        if (stored === null) {
          if (!writeDeviceCode(incoming)) {
            dispatch({ type: 'storage_unavailable' });
            return;
          }
        } else if (stored !== incoming) {
          dispatch({ type: 'confirm_code', incoming });
          return;
        }
      }
    }
    let cancelled = false;
    void (async () => {
      let session: GetSessionResult;
      try {
        session = await api.getSession();
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, ein Fehler mit „Erneut versuchen".
        if (!cancelled) dispatch({ type: 'start_error', variant: 'error' });
        return;
      }
      if (cancelled) return;
      if (session.status === 'ok') dispatch({ type: 'start_ok', session: session.session });
      else if (session.status === 'unauthenticated') {
        // „Nicht eingerichtet" (Server erreichbar, keine Sitzung, kein Code) von „keine Verbindung"
        // unterscheiden: ein Netz-/Serverfehler fällt NICHT auf den Einrichtungsweg (ADR 0037, Review).
        if (readDeviceCode() === null) dispatch({ type: 'need_setup' });
        else dispatch({ type: 'to_signin', expired: false });
      } else if (session.status === 'network')
        dispatch({ type: 'start_error', variant: 'network' });
      else if (session.status === 'timeout') dispatch({ type: 'start_error', variant: 'timeout' });
      else dispatch({ type: 'start_error', variant: 'error' });
    })();
    return () => {
      cancelled = true;
    };
  }, [state.screen, api]);

  // Personenliste laden, sobald die Anmeldeseite lädt (Start, Abmelden, abgelaufen, erneut versuchen).
  const peopleLoading =
    state.screen === 'signin' && state.people === 'loading' && state.peopleError === null;
  useEffect(() => {
    if (!peopleLoading) return;
    const code = readDeviceCode();
    if (code === null) {
      dispatch({ type: 'need_setup' });
      return;
    }
    let cancelled = false;
    void (async () => {
      let result: ListPeopleResult;
      try {
        result = await api.listPeople(code);
      } catch {
        if (!cancelled) dispatch({ type: 'people_failed', error: 'error' });
        return;
      }
      if (cancelled) return;
      if (result.status === 'ok') dispatch({ type: 'people_loaded', people: result.people });
      else if (result.status === 'device_unknown') {
        clearDeviceCode();
        dispatch({ type: 'to_device_unknown' });
      } else dispatch({ type: 'people_failed', error: result.status });
    })();
    return () => {
      cancelled = true;
    };
  }, [peopleLoading, api]);

  // Anmelden gegen Doppelklick sperren: der Ref verhindert eine zweite Login-/Sitzungs-Anfrage auch bei
  // zwei Klicks im selben Takt (bevor der Zustand neu rendert); `finally` gibt ihn immer wieder frei.
  const submittingRef = useRef(false);
  const submit = useCallback(async () => {
    if (
      state.screen !== 'signin' ||
      state.selectedId === null ||
      state.pin.length < PIN_MIN ||
      state.submitting ||
      submittingRef.current
    ) {
      return;
    }
    const code = readDeviceCode();
    if (code === null) {
      dispatch({ type: 'need_setup' });
      return;
    }
    const generation = state.generation;
    const retryingAfterTimeout = state.error === 'timeout';
    const selectedId = state.selectedId;
    const pin = state.pin;
    submittingRef.current = true;
    dispatch({ type: 'submitting' });
    try {
      // Nach einer Zeitüberschreitung kann serverseitig schon eine Sitzung bestehen (der Login kam
      // evtl. durch, nur die Antwort nicht). Erst prüfen, sonst doppelte Sitzung / Hänger (Review).
      // Beim Personenwechsel lebt die vorige Sitzung noch: nur eine Sitzung der gewählten Person zählt.
      if (retryingAfterTimeout) {
        const session = await api.getSession();
        if (session.status === 'ok' && session.session.user.user_id === selectedId) {
          // Neue Anmeldung ohne „entering“: die Hülle liest ihre Ansicht beim Einhängen aus dem Pfad.
          startAtOverview();
          dispatch({ type: 'to_shell', session: session.session });
          return;
        }
      }
      const result = await api.login(code, selectedId, pin);
      dispatch({ type: 'login_result', generation, result });
    } catch {
      // Unerwarteter Wurf: wie ein Fehlschlag behandeln, damit „Anmeldung läuft…" nicht hängen bleibt.
      dispatch({ type: 'login_result', generation, result: { status: 'error' } });
    } finally {
      submittingRef.current = false;
    }
  }, [state, api]);

  // Nach erfolgreichem Login den Kopf laden; schlägt das fehl, ein sichtbarer Hinweis statt stiller
  // Rückkehr zur Liste.
  const enteringPending = state.screen === 'entering' && state.error === null;
  useEffect(() => {
    if (!enteringPending) return;
    let cancelled = false;
    void (async () => {
      let session: GetSessionResult;
      try {
        session = await api.getSession();
      } catch {
        if (!cancelled) dispatch({ type: 'entering_failed', variant: 'error' });
        return;
      }
      if (cancelled) return;
      if (session.status === 'ok') dispatch({ type: 'to_shell', session: session.session });
      else if (session.status === 'network')
        dispatch({ type: 'entering_failed', variant: 'network' });
      else if (session.status === 'timeout')
        dispatch({ type: 'entering_failed', variant: 'timeout' });
      else dispatch({ type: 'entering_failed', variant: 'error' });
    })();
    return () => {
      cancelled = true;
    };
  }, [enteringPending, api]);

  // Hardware-Tastatur am PIN-Feld. Enter übernimmt nur, wenn der Fokus NICHT auf einem Knopf liegt
  // (sonst löst der Knopf seine eigene Handlung aus, wie im Prototyp).
  const onPinPad = state.screen === 'signin' && state.selectedId !== null;
  useEffect(() => {
    if (!onPinPad) return;
    const handler = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (/^[0-9]$/.test(event.key)) dispatch({ type: 'digit', d: event.key });
      else if (event.key === 'Backspace') dispatch({ type: 'del' });
      else if (event.key === 'Enter') {
        if (document.activeElement instanceof HTMLButtonElement) return;
        event.preventDefault();
        void submit();
      } else if (event.key === 'Escape') dispatch({ type: 'unpick' });
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onPinPad, submit]);

  // Abmelden gegen Doppelklick sperren: der Ref verhindert eine zweite Anfrage auch bei schnellem
  // Doppeltippen (bevor der Zustand neu rendert); aria-busy macht das für Vorleser sichtbar (Review).
  const loggingOutRef = useRef(false);
  const logout = useCallback(async () => {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    dispatch({ type: 'logout_pending' });
    try {
      const result = await api.logout();
      if (result.status === 'ok' || result.status === 'unauthenticated')
        dispatch({ type: 'to_signin', expired: false });
      else dispatch({ type: 'logout_failed' });
    } catch {
      // Unerwarteter Wurf des Adapters: wie ein fehlgeschlagenes Abmelden behandeln (bleibt angemeldet).
      dispatch({ type: 'logout_failed' });
    } finally {
      // Immer freigeben — der Knopf darf auch bei einem Wurf nie tot bleiben (Review).
      loggingOutRef.current = false;
    }
  }, [api]);

  // Ein Lesezugriff der Übersicht meldet 401: wie bei der erneuten Sitzungsprüfung zur Anmeldeseite
  // mit Hinweis.
  const sessionExpired = useCallback(() => dispatch({ type: 'to_signin', expired: true }), []);

  // Vom Personenwechsel zurück in eine Ansicht der Hülle, ohne Neuladen: die Adresse zuerst, denn die
  // Hülle liest ihre Ansicht beim Einhängen aus dem Pfad.
  const backToShell = (view: ShellView) => {
    const path = pathForView(view);
    if (window.location.pathname !== path) window.history.pushState(null, '', path);
    dispatch({ type: 'back_to_shell' });
  };

  // Rückkehr an das Tablet (Fenster-Fokus, wieder sichtbar) und Takt: Sitzung erneut prüfen. Abgelaufen →
  // Anmeldeseite mit Hinweis; noch gültig → Kopf und Geschäftstag aktualisieren.
  // Layout-Effekt: ein gewöhnlicher Effekt hängt die Zuhörer erst nach dem Zeichnen an; eine Rückkehr
  // in diesem Spalt ginge verloren und die Hülle bliebe trotz abgelaufener Sitzung stehen.
  const inShell = state.screen === 'shell';
  useLayoutEffect(() => {
    if (!inShell) return;
    let cancelled = false;
    const handler = () => {
      void (async () => {
        let session: GetSessionResult;
        try {
          session = await api.getSession();
        } catch {
          // Nur eine zusätzliche Prüfung: wirft sie, bleibt die Hülle, wie sie ist; die nächste
          // Rückkehr oder der nächste Abruf der Übersicht prüft erneut.
          return;
        }
        if (cancelled) return;
        if (session.status === 'unauthenticated') dispatch({ type: 'to_signin', expired: true });
        else if (session.status === 'ok') dispatch({ type: 'to_shell', session: session.session });
      })();
    };
    const onVisible = () => {
      if (document.visibilityState !== 'hidden') handler();
    };
    window.addEventListener('focus', handler);
    document.addEventListener('visibilitychange', onVisible);
    const stopTicker = sessionTicker(handler);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', handler);
      document.removeEventListener('visibilitychange', onVisible);
      stopTicker();
    };
  }, [inShell, api, sessionTicker]);

  // Personenwechsel ohne offenes Ziffernfeld: Escape führt zurück zur Übersicht (wie „Bestellungen“).
  // Bei offenem Ziffernfeld nimmt Escape erst die Person zurück (Handler oben).
  const onSwitchList =
    state.screen === 'signin' && state.active !== null && state.selectedId === null;
  useEffect(() => {
    if (!onSwitchList) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dispatch({ type: 'back_to_shell' });
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onSwitchList]);

  // Sitzungsende (Abmelden, abgelaufen) oder neue Anmeldung: die nächste Person beginnt in der
  // Übersicht unter `/` — ohne das Blatt und ohne die Ansicht der vorigen. Der Personenwechsel allein
  // beendet keine Sitzung; dort bleibt die Adresse für den Weg zurück stehen.
  const sessionChanges =
    (state.screen === 'signin' && state.active === null) || state.screen === 'entering';
  // Auch an `state.screen`: die Zurück-Taste auf der Anmeldeseite kann die Adresse danach wieder auf
  // `/heute` oder ein Blatt stellen; beim Übergang zu „entering“ wird sie erneut zurückgesetzt.
  useEffect(() => {
    if (sessionChanges) startAtOverview();
  }, [sessionChanges, state.screen]);

  // Fokus bei jedem Flächenwechsel auf die Hauptüberschrift/den Hinweis der neuen Fläche. Der Schlüssel
  // umfasst die Unterzustände (Fehler/abgelaufen), damit der Fokus auch dann umzieht.
  const screenKey =
    state.screen === 'signin'
      ? `signin:${state.peopleError ?? (state.expired ? 'expired' : state.active !== null ? 'switch' : 'list')}`
      : state.screen === 'entering'
        ? `entering:${state.error ?? 'pending'}`
        : state.screen === 'start_error'
          ? `start_error:${state.variant}`
          : state.screen;
  useEffect(() => {
    let target: HTMLElement | null = null;
    switch (state.screen) {
      case 'start_error':
        target = startErrorRef.current;
        break;
      case 'setup':
        target = setupHeadingRef.current;
        break;
      case 'storage_unavailable':
        target = storageRef.current;
        break;
      case 'confirm_code':
        target = confirmRef.current;
        break;
      case 'device_unknown':
        target = deviceUnknownRef.current;
        break;
      case 'entering':
        target = enteringRef.current;
        break;
      case 'shell':
        // Öffnet die Hülle mit einem Blatt (Neuladen auf `?order=`), hat dessen Überschrift den Fokus
        // schon; die Hauptüberschrift darf ihn ihr nicht nehmen.
        if (document.activeElement?.closest('[role="dialog"]')) break;
        target = shellHeadingRef.current;
        break;
      case 'signin':
        target =
          state.peopleError !== null
            ? peopleErrorRef.current
            : state.expired
              ? expiredNoteRef.current
              : state.active !== null
                ? switchNoteRef.current
                : peopleHeadingRef.current;
        break;
      default:
        break;
    }
    target?.focus();
    // Nur beim Flächenwechsel; `screenKey` fasst die relevanten Unterzustände.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenKey]);

  // Innerhalb der Anmeldeseite: Person antippen → Fokus auf die PIN-Überschrift (schmal ist die
  // Personenspalte dann verdeckt); „Andere Person" → zurück auf die Personen-Überschrift.
  const previousSelectedId = useRef<string | null>(null);
  const selectedForFocus = state.screen === 'signin' ? state.selectedId : null;
  useEffect(() => {
    if (state.screen !== 'signin') {
      previousSelectedId.current = null;
      return;
    }
    const now = selectedForFocus;
    const before = previousSelectedId.current;
    if (now !== null && before === null) pinHeadingRef.current?.focus();
    else if (now === null && before !== null) peopleHeadingRef.current?.focus();
    previousSelectedId.current = now;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedForFocus]);

  if (state.screen === 'loading') {
    return (
      <div className="app-shell">
        <header className="appbar">
          <Brand />
        </header>
        <main className="empty">
          <p role="status">Einen Moment…</p>
        </main>
      </div>
    );
  }

  if (state.screen === 'start_error') {
    const text = CONNECT_TEXT[state.variant];
    return (
      <div className="app-shell">
        <header className="appbar">
          <Brand />
        </header>
        <main className="empty">
          <h1 ref={startErrorRef} tabIndex={-1}>
            {text.title}
          </h1>
          <p>{text.detail}</p>
          <div className="empty__acts">
            <button
              type="button"
              className="btn btn--primary btn--big"
              onClick={() => dispatch({ type: 'restart' })}
            >
              Erneut versuchen
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (state.screen === 'storage_unavailable') {
    return (
      <div className="app-shell">
        <header className="appbar">
          <Brand />
        </header>
        <main className="empty">
          <h1 ref={storageRef} tabIndex={-1}>
            Dieses Tablet kann den Code nicht dauerhaft speichern.
          </h1>
          <p>
            Das geht oft im privaten Modus nicht. Das Tablet im normalen Modus öffnen oder den
            privaten Modus beenden, dann erneut einrichten.
          </p>
          <div className="empty__acts">
            <button
              type="button"
              className="btn btn--primary btn--big"
              onClick={() => dispatch({ type: 'need_setup' })}
            >
              Erneut einrichten
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (state.screen === 'confirm_code') {
    const incoming = state.incoming;
    return (
      <div className="app-shell">
        <header className="appbar">
          <Brand />
        </header>
        <main className="empty">
          <h1 ref={confirmRef} tabIndex={-1}>
            Neuen Geräte-Code übernehmen?
          </h1>
          <p>
            Dieser Link enthält einen anderen Geräte-Code als den gespeicherten. Nur übernehmen,
            wenn das Tablet neu eingerichtet werden soll.
          </p>
          <div className="empty__acts">
            <button
              type="button"
              className="btn btn--primary btn--big"
              onClick={() => {
                if (writeDeviceCode(incoming)) dispatch({ type: 'restart' });
                else dispatch({ type: 'storage_unavailable' });
              }}
            >
              Neuen Code übernehmen
            </button>
            <button
              type="button"
              className="btn btn--big"
              onClick={() => dispatch({ type: 'restart' })}
            >
              Alten Code behalten
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (state.screen === 'setup') {
    return (
      <div className="app-shell">
        <header className="appbar">
          <Brand />
        </header>
        <SetupScreen
          pendingHint={resetWhilePending}
          emptySubmit={state.emptySubmit}
          headingRef={setupHeadingRef}
          onSubmit={(code) => {
            if (writeDeviceCode(code)) dispatch({ type: 'to_signin', expired: false });
            else dispatch({ type: 'storage_unavailable' });
          }}
          onEmpty={() => dispatch({ type: 'setup_empty' })}
        />
      </div>
    );
  }

  if (state.screen === 'device_unknown') {
    return (
      <div className="app-shell">
        <header className="appbar">
          <Brand />
        </header>
        <main className="empty">
          <h1 ref={deviceUnknownRef} tabIndex={-1}>
            Dieses Tablet ist nicht als Annahme-Gerät eingerichtet.
          </h1>
          <ResetPendingNote shown={resetWhilePending} afterSetup={false} />
          <p>
            Ohne eingerichtetes Gerät geht Anmelden nicht, auch nicht mit dem richtigen PIN. Der
            Inhaber richtet das Tablet ein. Wurde es gesperrt, etwa nach einem Verlust, wird es dort
            neu eingerichtet.
          </p>
        </main>
      </div>
    );
  }

  if (state.screen === 'entering') {
    return (
      <div className="app-shell">
        <header className="appbar">
          <Brand />
        </header>
        <main className="empty">
          {state.error === null ? (
            <p role="status" ref={setEnteringRef} tabIndex={-1}>
              Anmeldung läuft…
            </p>
          ) : (
            <>
              <h1 ref={setEnteringRef} tabIndex={-1}>
                {CONNECT_TEXT[state.error].title}
              </h1>
              <p>Die Anmeldung hat geklappt, aber der Start lädt gerade nicht.</p>
              <div className="empty__acts">
                <button
                  type="button"
                  className="btn btn--primary btn--big"
                  onClick={() => dispatch({ type: 'retry_entering' })}
                >
                  Erneut versuchen
                </button>
              </div>
            </>
          )}
        </main>
      </div>
    );
  }

  if (state.screen === 'shell') {
    return (
      <Shell
        session={state.session}
        onSwitchPerson={() => dispatch({ type: 'switch_person' })}
        ordersApi={ordersApi}
        dayOrdersApi={dayOrdersApi}
        daySearchApi={daySearchApi}
        orderHistoryApi={orderHistoryApi}
        newOrderApi={newOrderApi}
        drafts={drafts}
        connection={connection}
        outageMarks={outageMarks}
        reconnected={reconnected}
        onRecovered={onRecovered}
        {...(outageSayDelayMs === undefined ? {} : { outageSayDelayMs })}
        onSessionExpired={sessionExpired}
        headingRef={shellHeadingRef}
      />
    );
  }

  // screen === 'signin'
  const { people, peopleError, selectedId, pin, error, expired, submitting, active } = state;
  const selected =
    people !== 'loading' ? (people.find((p) => p.user_id === selectedId) ?? null) : null;
  const reason = pin.length < PIN_MIN ? `Der PIN hat mindestens ${PIN_MIN} Ziffern.` : null;
  const blocked = reason !== null || submitting;

  return (
    <div className={active !== null ? 'app-shell has-nav' : 'app-shell'}>
      <header className="appbar">
        <Brand />
      </header>
      {active !== null ? (
        <SwitchNotes active={active} noteRef={switchNoteRef} onLogout={() => void logout()} />
      ) : null}
      {expired ? (
        <div className="notes">
          {/* Fokusziel, keine Live-Region: beides zusammen würde den Hinweis doppelt ansagen. */}
          <div
            className="note note--info"
            role="group"
            aria-labelledby="expired-note-title"
            ref={expiredNoteRef}
            tabIndex={-1}
          >
            <NoteIcon />
            <div>
              <b id="expired-note-title">Bitte neu anmelden.</b>
              <span>Eine Anmeldung gilt aus Sicherheitsgründen höchstens 24 Stunden.</span>
            </div>
          </div>
        </div>
      ) : null}
      <main className={`signin ${selectedId !== null ? 'signin--pin' : 'signin--people'}`}>
        <h1 className="visually-hidden">Anmelden</h1>

        <section className="panel panel--people" aria-labelledby="h-people">
          <h2 id="h-people" ref={peopleHeadingRef} tabIndex={-1}>
            Wer arbeitet jetzt?
          </h2>
          {peopleError !== null ? (
            // Benannter Bereich (aria-labelledby auf den Titel): wird beim Fokus vorgelesen (Review).
            <div
              className="note note--error"
              role="group"
              aria-labelledby="people-error-title"
              ref={peopleErrorRef}
              tabIndex={-1}
            >
              <NoteIcon />
              <div>
                <b id="people-error-title">{LOAD_ERROR_TEXT[peopleError].title}</b>
                <span>{LOAD_ERROR_TEXT[peopleError].detail}</span>
              </div>
              <div className="note__acts">
                <button
                  type="button"
                  className="btn"
                  onClick={() => dispatch({ type: 'retry_people' })}
                >
                  Erneut versuchen
                </button>
              </div>
            </div>
          ) : people === 'loading' ? (
            <p role="status">Personen werden geladen…</p>
          ) : people.length === 0 ? (
            <p className="panel__hint">
              Noch niemand angelegt. Der Inhaber legt jede Person mit Namen und PIN an.
            </p>
          ) : (
            <ul className="people">
              {people.map((person) => (
                <PersonTile
                  key={person.user_id}
                  person={person}
                  selected={person.user_id === selectedId}
                  signedIn={active !== null && person.user_id === active.session.user.user_id}
                  onPick={() => dispatch({ type: 'select', id: person.user_id })}
                />
              ))}
            </ul>
          )}
          <p className="panel__hint">
            Den eigenen Namen antippen, dann den PIN eingeben. PIN vergessen: Der Inhaber setzt ihn
            neu.
          </p>
        </section>

        <section
          className="panel panel--pin"
          aria-label={selected === null ? 'PIN' : undefined}
          aria-labelledby={selected === null ? undefined : 'h-pin'}
        >
          {selected === null ? (
            <div className="pin__wait">
              <UserIcon />
              <b>Zuerst den eigenen Namen antippen.</b>
              <span>Dann erscheint hier das Ziffernfeld.</span>
            </div>
          ) : (
            <>
              <div className="pin__head">
                <h2 id="h-pin" ref={pinHeadingRef} tabIndex={-1}>
                  PIN für {selected.display_name}
                </h2>
                <button
                  type="button"
                  className="btn pin__back"
                  onClick={() => dispatch({ type: 'unpick' })}
                >
                  Andere Person
                </button>
              </div>

              <div className="dots" aria-hidden="true">
                {Array.from({ length: Math.max(PIN_MIN, pin.length) }, (_, index) => (
                  <span key={index} className={`dot${index < pin.length ? ' dot--on' : ''}`} />
                ))}
              </div>
              {/* Dauerhafte Live-Regionen (Prototyp): Ziffernzahl höflich, Fehler als alert — nie frisch
                  eingefügt, damit Vorleser sie zuverlässig ansagen. */}
              <div className="visually-hidden" aria-live="polite">
                {pin.length > 0
                  ? `${pin.length} ${pin.length === 1 ? 'Ziffer' : 'Ziffern'} eingegeben`
                  : ''}
              </div>
              <div className="visually-hidden" role="alert">
                {error !== null
                  ? `${PIN_ERROR_TEXT[error].title} ${PIN_ERROR_TEXT[error].detail}`
                  : ''}
              </div>

              {error !== null ? (
                // Sichtbar für Sehende; die Ansage macht die dauerhafte alert-Region oben, damit der
                // Fehler nicht doppelt vorgelesen wird (Review).
                <div className="note note--error" aria-hidden="true">
                  <NoteIcon />
                  <div>
                    <b>{PIN_ERROR_TEXT[error].title}</b>
                    <span>{PIN_ERROR_TEXT[error].detail}</span>
                  </div>
                </div>
              ) : null}

              <div className="keys" role="group" aria-label="Ziffernfeld">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((digit) => (
                  <button
                    key={digit}
                    type="button"
                    className="btn"
                    onClick={() => dispatch({ type: 'digit', d: String(digit) })}
                  >
                    {digit}
                  </button>
                ))}
                <button
                  type="button"
                  className="btn key--word"
                  onClick={() => dispatch({ type: 'del' })}
                >
                  Löschen
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => dispatch({ type: 'digit', d: '0' })}
                >
                  0
                </button>
                <button
                  type="button"
                  className="btn btn--primary key--word"
                  aria-disabled={blocked}
                  aria-busy={submitting}
                  aria-describedby={reason !== null ? 'pin-reason' : undefined}
                  onClick={() => void submit()}
                >
                  Anmelden
                </button>
              </div>
              {submitting ? (
                <p className="panel__hint">Anmeldung läuft…</p>
              ) : reason !== null ? (
                <p className="panel__hint" id="pin-reason">
                  {reason}
                </p>
              ) : null}
            </>
          )}
        </section>
      </main>
      {active !== null ? (
        <NavBar
          current="person"
          person={personOf(active.session)}
          onSwitchPerson={() => undefined}
          onShowOrders={() => backToShell('orders')}
          onShowToday={() => backToShell('today')}
        />
      ) : null}
    </div>
  );
}

function personOf(session: SessionInfo): NavPerson {
  return {
    name: session.user.display_name,
    sinceLabel: formatClock(session.signed_in_at, session.timezone),
  };
}

// Hinweis auf dem Personenwechsel (Prototyp annahme-anmelden, Zustand „wechsel"): wer angemeldet ist,
// was eine neue Anmeldung bewirkt, und Abmelden ohne neue Anmeldung.
function SwitchNotes({
  active,
  noteRef,
  onLogout,
}: {
  readonly active: ActiveSession;
  readonly noteRef: React.RefObject<HTMLDivElement | null>;
  readonly onLogout: () => void;
}) {
  const { name, sinceLabel } = personOf(active.session);
  return (
    <div className="notes">
      {active.logoutError ? (
        <div className="note note--error" role="alert">
          <NoteIcon />
          <div>
            <b>Abmelden hat nicht geklappt.</b>
            <span>{`${name} ist noch angemeldet. Bitte erneut versuchen.`}</span>
          </div>
        </div>
      ) : null}
      {/* Fokusziel, keine Live-Region: beides zusammen würde den Hinweis doppelt ansagen. */}
      <div
        className="note note--info"
        role="group"
        aria-labelledby="switch-note-title"
        ref={noteRef}
        tabIndex={-1}
      >
        <UserIcon />
        <div>
          <b id="switch-note-title">{`${name} ist angemeldet seit ${sinceLabel}.`}</b>
          <span>{`Wer sich jetzt anmeldet, übernimmt das Tablet; ${name} wird abgemeldet.`}</span>
        </div>
        <div className="note__acts">
          <button
            type="button"
            className="btn"
            aria-busy={active.loggingOut}
            // aria-disabled statt disabled: der Fokus bleibt auf dem Knopf, auch wenn das Abmelden
            // scheitert; doppelte Anfragen verhindert zusätzlich die App.
            aria-disabled={active.loggingOut ? true : undefined}
            onClick={active.loggingOut ? undefined : onLogout}
          >
            {`${name} abmelden`}
          </button>
        </div>
      </div>
    </div>
  );
}

// Beim Neu-Einrichten war eine Anlage unterwegs oder ungeklärt; ihre Eingabe ist mit dem Gerät verworfen.
// Ohne Personendaten: nur, was zu tun ist — passend zum Bildschirm. Die Live-Region steht von Anfang an
// im Baum, damit der Hinweis angesagt wird.
function ResetPendingNote({
  shown,
  afterSetup,
}: {
  readonly shown: boolean;
  // Einrichten-Bildschirm: der Weg führt über Einrichten und Anmelden.
  readonly afterSetup: boolean;
}) {
  return (
    <div role="status">
      {shown ? (
        <p className="note note--warning">
          {afterSetup
            ? 'Eine Bestellung war noch nicht geklärt. Nach dem Einrichten und Anmelden zuerst in der Übersicht prüfen, ob sie schon da ist — nur wenn nicht, neu aufnehmen.'
            : 'Eine Bestellung war noch nicht geklärt. Sobald das Tablet wieder eingerichtet ist, zuerst in der Übersicht prüfen, ob sie schon da ist — nur wenn nicht, neu aufnehmen.'}
        </p>
      ) : null}
    </div>
  );
}

function SetupScreen({
  pendingHint,
  emptySubmit,
  headingRef,
  onSubmit,
  onEmpty,
}: {
  readonly pendingHint: boolean;
  readonly emptySubmit: boolean;
  readonly headingRef: React.RefObject<HTMLHeadingElement | null>;
  readonly onSubmit: (code: string) => void;
  readonly onEmpty: () => void;
}) {
  const [code, setCode] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <main className="empty">
      <h1 ref={headingRef} tabIndex={-1}>
        Tablet einrichten
      </h1>
      <ResetPendingNote shown={pendingHint} afterSetup />
      <p>
        Dieses Tablet ist noch nicht als Annahme-Gerät hinterlegt. Den Geräte-Code aus der
        Einrichtung hier einfügen; danach erscheinen die Personen zum Anmelden.
      </p>
      <form
        className="setup__form"
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = code.trim();
          if (trimmed.length > 0) onSubmit(trimmed);
          else {
            // Leeres Absenden: Feld markieren, Fokus hinein, Hinweis als Ansage (Review).
            onEmpty();
            inputRef.current?.focus();
          }
        }}
      >
        <div className="field">
          <label className="field__label" htmlFor="device-code">
            Geräte-Code
          </label>
          <input
            id="device-code"
            ref={inputRef}
            className="field__input"
            type="text"
            autoComplete="off"
            aria-invalid={emptySubmit}
            aria-describedby="device-code-hint"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <p
            className="field__hint"
            id="device-code-hint"
            {...(emptySubmit ? { role: 'alert' } : {})}
          >
            {emptySubmit
              ? 'Bitte den Geräte-Code einfügen.'
              : 'Der Code wurde beim Einrichten einmal angezeigt.'}
          </p>
        </div>
        <button type="submit" className="btn btn--primary btn--big">
          Einrichten
        </button>
      </form>
    </main>
  );
}
