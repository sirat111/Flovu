import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import type { OutageSnapshot, PersonForDevice, SessionInfo } from '@fluvo/schemas';
import { Shell } from './Shell';
import { createNewOrderApi, type NewOrderApi } from './api/new-order';
import { createOwnerClosingApi, type OwnerClosingApi } from './api/owner-closing';
import { createOwnerDayApi, type OwnerDayApi } from './api/owner-day';
import { createOwnerLogApi, type OwnerLogApi } from './api/owner-log';
import { createOwnerOrderApi, type OwnerOrderApi } from './api/owner-order';
import { createOwnerStaffApi, type OwnerStaffApi } from './api/owner-staff';
import { createOwnerMenuApi, type OwnerMenuApi } from './api/owner-menu';
import { createOwnerZonesApi, type OwnerZonesApi } from './api/owner-zones';
import { createOwnerHoursApi, type OwnerHoursApi } from './api/owner-hours';
import { createHealthApi, type HealthApi } from './api/health';
import { DEFAULT_TIMEOUT_MS } from './api/http';
import { isOffline, type ConnectionStatus } from './connectivity/connectivity';
import { enteringOutageNoticeOf, outageNoticeOf } from './connectivity/outage-notice';
import { SnapshotNotDeletedNote } from './connectivity/ConnectionNotes';
import { OUTAGE_NOTE_ATTRIBUTE, OutageAnnouncer, OutageNote } from './connectivity/OutageNote';
import { createTransportSignal, type TransportSignal } from './connectivity/transport-signal';
import { useConnectivity, type ConnectivityTicker } from './connectivity/use-connectivity';
import { NO_OUTAGE_MARKS, nextOutageMarks, type OutageMarks } from './new-order/outage-marks';
import { draftHoldsWork, newDraftId } from './new-order/order-draft';
import {
  hasPendingSubmission,
  useDraftsStore,
  type DraftsStore,
} from './new-order/use-drafts-store';
import { ActivationScreen } from './activation/ActivationScreen';
import { isActivationPath, takeInvitationTokenFromFragment } from './activation/invitation-token';
import { createInvitationsApi, type InvitationsApi } from './api/invitations';
import { AreaChoice, type DeniedNote } from './area/AreaChoice';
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
  type OrderAmendApi,
  type OrderHistoryApi,
  type OrdersApi,
  type OutageOrdersApi,
} from './api/orders';
import { AlertIcon, Brand, BrandButton, NoteIcon, UserIcon } from './icons';
import {
  clearDeviceCode,
  readDeviceCode,
  takeDeviceCodeFromFragment,
  writeDeviceCode,
} from './device-token';
import { NavBar, type NavPerson } from './NavBar';
import { formatClock } from './orders/format';
import { Toast } from './orders/Toast';
import {
  loadOwnerShellChunk,
  OwnerArea,
  type LoadOwnerShell,
  type OwnerLeave,
} from './owner/OwnerArea';
import { readOrderIdFromUrl } from './orders/order-url';
import { currentDeviceBinding } from './outage/device-binding';
import { createOutageSnapshots, type OutageSnapshots } from './outage/outage-snapshots';
import { OutageSnapshotView } from './outage/OutageSnapshotView';
import type { DeviceBinding, SnapshotStorage } from './outage/snapshot-store';
import { useSnapshotHealth } from './outage/use-snapshot-health';
import type { UpdateStatus } from './pwa/app-update';
import { LooseUpdateNote, UpdateStatusContext } from './pwa/AppVersionNote';
import {
  createWorkHolds,
  useHeldWhile,
  useWorkHold,
  WorkHoldsProvider,
  type WorkHolds,
} from './pwa/work-holds';
import { systemLockClock, useSignInLocks, type LockClock } from './signin-lock';
import {
  isOwnerAreaEntryOf,
  isOwnerPath,
  OWNER_PATH,
  ownerAreaEntry,
  pathForView,
  viewFromPath,
  type ShellView,
} from './view-url';

// Anmelde-Oberflaeche der Annahme-PWA (ADR 0025/0036/0037, Prototyp annahme-anmelden). Ein Bildschirm
// je Zustand: Laden, Verbindungs-/Startfehler, Einrichten, Code bestaetigen, Speicher nicht moeglich,
// „nicht eingerichtet", Aktivierung per Link, Bereichswahl, Anmelden (Personen + PIN), Sitzung wird geladen,
// angemeldete Huelle, Inhaberbereich (ADR 0050), Stand fuer den Internetausfall (nur lesen, ohne Sitzung). Die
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

// Was ein Neuladen auf diesem Bildschirm verlöre. Über alle Bildschirme, damit ein neuer eine Antwort
// braucht. Die Personenliste verliert nichts; eine gewählte Person oder eine Ziffer schon. Der Code aus der
// Rückfrage steht nur noch im Arbeitsspeicher, weil die Adresse ihn beim Start abgibt.
function screenHoldsWork(state: State): boolean {
  switch (state.screen) {
    case 'entering':
    case 'confirm_code':
      return true;
    case 'denying':
      return true;
    // Der Stand liegt auf dem Gerät und kommt beim Neuladen wieder.
    case 'outage_snapshot':
      return false;
    case 'signin':
      return state.selectedId !== null || state.active?.loggingOut === true;
    case 'owner':
      return state.leave === 'pending';
    // Die Wahl ist nur eine Ansicht; eine Sitzung übersteht ein Neuladen, offene Eingaben halten selbst.
    case 'choice':
    // Hält selbst, solange der Token nur im Arbeitsspeicher liegt.
    case 'activation':
    case 'loading':
    case 'start_error':
    case 'setup':
    case 'storage_unavailable':
    case 'device_unknown':
    case 'shell':
      return false;
  }
}

// Fehler, die von einer Störung kommen können (kein Netz, Zeitlimit, 5xx); bei offline/gestört oder
// während der Prüfung ersetzt sie der Störungshinweis. Antworten des Servers (401, 423, 429, 400) bleiben.
type OutageLikeError = 'network' | 'timeout' | 'error';
function isOutageLike(error: LoadError | PinError | null): error is OutageLikeError {
  return error === 'network' || error === 'timeout' || error === 'error';
}

// Warum „Anmelden“ gerade nicht geht, als Satz; `null`, wenn es geht. Ohne Verbindung oder bei gestörtem
// Server kann keine Anmeldung gelingen (Prototyp annahme-anmelden); die Ziffern bleiben bedienbar.
function connectionBlockedReason(connection: ConnectionStatus): string | null {
  if (connection === 'degraded') {
    return 'Server gestört. Anmelden geht erst wieder, wenn der Server antwortet.';
  }
  return connection === 'offline'
    ? 'Keine Verbindung. Anmelden geht erst wieder mit Internet.'
    : null;
}

const LOCKED_REASON = 'Anmelden ist gesperrt. In 5 Minuten noch einmal versuchen.';

function signinBlockedReason(
  connection: ConnectionStatus,
  pin: string,
  locked: boolean,
): string | null {
  const offline = connectionBlockedReason(connection);
  if (offline !== null) return offline;
  if (locked) return LOCKED_REASON;
  return pin.length < PIN_MIN ? `Die PIN hat mindestens ${PIN_MIN} Ziffern.` : null;
}

// Beschreibung der Überschrift auf Start-Fehler und „Anmeldung läuft“ (je nur einer zu sehen).
const START_ERROR_DETAIL_ID = 'start-error-detail';
const ENTERING_DETAIL_ID = 'entering-detail';
const ENTERING_CONTEXT_ID = 'entering-context';
type PeopleState = 'loading' | readonly PersonForDevice[];

// Bestehende Sitzung, von der aus der Personenwechsel geöffnet wurde. Zurück zur Übersicht braucht
// keinen Serveraufruf; meldet sich jemand an, ersetzt der Server die Sitzung des Geräts.
interface ActiveSession {
  readonly session: SessionInfo;
  readonly loggingOut: boolean;
  readonly logoutError: boolean;
}

// In welchen Bereich eine Anmeldung führt. Das ist Führung, kein Recht: Die Rolle kommt aus der Sitzung.
type SignInArea = 'annahme' | 'owner';

// Kurze Bestätigung in der dauerhaften Live-Region; der Schlüssel macht eine Wiederholung zu einer neuen Ansage.
interface ScreenToast {
  readonly text: string;
  readonly key: number;
}

