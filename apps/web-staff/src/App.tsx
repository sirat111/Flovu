import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { PersonForDevice, SessionInfo } from '@fluvo/schemas';
import { NavBar } from './NavBar';
import { createAuthApi, type AuthApi, type LoginResult } from './api/auth';
import {
  clearDeviceCode,
  readDeviceCode,
  takeDeviceCodeFromFragment,
  writeDeviceCode,
} from './device-token';

// Anmelde-Oberflaeche der Annahme-PWA (ADR 0025/0036/0037, Prototyp annahme-anmelden). Ein Bildschirm
// je Zustand: Laden, Verbindungs-/Startfehler, Einrichten, Code bestaetigen, Speicher nicht moeglich,
// „nicht eingerichtet", Anmelden (Personen + PIN), Sitzung wird geladen, angemeldete Huelle. Jeder
// Fehlerweg ist sichtbar mit „Erneut versuchen" — nie ein ewiger Spinner, nie ein toter Knopf. Die API
// wird hereingereicht (Standard: echtes fetch). Geraete-Code und PIN stehen nie in URL/Log.

const PIN_MIN = 4; // Anmelden ab 4 Ziffern (ADR 0025)
const PIN_MAX = 6;

type PinError =
  'invalid' | 'locked' | 'throttled' | 'network' | 'timeout' | 'bad_request' | 'error';
type LoadError = 'throttled' | 'bad_request' | 'network' | 'timeout' | 'error';
type ConnectVariant = 'network' | 'timeout' | 'error';
type PeopleState = 'loading' | readonly PersonForDevice[];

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
    }
  | { readonly screen: 'entering'; readonly error: ConnectVariant | null }
  | {
      readonly screen: 'shell';
      readonly session: SessionInfo;
      readonly loggingOut: boolean;
      readonly logoutError: boolean;
    };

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
  | { readonly type: 'logout_pending' }
  | { readonly type: 'logout_failed' };

function signinBase(expired: boolean): State {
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
  };
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'restart':
      return { screen: 'loading' };
    case 'start_ok':
    case 'to_shell':
      return { screen: 'shell', session: action.session, loggingOut: false, logoutError: false };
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
    if (action.type === 'logout_pending') return { ...state, loggingOut: true, logoutError: false };
    if (action.type === 'logout_failed') return { ...state, loggingOut: false, logoutError: true };
    return state;
  }

  if (state.screen !== 'signin') return state;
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

// Anmeldezeit in der Zeitzone des Restaurants (Server liefert signed_in_at als UTC-ISO + timezone).
function sinceLabel(signedInAt: string, timezone: string): string {
  return new Intl.DateTimeFormat('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  }).format(new Date(signedInAt));
}

function BrandMark() {
  return (
    <svg className="brand__mark" viewBox="52 70 104 30" aria-hidden="true" focusable="false">
      <path d="M60 92 Q82 70 104 92 T148 92" fill="none" strokeWidth="6" strokeLinecap="round" />
      <circle cx="60" cy="92" r="6" />
      <circle cx="104" cy="92" r="6" />
      <circle cx="148" cy="92" r="6" />
    </svg>
  );
}

function Brand() {
  return (
    <span className="brand">
      <BrandMark />
      <span className="brand__word">fluvo</span>
      <span className="visually-hidden">, Annahme</span>
    </span>
  );
}

function UserIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
    </svg>
  );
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

function NoteIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5M12 16h.01" />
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