type State =
  | { readonly screen: 'loading' }
  | { readonly screen: 'start_error'; readonly variant: ConnectVariant }
  | { readonly screen: 'setup'; readonly emptySubmit: boolean }
  | { readonly screen: 'storage_unavailable' }
  | { readonly screen: 'confirm_code'; readonly incoming: string }
  | { readonly screen: 'device_unknown' }
  | { readonly screen: 'activation'; readonly token: string | null }
  | {
      readonly screen: 'choice';
      // Sitzung, die beim Weg über die Wahl weiterläuft; „Annahme“ führt dann ohne PIN zurück.
      readonly active: SessionInfo | null;
      readonly denied: DeniedNote | null;
      readonly toast: ScreenToast | null;
    }
  | { readonly screen: 'owner'; readonly session: SessionInfo; readonly leave: OwnerLeave }
  // Angemeldet, aber nicht Inhaber: die Sitzung wird beendet, bevor die Wahl es sagt.
  | { readonly screen: 'denying'; readonly session: SessionInfo }
  | {
      readonly screen: 'signin';
      readonly area: SignInArea;
      readonly toast: ScreenToast | null;
      // Die Sperre ist eben abgelaufen; die höfliche Region sagt es, bis wieder getippt wird.
      readonly lockOverSaid: boolean;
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
      // Der letzte Login lief in das Zeitlimit: vielleicht kam er an, nur die Antwort nicht. Der nächste
      // Versuch prüft deshalb zuerst die Sitzung. Getrennt vom angezeigten Fehler, weil die Rückkehr nach
      // einer Störung den Fehler ausblendet, das Wissen um den verlorenen Login aber bleiben muss.
      readonly loginTimedOut: boolean;
      // Grund, den ein Tipp auf das gesperrte „Anmelden“ ansagte; weg mit jeder Eingabe, Personenwahl und
      // jedem Login-Ergebnis. Der Zähler macht jede Ansage zu einem neuen Textknoten.
      // `silent`: die Verbindung wechselte nach der Ansage — die Region bleibt bis zur nächsten Eingabe
      // leer, statt den Grund oder sachfremd die Ziffernzahl erneut vorzulesen.
      readonly blockedSaid: { readonly text: string; readonly key: number } | 'silent' | null;
      readonly blockedSeq: number;
      readonly active: ActiveSession | null;
    }
  | {
      readonly screen: 'entering';
      readonly area: SignInArea;
      readonly error: ConnectVariant | null;
    }
  | { readonly screen: 'shell'; readonly session: SessionInfo }
  // Start ohne Netz mit gültigem Stand: nur lesen, niemand ist angemeldet. `check` zählt die Anlässe, die Sitzung
  // zu prüfen, sobald die Verbindung steht; `checkFailed`: die letzte Prüfung brachte keine Antwort.
  | {
      readonly screen: 'outage_snapshot';
      readonly snapshot: OutageSnapshot;
      readonly check: number;
      readonly checkFailed: boolean;
    };

type Action =
  | { readonly type: 'restart' }
  | { readonly type: 'start_ok'; readonly session: SessionInfo; readonly area: SignInArea }
  | { readonly type: 'start_error'; readonly variant: ConnectVariant }
  | { readonly type: 'show_snapshot'; readonly snapshot: OutageSnapshot }
  | { readonly type: 'snapshot_check_failed'; readonly check: number }
  | { readonly type: 'retry_snapshot_check' }
  | { readonly type: 'need_setup' }
  | { readonly type: 'setup_empty' }
  | { readonly type: 'storage_unavailable' }
  | { readonly type: 'confirm_code'; readonly incoming: string }
  | { readonly type: 'to_device_unknown' }
  | { readonly type: 'to_activation'; readonly token: string | null }
  // Neu auf die Wahl, ohne Sitzung (Start, Einrichten, Aktivierung).
  | { readonly type: 'to_choice'; readonly toast?: string }
  // Tipp aufs Logo in der Annahme: die Sitzung läuft weiter.
  | { readonly type: 'open_choice' }
  | { readonly type: 'choose_annahme' }
  | { readonly type: 'choose_owner' }
  | { readonly type: 'toast'; readonly text: string }
  | { readonly type: 'dismiss_toast' }
  | { readonly type: 'denied'; readonly stillSignedIn: boolean }
  | { readonly type: 'leave_owner_pending' }
  | { readonly type: 'leave_owner_failed' }
  | { readonly type: 'left_owner' }
  | { readonly type: 'lock_over' }
  | {
      readonly type: 'to_signin';
      readonly expired: boolean;
      readonly area?: SignInArea;
      readonly signedOut?: string;
    }
  | { readonly type: 'people_loaded'; readonly people: readonly PersonForDevice[] }
  | { readonly type: 'people_failed'; readonly error: LoadError }
  | { readonly type: 'retry_people' }
  | { readonly type: 'select'; readonly id: string }
  | { readonly type: 'unpick' }
  | { readonly type: 'digit'; readonly d: string }
  | { readonly type: 'del' }
  | { readonly type: 'submitting' }
  | { readonly type: 'login_result'; readonly generation: number; readonly result: LoginResult }
  | { readonly type: 'blocked_tap'; readonly reason: string }
  | { readonly type: 'entering_failed'; readonly variant: ConnectVariant }
  | { readonly type: 'retry_entering' }
  | { readonly type: 'entered'; readonly session: SessionInfo }
  // Erneute Prüfung der Sitzung, solange Hülle oder Inhaberbereich stehen.
  | { readonly type: 'session_refreshed'; readonly session: SessionInfo }
  | { readonly type: 'switch_person' }
  | { readonly type: 'back_to_shell' }
  | { readonly type: 'logout_pending' }
  | { readonly type: 'logout_failed' }
  // Nach offline oder gestört wieder online: was an der Störung scheiterte, ohne Tipp erneut laden.
  | { readonly type: 'connection_back' }
  // Jeder Wechsel der Verbindung (idempotent).
  | { readonly type: 'connection_changed' }
  // Nach einem Zeitlimit fand die Sitzungsprüfung die Sitzung der gewählten Person.
  | { readonly type: 'session_found'; readonly generation: number; readonly session: SessionInfo };

function signinBase(
  expired: boolean,
  active: ActiveSession | null = null,
  area: SignInArea = 'annahme',
  toast: ScreenToast | null = null,
): State {
  return {
    screen: 'signin',
    area,
    toast,
    lockOverSaid: false,
    people: 'loading',
    peopleError: null,
    selectedId: null,
    pin: '',
    error: null,
    expired,
    submitting: false,
    generation: 0,
    loginTimedOut: false,
    blockedSaid: null,
    blockedSeq: 0,
    active,
  };
}

function firstToast(text: string | undefined): ScreenToast | null {
  return text === undefined ? null : { text, key: 1 };
}

function activeOf(session: SessionInfo): ActiveSession {
  return { session, loggingOut: false, logoutError: false };
}

// Welche Fläche eine Sitzung im gewählten Bereich bekommt. Für den Inhaberbereich zählt allein die Rolle vom
// Server; die Annahme steht jeder Person offen, auch dem Inhaber.
function enteredArea(session: SessionInfo, area: SignInArea): State {
  if (area === 'annahme') return { screen: 'shell', session };
  return session.user.role === 'owner'
    ? { screen: 'owner', session, leave: 'idle' }
    : { screen: 'denying', session };
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'restart':
      return { screen: 'loading' };
    case 'start_ok':
      // Beim Start gibt es nichts zu verweigern: ohne Inhaber-Sitzung gilt die Annahme.
      return action.area === 'owner' && action.session.user.role === 'owner'
        ? { screen: 'owner', session: action.session, leave: 'idle' }
        : { screen: 'shell', session: action.session };
    case 'start_error':
      return { screen: 'start_error', variant: action.variant };
    case 'show_snapshot':
      return {
        screen: 'outage_snapshot',
        snapshot: action.snapshot,
        check: 0,
        checkFailed: false,
      };
    case 'need_setup':
      return { screen: 'setup', emptySubmit: false };
    case 'storage_unavailable':
      return { screen: 'storage_unavailable' };
    case 'confirm_code':
      return { screen: 'confirm_code', incoming: action.incoming };
    case 'to_device_unknown':
      return { screen: 'device_unknown' };
    case 'to_signin':
      return signinBase(
        action.expired,
        null,
        action.area,
        firstToast(action.signedOut === undefined ? undefined : `${action.signedOut} abgemeldet.`),
      );
    case 'to_activation':
      return { screen: 'activation', token: action.token };
    case 'to_choice':
      return { screen: 'choice', active: null, denied: null, toast: firstToast(action.toast) };
    default:
      break;
  }

  if (action.type === 'toast' && (state.screen === 'choice' || state.screen === 'signin')) {
    return { ...state, toast: { text: action.text, key: (state.toast?.key ?? 0) + 1 } };
  }
  if (action.type === 'dismiss_toast' && (state.screen === 'choice' || state.screen === 'signin')) {
    return { ...state, toast: null };
  }

  if (state.screen === 'outage_snapshot') {
    if (action.type === 'snapshot_check_failed') {
      return action.check === state.check ? { ...state, checkFailed: true } : state;
    }
    if (action.type === 'retry_snapshot_check' || action.type === 'connection_back') {
      return { ...state, check: state.check + 1, checkFailed: false };
    }
    return state;
  }

  if (state.screen === 'choice') {
    if (action.type === 'choose_annahme') {
      return state.active === null ? signinBase(false) : { screen: 'shell', session: state.active };
    }
    if (action.type === 'choose_owner') {
      return signinBase(false, state.active === null ? null : activeOf(state.active), 'owner');
    }
    return state;
  }

  if (state.screen === 'denying') {
    if (action.type !== 'denied') return state;
    return {
      screen: 'choice',
      active: action.stillSignedIn ? state.session : null,
      denied: { name: state.session.user.display_name, stillSignedIn: action.stillSignedIn },
      toast: null,
    };
  }

  if (state.screen === 'owner') {
    if (action.type === 'session_refreshed') {
      return action.session.user.role === 'owner'
        ? { ...state, session: action.session }
        : { screen: 'denying', session: action.session };
    }
    if (action.type === 'leave_owner_pending') return { ...state, leave: 'pending' };
    if (action.type === 'leave_owner_failed') return { ...state, leave: 'failed' };
    if (action.type === 'left_owner') {
      return {
        screen: 'choice',
        active: null,
        denied: null,
        toast: firstToast(`${state.session.user.display_name} abgemeldet.`),
      };
    }
    return state;
  }

  if (state.screen === 'setup' && action.type === 'setup_empty') {
    return { ...state, emptySubmit: true };
  }

  if (action.type === 'connection_changed') {
    // Ein angesagter Sperrgrund gehört zum Tipp, nicht zur Verbindung: kehrt derselbe Grund nach einem
    // Wechsel zurück, darf er nicht von selbst erneut angesagt werden.
    return state.screen === 'signin' && state.blockedSaid !== null && state.blockedSaid !== 'silent'
      ? { ...state, blockedSaid: 'silent' }
      : state;
  }

  if (action.type === 'connection_back') {
    if (state.screen === 'start_error') return { screen: 'loading' };
    if (state.screen === 'entering')
      return state.error === null ? state : { ...state, error: null };
    if (state.screen !== 'signin') return state;
    // Jeder Ladefehler der Personen wird nach der Rückkehr neu geladen, nicht nur einer aus der Störung.
    const reloadPeople = state.peopleError !== null;
    const clearPinError = isOutageLike(state.error);
    if (!reloadPeople && !clearPinError) return state;
    return {
      ...state,
      ...(reloadPeople ? { people: 'loading', peopleError: null } : {}),
      ...(clearPinError ? { error: null } : {}),
    };
  }

  if (state.screen === 'entering') {
    if (action.type === 'entering_failed') return { ...state, error: action.variant };
    if (action.type === 'retry_entering') return { ...state, error: null };
    if (action.type === 'entered') return enteredArea(action.session, state.area);
    return state;
  }

  if (state.screen === 'shell') {
    if (action.type === 'switch_person') return signinBase(false, activeOf(state.session));
    if (action.type === 'open_choice') {
      return { screen: 'choice', active: state.session, denied: null, toast: null };
    }
    if (action.type === 'session_refreshed') return { screen: 'shell', session: action.session };
    return state;
  }

  if (state.screen !== 'signin') return state;
  const active = state.active;
  if (action.type === 'open_choice') {
    // Das laufende Abmelden entscheidet noch, ob die Sitzung lebt.
    if (active?.loggingOut === true) return state;
    return { screen: 'choice', active: active?.session ?? null, denied: null, toast: null };
  }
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
        loginTimedOut: false,
        blockedSaid: null,
        lockOverSaid: false,
      };
    case 'unpick':
      return {
        ...state,
        selectedId: null,
        pin: '',
        error: null,
        submitting: false,
        generation: state.generation + 1,
        loginTimedOut: false,
        blockedSaid: null,
        lockOverSaid: false,
      };
    case 'lock_over':
      return {
        ...state,
        error: state.error === 'locked' ? null : state.error,
        blockedSaid: null,
        lockOverSaid: true,
      };
    case 'digit':
      if (state.submitting || state.pin.length >= PIN_MAX) return state;
      return {
        ...state,
        pin: state.pin + action.d,
        error: state.error === 'invalid' ? null : state.error,
        blockedSaid: null,
        lockOverSaid: false,
      };
    case 'del':
      if (state.submitting) return state;
      return { ...state, pin: state.pin.slice(0, -1), blockedSaid: null, lockOverSaid: false };
    case 'session_found':
      // Ergebnis einer Prüfung, nach der die Person gewechselt wurde: verwerfen.
      if (action.generation !== state.generation) return state;
      return enteredArea(action.session, state.area);
    case 'blocked_tap':
      return {
        ...state,
        blockedSaid: { text: action.reason, key: state.blockedSeq + 1 },
        blockedSeq: state.blockedSeq + 1,
        lockOverSaid: false,
      };
    case 'submitting':
      return { ...state, submitting: true, error: null };
    case 'login_result':
      // Ergebnis eines abgebrochenen Versuchs (Person gewechselt) verwerfen.
      if (action.generation !== state.generation) return state;
      if (action.result.status === 'ok') {
        return { screen: 'entering', area: state.area, error: null };
      }
      return {
        ...state,
        submitting: false,
        pin: '',
        error: action.result.status,
        // Nach einem Zeitlimit bleibt die Kennung, solange auch der nächste Versuch an der Störung
        // scheitert: erst eine echte Antwort des Servers klärt, ob der verlorene Login ankam.
        loginTimedOut:
          action.result.status === 'timeout' ||
          (state.loginTimedOut && isOutageLike(action.result.status)),
        blockedSaid: null,
      };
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
  invalid: {
    title: 'PIN stimmt nicht.',
    // Die Regel, keine Restversuche: die sagt der Server bewusst nicht (ADR 0025 Punkt 8).
    detail: 'Noch einmal eingeben. Nach 5 falschen Versuchen ist Anmelden für 5 Minuten gesperrt.',
  },
  locked: { title: 'Zu viele falsche Versuche.', detail: LOCKED_REASON },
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

const FORGOT_PIN: Record<SignInArea, string> = {
  annahme: 'PIN vergessen: Der Inhaber setzt sie neu.',
  owner: 'PIN vergessen: fluvo schickt dir einen neuen Link.',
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
    readOrderIdFromUrl() !== null ||
    viewFromPath(window.location.pathname) !== 'orders' ||
    isOwnerPath(window.location.pathname);
  if (elsewhere) window.history.replaceState(null, '', pathForView('orders'));
}

export interface AppProps {
  readonly api?: AuthApi;
  readonly ordersApi?: OrdersApi;
  readonly dayOrdersApi?: DayOrdersApi;
  readonly daySearchApi?: DaySearchApi;
  readonly orderHistoryApi?: OrderHistoryApi;
  readonly newOrderApi?: NewOrderApi;
  // Einlösen der Einladung auf der Aktivierungsseite.
  readonly invitationsApi?: InvitationsApi;
  // Lädt den Inhalt des Inhaberbereichs nach; hereingereicht, damit Tests ein Scheitern zeigen können.
  readonly loadOwnerShell?: LoadOwnerShell;
  // Zutatenpflege des Inhabers.
  readonly ownerMenuApi?: OwnerMenuApi;
  // Tageszahlen der Inhaber-Übersicht.
  readonly ownerDayApi?: OwnerDayApi;
  // Tagesabschluss des Inhabers.
  readonly ownerClosingApi?: OwnerClosingApi;
  // Lieferzonen und Abholzeit des Inhabers.
  readonly ownerZonesApi?: OwnerZonesApi;
  // Öffnungszeiten und Ausnahmen des Inhabers.
  readonly ownerHoursApi?: OwnerHoursApi;
  // Mitarbeiter und Geräte des Inhabers.
  readonly ownerStaffApi?: OwnerStaffApi;
  // Protokoll des Inhabers.
  readonly ownerLogApi?: OwnerLogApi;
  // Lese-Ansicht einer Bestellung aus dem Protokoll.
  readonly ownerOrderApi?: OwnerOrderApi;
  // Uhr der sichtbaren PIN-Sperre.
  readonly lockClock?: LockClock;
  readonly orderAmendApi?: OrderAmendApi;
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
  // Was ein Neuladen gerade verlöre; hereingereicht, weil die Übernahme neuer Fassungen außerhalb der App
  // läuft. Ohne Angabe eigene.
  readonly workHolds?: WorkHolds;
  // Stand einer neuen App-Fassung; ohne Angabe gibt es keine (Entwicklung, Tests).
  readonly updateStatus?: UpdateStatus;
  // Ablage des Stands für den Internetausfall; ohne Angabe gibt es keinen Stand (Tests). Dazu sein Leseweg, die
  // Bindung ans Gerät und die Uhr, hereingereicht, damit Tests ohne IndexedDB und echte Zeit auskommen.
  readonly snapshotStorage?: SnapshotStorage;
  readonly outageOrdersApi?: OutageOrdersApi;
  readonly snapshotBinding?: DeviceBinding;
  readonly snapshotClock?: () => Date;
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
const defaultOwnerMenuApi = createOwnerMenuApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerDayApi = createOwnerDayApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerClosingApi = createOwnerClosingApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerZonesApi = createOwnerZonesApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerHoursApi = createOwnerHoursApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerStaffApi = createOwnerStaffApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerLogApi = createOwnerLogApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerOrderApi = createOwnerOrderApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultHealthApi = createHealthApi();
const defaultInvitationsApi = createInvitationsApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);