function Shell({
  session,
  loggingOut,
  logoutError,
  onLogout,
  headingRef,
}: {
  readonly session: SessionInfo;
  readonly loggingOut: boolean;
  readonly logoutError: boolean;
  readonly onLogout: () => void;
  readonly headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const since = sinceLabel(session.signed_in_at, session.timezone);
  return (
    <div className="app-shell has-nav">
      <header className="appbar">
        <Brand />
        <p className="appbar__who">
          <UserIcon />
          <b>{session.user.display_name}</b>
          <span>seit {since}</span>
        </p>
        <button type="button" className="btn appbar__out" aria-busy={loggingOut} onClick={onLogout}>
          Nicht du? Abmelden
        </button>
      </header>
      <main className="empty">
        <h1 ref={headingRef} tabIndex={-1}>
          Alles im Fluss. Noch keine Bestellung heute.
        </h1>
        <p>Neue Bestellungen erscheinen hier, sobald sie eingehen.</p>
        {logoutError ? (
          <div className="note note--error" role="alert">
            <NoteIcon />
            <div>
              <b>Abmelden hat nicht geklappt.</b>
              <span>Noch angemeldet. Bitte erneut auf „Abmelden“ tippen.</span>
            </div>
          </div>
        ) : null}
      </main>
      <NavBar current="orders" />
    </div>
  );
}

function PersonTile({
  person,
  selected,
  onPick,
}: {
  readonly person: PersonForDevice;
  readonly selected: boolean;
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

export interface AppProps {
  readonly api?: AuthApi;
}

const defaultApi = createAuthApi();

export function App({ api = defaultApi }: AppProps) {
  const [state, dispatch] = useReducer(reducer, { screen: 'loading' });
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
      const session = await api.getSession();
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
      const result = await api.listPeople(code);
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
      if (retryingAfterTimeout) {
        const session = await api.getSession();
        if (session.status === 'ok') {
          dispatch({ type: 'to_shell', session: session.session });
          return;
        }
      }
      const result = await api.login(code, selectedId, pin);
      dispatch({ type: 'login_result', generation, result });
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
      const session = await api.getSession();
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

  // Rückkehr an das Tablet (Fenster-Fokus): Sitzung erneut prüfen. Abgelaufen → Anmeldeseite mit
  // Hinweis; noch gültig → Kopf aktualisieren.
  const inShell = state.screen === 'shell';
  useEffect(() => {
    if (!inShell) return;
    let cancelled = false;
    const handler = () => {
      void (async () => {
        const session = await api.getSession();
        if (cancelled) return;
        if (session.status === 'unauthenticated') dispatch({ type: 'to_signin', expired: true });
        else if (session.status === 'ok') dispatch({ type: 'to_shell', session: session.session });
      })();
    };
    window.addEventListener('focus', handler);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', handler);
    };
  }, [inShell, api]);

  // Fokus bei jedem Flächenwechsel auf die Hauptüberschrift/den Hinweis der neuen Fläche. Der Schlüssel
  // umfasst die Unterzustände (Fehler/abgelaufen), damit der Fokus auch dann umzieht.
  const screenKey =
    state.screen === 'signin'
      ? `signin:${state.peopleError ?? (state.expired ? 'expired' : 'list')}`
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
        target = shellHeadingRef.current;
        break;
      case 'signin':
        target =
          state.peopleError !== null
            ? peopleErrorRef.current
            : state.expired
              ? expiredNoteRef.current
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
        loggingOut={state.loggingOut}
        logoutError={state.logoutError}
        onLogout={() => void logout()}
        headingRef={shellHeadingRef}
      />
    );
  }

  // screen === 'signin'
  const { people, peopleError, selectedId, pin, error, expired, submitting } = state;
  const selected =
    people !== 'loading' ? (people.find((p) => p.user_id === selectedId) ?? null) : null;
  const reason = pin.length < PIN_MIN ? `Der PIN hat mindestens ${PIN_MIN} Ziffern.` : null;
  const blocked = reason !== null || submitting;

  return (
    <div className="app-shell">
      <header className="appbar">
        <Brand />
      </header>
      {expired ? (
        <div className="notes">
          <div className="note note--info" role="status" ref={expiredNoteRef} tabIndex={-1}>
            <NoteIcon />
            <div>
              <b>Bitte neu anmelden.</b>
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
    </div>
  );
}

function SetupScreen({
  emptySubmit,
  headingRef,
  onSubmit,
  onEmpty,
}: {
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