// Offene Eingaben gehören dem Tablet, nicht der Sitzung: sie überstehen Personenwechsel und neue
// Anmeldung, weil die Hülle dabei aushängt, die App aber bleibt (nur im Arbeitsspeicher). Der Speicher
// liegt über der Fehlergrenze der Bildschirme: stürzt eine Ansicht ab, bleiben Entwürfe und die Warnung
// beim Verlassen der Seite erhalten. Ebenso der Verbindungszustand (ADR 0013), die Marken der Eingaben,
// die während einer Störung offen waren, und „Verbindung wieder da“ bis „Übergaben nachgetragen“: sie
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
  const [ownHolds] = useState(createWorkHolds);
  const holds = props.workHolds ?? ownHolds;
  // Über der Fehlergrenze wie die Eingaben: ein Absturz einer Ansicht vergisst nicht, was zu löschen ist.
  const [snapshots] = useState((): OutageSnapshots | null =>
    props.snapshotStorage === undefined
      ? null
      : createOutageSnapshots({
          api: props.outageOrdersApi ?? defaultOrdersApi,
          storage: props.snapshotStorage,
          binding: props.snapshotBinding ?? currentDeviceBinding,
          now: props.snapshotClock ?? (() => new Date()),
        }),
  );
  const snapshotHealth = useSnapshotHealth(snapshots);
  // Ohne Verbindung startete ein Neuladen auf der Fehlerseite statt auf der stehenden Liste (ADR 0013);
  // „Verbindung wieder da“ erinnert bis „Übergaben nachgetragen“ ans Nachtragen und läge danach im Nichts.
  useHeldWhile(
    holds,
    drafts.state.drafts.some(draftHoldsWork) || connection !== 'online' || reconnected,
  );
  return (
    <WorkHoldsProvider value={holds}>
      <UpdateStatusContext.Provider value={props.updateStatus ?? null}>
        <ErrorBoundary canReturn>
          <AppScreens
            {...props}
            drafts={drafts}
            connection={connection}
            outageMarks={nextMarks}
            reconnected={reconnected}
            onRecovered={recovered}
            snapshots={snapshots}
            snapshotNotSaved={snapshotHealth === 'failed'}
            snapshotNotDeleted={snapshotHealth === 'not_deleted'}
          />
        </ErrorBoundary>
      </UpdateStatusContext.Provider>
    </WorkHoldsProvider>
  );
}

function AppScreens({
  api = defaultApi,
  ordersApi = defaultOrdersApi,
  dayOrdersApi = defaultOrdersApi,
  daySearchApi = defaultOrdersApi,
  orderHistoryApi = defaultOrdersApi,
  newOrderApi = defaultNewOrderApi,
  invitationsApi = defaultInvitationsApi,
  loadOwnerShell = loadOwnerShellChunk,
  ownerMenuApi = defaultOwnerMenuApi,
  ownerDayApi = defaultOwnerDayApi,
  ownerClosingApi = defaultOwnerClosingApi,
  ownerZonesApi = defaultOwnerZonesApi,
  ownerHoursApi = defaultOwnerHoursApi,
  ownerStaffApi = defaultOwnerStaffApi,
  ownerLogApi = defaultOwnerLogApi,
  ownerOrderApi = defaultOwnerOrderApi,
  lockClock = systemLockClock,
  orderAmendApi = defaultOrdersApi,
  sessionTicker = defaultSessionTicker,
  drafts,
  connection,
  outageMarks,
  reconnected,
  onRecovered,
  outageSayDelayMs,
  snapshots,
  snapshotNotSaved,
  snapshotNotDeleted,
}: AppProps & {
  readonly drafts: DraftsStore;
  readonly connection: ConnectionStatus;
  readonly outageMarks: OutageMarks;
  readonly reconnected: boolean;
  readonly onRecovered: () => void;
  readonly snapshots: OutageSnapshots | null;
  readonly snapshotNotSaved: boolean;
  readonly snapshotNotDeleted: boolean;
}) {
  const [state, dispatch] = useReducer(reducer, { screen: 'loading' });
  // Nur der Übergang offline/gestört → online lädt neu, nie „wird geprüft → online“: sonst liefe eine
  // Route mit 500 bei gesundem Server (die Prüfung gelingt) in eine Schleife.
  const [seenConnection, setSeenConnection] = useState(connection);
  if (seenConnection !== connection) {
    setSeenConnection(connection);
    dispatch({ type: 'connection_changed' });
    if (connection === 'online' && isOffline(seenConnection)) dispatch({ type: 'connection_back' });
  }
  const notice = outageNoticeOf(connection);
  const outage = isOffline(connection);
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
  // Abmelden, Sitzungsverlust und Neu-Einrichten löschen den Stand für den Ausfall (Personenwechsel nicht). Das
  // Löschen wirft nicht und gewinnt gegen einen Abruf, der noch unterwegs ist.
  const dropSnapshot = useCallback(() => {
    void snapshots?.discard();
  }, [snapshots]);
  // Nie blockierend: die Ansicht wartet nicht darauf. Kennt der Server die Sitzung nicht mehr, gilt das wie jede 401.
  const refreshSnapshot = useCallback(
    (session: SessionInfo) => {
      void snapshots
        ?.refresh(session)
        .then((outcome) => {
          if (outcome === 'session_expired') dispatch({ type: 'to_signin', expired: true });
        })
        .catch(reportSnapshotError);
    },
    [snapshots],
  );
  useEffect(() => {
    if (!deviceReset) return;
    clearDrafts();
    dropSnapshot();
  }, [deviceReset, clearDrafts, dropSnapshot]);
  useWorkHold(screenHoldsWork(state) || resetWhilePending);
  // Eingaben mit Kundenangaben bleiben höchstens bis zum Ende des Geschäftstags. Den Tag meldet der
  // Server mit jeder Sitzung (Start, Anmeldung, Rückkehr ans Tablet); eine eigene Uhr gibt es dafür nicht.
  const { observeBusinessDay } = drafts;
  const businessDay = state.screen === 'shell' ? state.session.business_day : null;
  const sessionTenant = state.screen === 'shell' ? state.session.tenant_id : null;
  useEffect(() => {
    if (businessDay === null) return;
    observeBusinessDay(businessDay);
  }, [businessDay, observeBusinessDay]);
  // Der Stand prüft Tag und Tenant der Sitzung selbst und löscht sich, wenn sie nicht mehr passen. Das Ergebnis
  // (auch ein gescheitertes Löschen) wertet der Baustein aus und meldet es über seinen Zustand.
  useEffect(() => {
    if (businessDay === null || sessionTenant === null) return;
    void snapshots?.load({ businessDay, tenantId: sessionTenant });
  }, [businessDay, sessionTenant, snapshots]);
  const bootedRef = useRef(false);

  // Fokus-Ziele je Fläche (fluvo-accessibility: Fokus bei jedem Flächenwechsel führen).
  const startErrorRef = useRef<HTMLHeadingElement>(null);
  const setupHeadingRef = useRef<HTMLHeadingElement>(null);
  const storageRef = useRef<HTMLHeadingElement>(null);
  const confirmRef = useRef<HTMLHeadingElement>(null);
  const deviceUnknownRef = useRef<HTMLHeadingElement>(null);
  const choiceHeadingRef = useRef<HTMLHeadingElement>(null);
  const deniedNoteRef = useRef<HTMLDivElement>(null);
  // Zeigt mal auf den Lade-Status (<p>), mal auf die Fehler-Überschrift (<h1>) — darum ein Callback-Ref.
  const enteringRef = useRef<HTMLElement | null>(null);
  const setEnteringRef = (element: HTMLElement | null): void => {
    enteringRef.current = element;
  };
  const shellHeadingRef = useRef<HTMLHeadingElement>(null);
  const snapshotHeadingRef = useRef<HTMLHeadingElement>(null);
  const peopleHeadingRef = useRef<HTMLHeadingElement>(null);
  const expiredNoteRef = useRef<HTMLDivElement>(null);
  const switchNoteRef = useRef<HTMLDivElement>(null);
  const peopleErrorRef = useRef<HTMLDivElement>(null);
  const outageNoteRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef<HTMLParagraphElement>(null);
  // Schon eine Fläche gezeigt (also kein Kaltstart)?
  const screenShownRef = useRef(false);
  const pinHeadingRef = useRef<HTMLHeadingElement>(null);

  // Start: Fragment einmal lesen (und sofort aus der Adresse entfernen), dann die Sitzung prüfen.
  useEffect(() => {
    if (state.screen !== 'loading') return;
    if (!bootedRef.current) {
      bootedRef.current = true;
      // Die Aktivierungsseite ist öffentlich und fragt keine Sitzung ab.
      if (isActivationPath(window.location.pathname)) {
        dispatch({ type: 'to_activation', token: takeInvitationTokenFromFragment() });
        return;
      }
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
      if (session.status === 'ok') {
        // Nur was diese Sitzung schon per PIN geöffnet hat, übersteht das Neuladen. Die Adresse allein führt
        // nicht hinein, auch nicht eine Inhaber-Sitzung aus der Annahme (ADR 0050 Punkt 4, 5).
        const ownerPath = isOwnerPath(window.location.pathname);
        const staysInOwnerArea =
          ownerPath &&
          session.session.user.role === 'owner' &&
          isOwnerAreaEntryOf(window.history.state, session.session.signed_in_at);
        if (ownerPath && !staysInOwnerArea) {
          window.history.replaceState(null, '', pathForView('orders'));
        }
        dispatch({
          type: 'start_ok',
          session: session.session,
          area: staysInOwnerArea ? 'owner' : 'annahme',
        });
      } else if (session.status === 'unauthenticated') {
        dropSnapshot();
        // „Nicht eingerichtet" (Server erreichbar, keine Sitzung, kein Code) von „keine Verbindung"
        // unterscheiden: ein Netz-/Serverfehler fällt NICHT auf den Einrichtungsweg (ADR 0037, Review).
        if (readDeviceCode() === null) dispatch({ type: 'need_setup' });
        else dispatch({ type: 'to_choice' });
      } else {
        // Keine Antwort zur Sitzung: Liegt ein gültiger Stand da, zeigt die App ihn zum Lesen. Der Inhaberbereich
        // zeigt ihn nie, ohne Stand bleibt es bei der Meldung vor der Anmeldung.
        const loaded =
          snapshots === null || isOwnerPath(window.location.pathname)
            ? null
            : await snapshots.load();
        if (cancelled) return;
        if (loaded?.status === 'ok') dispatch({ type: 'show_snapshot', snapshot: loaded.snapshot });
        else dispatch({ type: 'start_error', variant: session.status });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [state.screen, api, snapshots, dropSnapshot]);

  // Aus dem Stand zurück: je Anlass genau eine echte Sitzungsprüfung, sobald die Verbindung steht. Sie entscheidet:
  // gültig führt still in die normale Ansicht, keine Sitzung löscht den Stand und führt zur Anmeldung. Ohne Antwort
  // bleibt der Stand stehen; neu geprüft wird erst beim nächsten Anlass (offline/gestört → online, „Erneut
  // versuchen“), sonst liefe eine scheiternde Prüfung bei gesundem Netz in eine Schleife.
  const snapshotCheck = state.screen === 'outage_snapshot' ? state.check : null;
  const startedSnapshotCheck = useRef<number | null>(null);
  useEffect(() => {
    if (snapshotCheck === null) {
      startedSnapshotCheck.current = null;
      return;
    }
    if (connection !== 'online' || startedSnapshotCheck.current === snapshotCheck) return;
    startedSnapshotCheck.current = snapshotCheck;
    void (async () => {
      let session: GetSessionResult;
      try {
        session = await api.getSession();
      } catch {
        session = { status: 'error' };
      }
      if (startedSnapshotCheck.current !== snapshotCheck) return;
      if (session.status === 'ok') {
        dispatch({ type: 'start_ok', session: session.session, area: 'annahme' });
      } else if (session.status === 'unauthenticated') {
        dropSnapshot();
        if (readDeviceCode() === null) dispatch({ type: 'need_setup' });
        else dispatch({ type: 'to_choice' });
      } else {
        dispatch({ type: 'snapshot_check_failed', check: snapshotCheck });
      }
    })();
  }, [snapshotCheck, connection, api, dropSnapshot]);

  // Ein offener Stand läuft auch beim Lesen ab: im Takt und bei der Rückkehr ans Tablet neu prüfen. Gilt er nicht
  // mehr, verschwindet er vom Bildschirm (`load` hat ihn dann schon gelöscht), und die App startet neu: die
  // Sitzungsprüfung entscheidet, ob es in die Übersicht, zur Anmeldung oder zur Meldung ohne Verbindung geht.
  const showsSnapshot = state.screen === 'outage_snapshot';
  useEffect(() => {
    if (!showsSnapshot || snapshots === null) return;
    let cancelled = false;
    const recheck = () => {
      void snapshots
        .load()
        .then((loaded) => {
          if (!cancelled && loaded.status !== 'ok') dispatch({ type: 'restart' });
        })
        .catch(reportSnapshotError);
    };
    const onVisible = () => {
      if (document.visibilityState !== 'hidden') recheck();
    };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', onVisible);
    const stopTicker = sessionTicker(recheck);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', onVisible);
      stopTicker();
    };
  }, [showsSnapshot, snapshots, sessionTicker]);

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
  // Aktuelle Generation der Anmeldeseite, für Antworten, die nach einem Personenwechsel ankommen.
  const generationRef = useRef(0);
  const currentGeneration = state.screen === 'signin' ? state.generation : -1;
  useLayoutEffect(() => {
    generationRef.current = currentGeneration;
  });
  const { isLocked, lock } = useSignInLocks(lockClock);
  const pinPersonId = state.screen === 'signin' ? state.selectedId : null;
  // Beim Zeichnen ausgewertet; läuft die Sperre ab, sagt es der Effekt unten.
  const pinLocked = pinPersonId !== null && isLocked(pinPersonId);
  const wasPinLockedRef = useRef<{ readonly id: string; readonly locked: boolean } | null>(null);
  useEffect(() => {
    const before = wasPinLockedRef.current;
    wasPinLockedRef.current = pinPersonId === null ? null : { id: pinPersonId, locked: pinLocked };
    if (before?.locked === true && before.id === pinPersonId && !pinLocked) {
      dispatch({ type: 'lock_over' });
    }
  }, [pinPersonId, pinLocked]);
  // Gesperrt nimmt das Ziffernfeld nichts an und sagt warum, per Tipp wie per Tastatur.
  const pressPinKey = useCallback(
    (action: { readonly type: 'digit'; readonly d: string } | { readonly type: 'del' }) => {
      if (pinPersonId !== null && isLocked(pinPersonId)) {
        dispatch({ type: 'blocked_tap', reason: LOCKED_REASON });
        return;
      }
      dispatch(action);
    },
    [pinPersonId, isLocked],
  );

  const submit = useCallback(async () => {
    if (
      state.screen !== 'signin' ||
      state.selectedId === null ||
      state.submitting ||
      submittingRef.current
    ) {
      return;
    }
    // Gesperrt: nie stumm — den Grund in der höflichen Region des Ziffernfelds ansagen (Prototyp).
    const blockedReason = signinBlockedReason(connection, state.pin, isLocked(state.selectedId));
    if (blockedReason !== null) {
      dispatch({ type: 'blocked_tap', reason: blockedReason });
      return;
    }
    const code = readDeviceCode();
    if (code === null) {
      dispatch({ type: 'need_setup' });
      return;
    }
    const generation = state.generation;
    const retryingAfterTimeout = state.loginTimedOut;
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
        // Während der Prüfung wurde die Person gewechselt: dieser Versuch zählt nicht mehr.
        if (generationRef.current !== generation) return;
        if (session.status === 'ok' && session.session.user.user_id === selectedId) {
          // Neue Anmeldung ohne „entering“: die Hülle liest ihre Ansicht beim Einhängen aus dem Pfad.
          startAtOverview();
          dispatch({ type: 'session_found', generation, session: session.session });
          return;
        }
        // Ohne Antwort bleibt offen, ob der verlorene Login ankam: nicht anmelden, den Fehler zeigen.
        if (session.status !== 'ok' && session.status !== 'unauthenticated') {
          dispatch({ type: 'login_result', generation, result: { status: session.status } });
          return;
        }
      }
      const result = await api.login(code, selectedId, pin);
      if (result.status === 'locked') lock(selectedId);
      dispatch({ type: 'login_result', generation, result });
    } catch {
      // Unerwarteter Wurf: wie ein Fehlschlag behandeln, damit „Anmeldung läuft…" nicht hängen bleibt.
      dispatch({ type: 'login_result', generation, result: { status: 'error' } });
    } finally {
      submittingRef.current = false;
    }
  }, [state, api, connection, isLocked, lock]);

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
      if (session.status === 'ok') dispatch({ type: 'entered', session: session.session });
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
      if (/^[0-9]$/.test(event.key)) pressPinKey({ type: 'digit', d: event.key });
      else if (event.key === 'Backspace') pressPinKey({ type: 'del' });
      else if (event.key === 'Enter') {
        if (document.activeElement instanceof HTMLButtonElement) return;
        event.preventDefault();
        void submit();
      } else if (event.key === 'Escape') dispatch({ type: 'unpick' });
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onPinPad, submit, pressPinKey]);

  // Abmelden gegen Doppelklick sperren: der Ref verhindert eine zweite Anfrage auch bei schnellem
  // Doppeltippen (bevor der Zustand neu rendert); aria-busy macht das für Vorleser sichtbar (Review).
  const loggingOutRef = useRef(false);
  const logout = useCallback(
    async (name: string, area: SignInArea) => {
      if (loggingOutRef.current) return;
      loggingOutRef.current = true;
      dispatch({ type: 'logout_pending' });
      try {
        const result = await api.logout();
        if (result.status === 'ok' || result.status === 'unauthenticated') {
          dropSnapshot();
          dispatch({ type: 'to_signin', expired: false, area, signedOut: name });
        } else dispatch({ type: 'logout_failed' });
      } catch {
        // Unerwarteter Wurf des Adapters: wie ein fehlgeschlagenes Abmelden behandeln (bleibt angemeldet).
        dispatch({ type: 'logout_failed' });
      } finally {
        // Immer freigeben — der Knopf darf auch bei einem Wurf nie tot bleiben.
        loggingOutRef.current = false;
      }
    },
    [api, dropSnapshot],
  );

  // Inhaberbereich verlassen: erst wenn der Server die Sitzung beendet hat, geht es zur Wahl (ADR 0050 Punkt 5).
  // Scheitert es, bleibt die Fläche: niemand darf still als Inhaber angemeldet zurückbleiben.
  const leavingOwnerRef = useRef(false);
  const leaveOwner = useCallback(async () => {
    if (leavingOwnerRef.current) return;
    leavingOwnerRef.current = true;
    dispatch({ type: 'leave_owner_pending' });
    try {
      const result = await api.logout();
      if (result.status === 'ok' || result.status === 'unauthenticated') {
        dropSnapshot();
        window.history.replaceState(null, '', pathForView('orders'));
        dispatch({ type: 'left_owner' });
      } else dispatch({ type: 'leave_owner_failed' });
    } catch {
      dispatch({ type: 'leave_owner_failed' });
    } finally {
      leavingOwnerRef.current = false;
    }
  }, [api, dropSnapshot]);

  // Wer nicht Inhaber ist, bekommt den Bereich nicht und bleibt nicht still angemeldet: abmelden, dann sagt die
  // Wahl beides. Scheitert das Abmelden, sagt sie auch das und zeigt die Sitzung an der Annahme-Kachel.
  const denying = state.screen === 'denying';
  useEffect(() => {
    if (!denying) return;
    void (async () => {
      let stillSignedIn = true;
      try {
        const result = await api.logout();
        stillSignedIn = result.status !== 'ok' && result.status !== 'unauthenticated';
      } catch {
        stillSignedIn = true;
      }
      if (!stillSignedIn) dropSnapshot();
      window.history.replaceState(null, '', pathForView('orders'));
      dispatch({ type: 'denied', stillSignedIn });
    })();
  }, [denying, api, dropSnapshot]);

  // Ein Link, der in die offene Aktivierungsseite eingefügt wird, lädt nicht neu: Der Token bliebe in der Adresse.
  const onActivation = state.screen === 'activation';
  useEffect(() => {
    if (!onActivation) return;
    const handler = () => {
      const token = takeInvitationTokenFromFragment();
      if (token !== null) dispatch({ type: 'to_activation', token });
    };
    window.addEventListener('hashchange', handler);
    return () => window.removeEventListener('hashchange', handler);
  }, [onActivation]);

  // Adresse und Marke des Inhaberbereichs, damit ein Neuladen dort bleibt. Ein eigener Eintrag, damit die
  // Zurück-Geste in der App ankommt; nach dem Neuladen steht er schon.
  const ownerSignedInAt = state.screen === 'owner' ? state.session.signed_in_at : null;
  useEffect(() => {
    if (ownerSignedInAt === null) return;
    const entered =
      isOwnerPath(window.location.pathname) &&
      isOwnerAreaEntryOf(window.history.state, ownerSignedInAt);
    if (!entered) window.history.pushState(ownerAreaEntry(ownerSignedInAt), '', OWNER_PATH);
  }, [ownerSignedInAt]);

  // Zurück zwischen den Seiten und hinter die erste Seite behandelt der Rahmen des Bereichs (OwnerArea).

  // Ein Lesezugriff der Übersicht meldet 401: wie bei der erneuten Sitzungsprüfung zur Anmeldeseite
  // mit Hinweis.
  const sessionExpired = useCallback(() => {
    dropSnapshot();
    dispatch({ type: 'to_signin', expired: true });
  }, [dropSnapshot]);
  const ownerSessionExpired = useCallback(() => {
    dropSnapshot();
    dispatch({ type: 'to_signin', expired: true, area: 'owner' });
  }, [dropSnapshot]);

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
  const checkedArea: SignInArea | null =
    state.screen === 'shell' ? 'annahme' : state.screen === 'owner' ? 'owner' : null;
  useLayoutEffect(() => {
    if (checkedArea === null) return;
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
        if (session.status === 'unauthenticated') {
          dropSnapshot();
          dispatch({ type: 'to_signin', expired: true, area: checkedArea });
        } else if (session.status === 'ok') {
          dispatch({ type: 'session_refreshed', session: session.session });
          // Auch ohne Neuladen der Liste bleibt der Stand frisch: am ruhenden Tablet und auf „Neue Bestellung“.
          if (checkedArea === 'annahme') refreshSnapshot(session.session);
        } else {
          // Ohne Antwort läuft die Frist weiter: `load` löscht einen abgelaufenen Stand auch ohne Netz.
          void snapshots?.load();
        }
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
  }, [checkedArea, api, sessionTicker, dropSnapshot, refreshSnapshot, snapshots]);

  // Personenwechsel ohne offenes Ziffernfeld: Escape führt zurück zur Übersicht (wie „Bestellungen“).
  // Bei offenem Ziffernfeld nimmt Escape erst die Person zurück (Handler oben).
  // Auf der Inhaber-Anmeldung führt Escape dorthin, woher sie kam: zur Wahl.
  const onOwnerList =
    state.screen === 'signin' && state.area === 'owner' && state.selectedId === null;
  const onSwitchList =
    state.screen === 'signin' && state.active !== null && state.selectedId === null;
  useEffect(() => {
    if (!onSwitchList && !onOwnerList) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      dispatch({ type: onOwnerList ? 'open_choice' : 'back_to_shell' });
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onSwitchList, onOwnerList]);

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
  // Anmeldeseite: offline/gestört steht der Störungshinweis oben (Prototyp); während der Prüfung nur an
  // Stelle eines Fehlers, der von der Störung kommen kann. Er ersetzt den Ladefehler der Personen (bei
  // offline/gestört jeden) und einen Login-Fehler aus der Störung.
  const signinOutage =
    state.screen === 'signin' &&
    notice !== null &&
    (outage || isOutageLike(state.peopleError) || isOutageLike(state.error));
  const peopleErrorReplaced =
    state.screen === 'signin' &&
    state.peopleError !== null &&
    signinOutage &&
    (outage || isOutageLike(state.peopleError));
  // Während der Prüfung bleibt der Fokus stehen: er zieht erst um, wenn feststeht, ob der Hinweis
  // bleibt (offline/gestört) oder der Fehler gilt (online) — sonst spränge er zweimal.
  const peopleFocus =
    state.screen !== 'signin' || state.peopleError === null
      ? null
      : outage
        ? 'outage'
        : peopleErrorReplaced
          ? 'checking'
          : state.peopleError;
  // Start-Fehler und „Anmeldung läuft“: wird aus dem Hinweis ein Fehler (oder umgekehrt), ist es eine neue
  // Überschrift mit neuem Fokus, damit der Vorleser den Wechsel hört.
  const noticeShown = notice === null ? 'plain' : 'notice';
  const screenKey =
    state.screen === 'signin'
      ? `signin:${peopleFocus ?? (state.expired ? 'expired' : state.active !== null ? 'switch' : 'list')}`
      : state.screen === 'entering'
        ? `entering:${state.error === null ? 'pending' : `${state.error}:${noticeShown}`}`
        : state.screen === 'start_error'
          ? `start_error:${state.variant}:${noticeShown}`
          : state.screen === 'choice'
            ? `choice:${state.denied === null ? 'plain' : 'denied'}`
            : state.screen;
  useEffect(() => {
    let target: HTMLElement | null = null;
    switch (state.screen) {
      case 'loading':
        // Nur wenn der Fokus mit der vorigen Fläche verloren ging (Neustart nach Fehler oder Rückkehr);
        // beim Kaltstart bleibt er, wo er ist.
        if (screenShownRef.current && document.activeElement === document.body) {
          target = loadingRef.current;
        }
        break;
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
      case 'choice':
        target = deniedNoteRef.current ?? choiceHeadingRef.current;
        break;
      case 'entering':
      case 'denying':
        target = enteringRef.current;
        break;
      case 'outage_snapshot':
        target = snapshotHeadingRef.current;
        break;
      case 'shell':
        // Öffnet die Hülle mit einem Blatt (Neuladen auf `?order=`), hat dessen Überschrift den Fokus
        // schon; die Hauptüberschrift darf ihn ihr nicht nehmen.
        if (document.activeElement?.closest('[role="dialog"]')) break;
        target = shellHeadingRef.current;
        break;
      case 'signin':
        if (peopleFocus === 'checking') break;
        target =
          peopleFocus === 'outage'
            ? outageNoteRef.current
            : state.peopleError !== null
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
    if (state.screen !== 'loading') screenShownRef.current = true;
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

  // Die Ansage-Region der Bildschirme vor der Hülle bleibt über deren Wechsel eingehängt; die Hülle hat
  // ihre eigene.
  return (
    <>
      {renderScreen()}
      {state.screen === 'shell' ? null : (
        <OutageAnnouncer
          connection={connection}
          {...(outageSayDelayMs === undefined ? {} : { mountDelayMs: outageSayDelayMs })}
        />
      )}
      {/* Hülle und Personenwechsel tragen den Stand in ihrer Leiste. */}
      {state.screen === 'shell' ||
      (state.screen === 'signin' && state.active !== null && state.area === 'annahme') ? null : (
        <LooseUpdateNote />
      )}
      {state.screen === 'shell' ? null : (
        // Dauerhaft über die Bildschirme vor der Hülle, damit eine Bestätigung beim Wechsel angesagt wird.
        <div aria-live="polite">
          {(state.screen === 'choice' || state.screen === 'signin') && state.toast !== null ? (
            <Toast
              key={state.toast.key}
              text={state.toast.text}
              onDone={() => dispatch({ type: 'dismiss_toast' })}
            />
          ) : null}
        </div>
      )}
    </>
  );

  function renderScreen() {
    if (state.screen === 'loading') {
      return (
        <div className="app-shell">
          <header className="appbar">
            <Brand />
          </header>
          <main className="empty">
            {/* Ohne Verbindung den Weg auf Papier schon zeigen, statt bis zum Zeitlimit zu warten. */}
            {outage ? <OutageNote connection={connection} /> : null}
            <p role="status" ref={loadingRef} tabIndex={-1}>
              Einen Moment…
            </p>
          </main>
        </div>
      );
    }

    if (state.screen === 'start_error') {
      // Bei einer Störung der Hinweis mit dem Weg auf Papier; nach der Rückkehr startet die App selbst neu.
      const text = notice ?? CONNECT_TEXT[state.variant];
      return (
        <div className="app-shell">
          <header className="appbar">
            <Brand />
          </header>
          {snapshotNotDeleted ? <SnapshotNotDeletedNote /> : null}
          <main className="empty">
            <h1
              key={noticeShown}
              ref={startErrorRef}
              tabIndex={-1}
              aria-describedby={text.detail === null ? undefined : START_ERROR_DETAIL_ID}
              {...(notice === null ? {} : { [OUTAGE_NOTE_ATTRIBUTE]: '' })}
            >
              {text.title}
            </h1>
            {text.detail === null ? null : <p id={START_ERROR_DETAIL_ID}>{text.detail}</p>}
            {notice === null || notice.retryUseful ? (
              <div className="empty__acts">
                <button
                  type="button"
                  className="btn btn--primary btn--big"
                  onClick={() => dispatch({ type: 'restart' })}
                >
                  Erneut versuchen
                </button>
              </div>
            ) : null}
          </main>
        </div>
      );
    }

    if (state.screen === 'outage_snapshot') {
      return (
        <OutageSnapshotView
          snapshot={state.snapshot}
          connection={connection}
          checkFailed={state.checkFailed}
          headingRef={snapshotHeadingRef}
          onRetry={() => {
            // Der Knopf verschwindet mit dem neuen Versuch: Fokus auf ein Ziel, das bleibt.
            snapshotHeadingRef.current?.focus();
            dispatch({ type: 'retry_snapshot_check' });
          }}
        />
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
            connection={connection}
            pendingHint={resetWhilePending}
            emptySubmit={state.emptySubmit}
            headingRef={setupHeadingRef}
            onSubmit={(code) => {
              if (writeDeviceCode(code)) dispatch({ type: 'to_choice' });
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
              Ohne eingerichtetes Gerät geht Anmelden nicht, auch nicht mit der richtigen PIN. Der
              Inhaber richtet das Tablet ein. Wurde es gesperrt, etwa nach einem Verlust, wird es
              dort neu eingerichtet.
            </p>
          </main>
        </div>
      );
    }

    if (state.screen === 'activation') {
      return (
        <ActivationScreen
          key={state.token ?? 'no-link'}
          token={state.token}
          connection={connection}
          api={invitationsApi}
          deviceIsSetUp={readDeviceCode() !== null}
          onRedeemed={(deviceToken) => {
            dropSnapshot();
            window.history.replaceState(null, '', pathForView('orders'));
            if (writeDeviceCode(deviceToken)) {
              dispatch({ type: 'to_choice', toast: 'Dein Restaurant ist eingerichtet.' });
            } else dispatch({ type: 'storage_unavailable' });
          }}
          onStorageUnavailable={() => {
            window.history.replaceState(null, '', pathForView('orders'));
            dispatch({ type: 'storage_unavailable' });
          }}
          onShowChoice={() => {
            window.history.replaceState(null, '', pathForView('orders'));
            dispatch({ type: 'to_choice' });
          }}
        />
      );
    }

    if (state.screen === 'choice') {
      return (
        <div className="app-shell">
          {snapshotNotDeleted ? <SnapshotNotDeletedNote /> : null}
          <AreaChoice
            active={state.active}
            denied={state.denied}
            connection={connection}
            openInputs={drafts.state.drafts.filter(draftHoldsWork).length}
            headingRef={choiceHeadingRef}
            deniedRef={deniedNoteRef}
            onAnnahme={() => dispatch({ type: 'choose_annahme' })}
            onOwner={() => dispatch({ type: 'choose_owner' })}
            onBlocked={() =>
              dispatch({ type: 'toast', text: connectionBlockedReason(connection) ?? '' })
            }
          />
        </div>
      );
    }

    if (state.screen === 'owner') {
      return (
        <OwnerArea
          session={state.session}
          leave={state.leave}
          load={loadOwnerShell}
          api={ownerMenuApi}
          dayApi={ownerDayApi}
          closingApi={ownerClosingApi}
          ordersApi={ordersApi}
          zonesApi={ownerZonesApi}
          hoursApi={ownerHoursApi}
          staffApi={ownerStaffApi}
          logApi={ownerLogApi}
          orderApi={ownerOrderApi}
          connection={connection}
          onLeave={() => void leaveOwner()}
          onSessionExpired={ownerSessionExpired}
        />
      );
    }

    if (state.screen === 'denying') {
      return (
        <div className="app-shell">
          <header className="appbar">
            <Brand area={null} />
          </header>
          <main className="empty">
            <p role="status" ref={setEnteringRef} tabIndex={-1}>
              Anmeldung läuft…
            </p>
          </main>
        </div>
      );
    }

    if (state.screen === 'entering') {
      const enteringNotice = enteringOutageNoticeOf(connection);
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
                <h1
                  key={noticeShown}
                  ref={setEnteringRef}
                  tabIndex={-1}
                  aria-describedby={
                    enteringNotice === null || enteringNotice.detail === null
                      ? ENTERING_CONTEXT_ID
                      : `${ENTERING_CONTEXT_ID} ${ENTERING_DETAIL_ID}`
                  }
                  {...(enteringNotice === null ? {} : { [OUTAGE_NOTE_ATTRIBUTE]: '' })}
                >
                  {(enteringNotice ?? CONNECT_TEXT[state.error]).title}
                </h1>
                <p id={ENTERING_CONTEXT_ID}>
                  Die Anmeldung hat geklappt, aber der Start lädt gerade nicht.
                </p>
                {enteringNotice === null || enteringNotice.detail === null ? null : (
                  <p id={ENTERING_DETAIL_ID}>{enteringNotice.detail}</p>
                )}
                {enteringNotice === null || enteringNotice.retryUseful ? (
                  <div className="empty__acts">
                    <button
                      type="button"
                      className="btn btn--primary btn--big"
                      onClick={() => dispatch({ type: 'retry_entering' })}
                    >
                      Erneut versuchen
                    </button>
                  </div>
                ) : null}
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
          orderAmendApi={orderAmendApi}
          drafts={drafts}
          connection={connection}
          outageMarks={outageMarks}
          reconnected={reconnected}
          onRecovered={onRecovered}
          {...(outageSayDelayMs === undefined ? {} : { outageSayDelayMs })}
          onSessionExpired={sessionExpired}
          onShowAreaChoice={() => dispatch({ type: 'open_choice' })}
          headingRef={shellHeadingRef}
          onOpenListLoaded={() => refreshSnapshot(state.session)}
          snapshotNotSaved={snapshotNotSaved}
        />
      );
    }

    // screen === 'signin'
    const { people, peopleError, selectedId, pin, error, expired, submitting, active, area } =
      state;
    // Bei „Inhaber“ stehen nur Inhaber-Personen zur Wahl: Führung, kein Recht (ADR 0050 Punkt 5).
    const offered =
      people === 'loading' || area === 'annahme'
        ? people
        : people.filter((person) => person.role === 'owner');
    const showsNav = active !== null && area === 'annahme';
    const selected =
      people !== 'loading' ? (people.find((p) => p.user_id === selectedId) ?? null) : null;
    const pinError: PinError | null = pinLocked
      ? 'locked'
      : error !== null && error !== 'locked' && !(signinOutage && isOutageLike(error))
        ? error
        : null;
    // Ohne Verbindung oder bei gestörtem Server kann keine Anmeldung gelingen: gesperrt mit Grund
    // (Prototyp annahme-anmelden); die Ziffern bleiben bedienbar.
    const reason = signinBlockedReason(connection, pin, pinLocked);
    // Ein Tipp auf das gesperrte „Anmelden“ sagte den Grund. Jeder Wechsel der Verbindung stellt ihn
    // still: die Region bleibt bis zur nächsten Eingabe leer, weder der Grund noch sachfremd die
    // Ziffernzahl wird von selbst erneut vorgelesen.
    const blockedSaid = state.blockedSaid;
    const blocked = reason !== null || submitting;

    return (
      <div className={showsNav ? 'app-shell has-nav' : 'app-shell'}>
        <header className="appbar">
          <BrandButton
            area={area === 'owner' ? 'Inhaber' : 'Annahme'}
            onClick={() => dispatch({ type: 'open_choice' })}
          />
        </header>
        {signinOutage ? (
          <div className="notes">
            <OutageNote connection={connection} noteRef={outageNoteRef} />
          </div>
        ) : null}
        {active !== null ? (
          <SwitchNotes
            active={active}
            noteRef={switchNoteRef}
            onLogout={() => void logout(active.session.user.display_name, area)}
          />
        ) : null}
        {snapshotNotDeleted ? <SnapshotNotDeletedNote /> : null}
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
              {area === 'owner' ? 'Inhaber anmelden' : 'Wer arbeitet jetzt?'}
            </h2>
            {peopleErrorReplaced ? null : peopleError !== null ? (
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
            ) : offered === 'loading' ? null : offered.length === 0 ? (
              <p className="panel__hint">
                {area === 'owner'
                  ? 'Noch kein Inhaber angelegt. fluvo richtet den Inhaber ein.'
                  : 'Noch niemand angelegt. Der Inhaber legt jede Person mit Namen und PIN an.'}
              </p>
            ) : (
              <ul className="people">
                {offered.map((person) => (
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
              {`Den eigenen Namen antippen, dann die PIN eingeben. ${FORGOT_PIN[area]}`}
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
                  {state.lockOverSaid ? (
                    'Anmelden geht wieder.'
                  ) : blockedSaid !== null ? (
                    blockedSaid !== 'silent' && blockedSaid.text === reason ? (
                      <span key={blockedSaid.key}>{blockedSaid.text}</span>
                    ) : (
                      ''
                    )
                  ) : pin.length > 0 ? (
                    `${pin.length} ${pin.length === 1 ? 'Ziffer' : 'Ziffern'} eingegeben`
                  ) : (
                    ''
                  )}
                </div>
                <div className="visually-hidden" role="alert">
                  {pinError !== null
                    ? `${PIN_ERROR_TEXT[pinError].title} ${pinErrorDetail(pinError, area)}`
                    : ''}
                </div>

                {pinError !== null ? (
                  // Sichtbar für Sehende; die Ansage macht die dauerhafte alert-Region oben, damit der
                  // Fehler nicht doppelt vorgelesen wird (Review).
                  <div
                    className="note note--error"
                    aria-hidden="true"
                    {...(pinError === 'locked' ? { id: 'pin-reason' } : {})}
                  >
                    {pinError === 'locked' ? <AlertIcon /> : <NoteIcon />}
                    <div>
                      <b>{PIN_ERROR_TEXT[pinError].title}</b>
                      <span>{pinErrorDetail(pinError, area)}</span>
                    </div>
                  </div>
                ) : null}

                <div className="keys" role="group" aria-label="Ziffernfeld">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((digit) => (
                    <button
                      key={digit}
                      type="button"
                      className="btn"
                      aria-disabled={pinLocked ? true : undefined}
                      onClick={() => pressPinKey({ type: 'digit', d: String(digit) })}
                    >
                      {digit}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn key--word"
                    aria-disabled={pinLocked ? true : undefined}
                    onClick={() => pressPinKey({ type: 'del' })}
                  >
                    Löschen
                  </button>
                  <button
                    type="button"
                    className="btn"
                    aria-disabled={pinLocked ? true : undefined}
                    onClick={() => pressPinKey({ type: 'digit', d: '0' })}
                  >
                    0
                  </button>
                  <button
                    type="button"
                    className="btn btn--primary key--word"
                    aria-disabled={blocked}
                    aria-busy={submitting}
                    aria-describedby={!submitting && reason !== null ? 'pin-reason' : undefined}
                    onClick={() => void submit()}
                  >
                    Anmelden
                  </button>
                </div>
                {submitting ? (
                  <p className="panel__hint">Anmeldung läuft…</p>
                ) : reason !== null && reason !== LOCKED_REASON ? (
                  <p className="panel__hint" id="pin-reason">
                    {reason}
                  </p>
                ) : null}
              </>
            )}
          </section>
        </main>
        {showsNav ? (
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
}

// Der Baustein des Stands wirft vertragsgemäß nicht; tut er es doch, nur der Fehlername, nie ein Inhalt.
function reportSnapshotError(error: unknown): void {
  console.error('outage-snapshot-error', error instanceof Error ? error.name : 'unknown');
}

function pinErrorDetail(error: PinError, area: SignInArea): string {
  const detail = PIN_ERROR_TEXT[error].detail;
  return error === 'locked' ? `${detail} ${FORGOT_PIN[area]}` : detail;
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
  connection,
  pendingHint,
  emptySubmit,
  headingRef,
  onSubmit,
  onEmpty,
}: {
  readonly connection: ConnectionStatus;
  readonly pendingHint: boolean;
  readonly emptySubmit: boolean;
  readonly headingRef: React.RefObject<HTMLHeadingElement | null>;
  readonly onSubmit: (code: string) => void;
  readonly onEmpty: () => void;
}) {
  const [code, setCode] = useState('');
  useWorkHold(code !== '');
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <main className="empty">
      <h1 ref={headingRef} tabIndex={-1}>
        Tablet einrichten
      </h1>
      {/* Einrichten bleibt möglich: der Code wird nur auf dem Tablet gespeichert. */}
      {isOffline(connection) ? <OutageNote connection={connection} /> : null}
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
