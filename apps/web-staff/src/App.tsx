import { reportClientError } from './error-report/client-error-report';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
} from 'react';
import type { OperatorSessionInfo, SessionInfo } from '@fluvo/schemas';
import { Shell } from './Shell';
import { createNewOrderApi, type NewOrderApi } from './api/new-order';
import { createOwnerClosingApi, type OwnerClosingApi } from './api/owner-closing';
import { createOwnerDayApi, type OwnerDayApi } from './api/owner-day';
import { createOwnerLogApi, type OwnerLogApi } from './api/owner-log';
import { createOwnerOrderApi, type OwnerOrderApi } from './api/owner-order';
import { createOwnerStaffApi, type OwnerStaffApi } from './api/owner-staff';
import { createOwnerCustomerDataApi, type OwnerCustomerDataApi } from './api/owner-customer-data';
import { createOwnerRetentionApi, type OwnerRetentionApi } from './api/owner-retention';
import { createAiIntakeApi, type AiIntakeApi } from './api/ai-intake';
import { createOwnerMenuApi, type OwnerMenuApi } from './api/owner-menu';
import { createOwnerOffersApi, type OwnerOffersApi } from './api/owner-offers';
import { createOwnerZonesApi, type OwnerZonesApi } from './api/owner-zones';
import { createOwnerHoursApi, type OwnerHoursApi } from './api/owner-hours';
import { createHealthApi, type HealthApi } from './api/health';
import { createStaffAccessApi, type StaffAccessApi } from './api/staff-access';
import { DEFAULT_TIMEOUT_MS } from './api/http';
import { isOffline, type ConnectionStatus } from './connectivity/connectivity';
import { accessStartNoticeOf, outageNoticeOf } from './connectivity/outage-notice';
import { OutageAnnouncer } from './connectivity/OutageNote';
import { createTransportSignal, type TransportSignal } from './connectivity/transport-signal';
import { useConnectivity, type ConnectivityTicker } from './connectivity/use-connectivity';
import { NO_OUTAGE_MARKS, nextOutageMarks, type OutageMarks } from './new-order/outage-marks';
import { draftHoldsWork, newDraftId } from './new-order/order-draft';
import {
  hasPendingSubmission,
  useDraftsStore,
  type DraftsStore,
} from './new-order/use-drafts-store';
import { isActivationPath, takeInvitationTokenFromFragment } from './activation/invitation-token';
import { createInvitationsApi, type InvitationsApi } from './api/invitations';
import {
  isOutageLike,
  type AccessArea,
  type ActiveSession,
  type Action,
  type ScreenToast,
  type SignInArea,
  type State,
} from './app-state';
import { enteredArea, signinReducer } from './signin-reducer';
import { ErrorBoundary } from './ErrorBoundary';
import { createAuthApi, type AuthApi, type ListPeopleResult } from './api/auth';
import {
  createOrdersApi,
  type DayOrdersApi,
  type DaySearchApi,
  type OrderAmendApi,
  type OrderHistoryApi,
  type OrdersApi,
  type OutageOrdersApi,
} from './api/orders';
import { createOrderChangedBonApi, type OrderChangedBonApi } from './api/order-changed-bon';
import { createOrderReprintApi, type OrderReprintApi } from './api/order-reprint';
import { createCallbackTicketsApi, type CallbackTicketsApi } from './api/callback-tickets';
import { createPrintingApi, type PrintingApi } from './api/printing';
import {
  clearDeviceCode,
  readDeviceCode,
  takeDeviceCodeFromFragment,
  writeDeviceCode,
} from './device-token';
import { Toast } from './orders/Toast';
import { loadOwnerShellChunk, OwnerArea, type LoadOwnerShell } from './owner/OwnerArea';
import { readOrderIdFromUrl } from './orders/order-url';
import type { LiveSetup } from './live/live-setup';
import { AccessPageView } from './operator/AccessPageView';
import { hasStaffAccessMark } from './operator/access-mark';
import { accessPageOf } from './operator/access-path';
import { sessionCheckOf, type SessionCheck } from './operator/session';
import {
  OperatorAccess,
  type AccessOwnerProps,
  type AccessShellProps,
} from './operator/OperatorAccess';
import { useAccessDrafts } from './operator/use-access-drafts';
import {
  assignLocation,
  defaultAccessEndTimer,
  useOperatorAccess,
  writeDocumentCookie,
  type CookieWriter,
  type LeaveTo,
  type OperatorAccessPorts,
  type AccessEndTimer,
} from './operator/use-operator-access';
import type { AccessEnding } from './operator/AccessBanner';
import { checkedAreaOf, useSessionCheck } from './use-session-check';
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
import {
  ConfirmCodeScreen,
  DeviceUnknownScreen,
  SetupScreen,
  StorageUnavailableScreen,
} from './screens/DeviceScreens';
import { ActivationRoute, ChoiceScreen } from './screens/EntryScreens';
import type { PinKey } from './screens/PinPanel';
import { SigninScreen } from './screens/SigninScreen';
import { LOCKED_REASON, signinBlockedReason } from './screens/signin-text';
import { EnteringScreen, LoadingScreen, StartErrorScreen } from './screens/StartScreens';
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
    // Läuft „Zugriff beenden“, wüsste ein Neuladen nicht, ob es ankam.
    case 'operator':
      return state.ending === 'pending';
    case 'access_page':
      return false;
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
    case 'operator_start':
      return { screen: 'operator', session: action.session, area: action.area, ending: 'idle' };
    case 'show_access_page':
      return { screen: 'access_page', page: action.page, returnTo: action.returnTo ?? null };
    default:
      break;
  }

  if (state.screen === 'operator') return operatorReducer(state, action);

  if (action.type === 'toast' && (state.screen === 'choice' || state.screen === 'signin')) {
    return { ...state, toast: { text: action.text, key: (state.toast?.key ?? 0) + 1 } };
  }
  if (action.type === 'dismiss_toast' && (state.screen === 'choice' || state.screen === 'signin')) {
    return { ...state, toast: null };
  }

  if (state.screen === 'signin') return signinReducer(state, action);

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

  if (action.type === 'connection_back') {
    if (state.screen === 'start_error') return { screen: 'loading' };
    if (state.screen === 'entering')
      return state.error === null ? state : { ...state, error: null };
    return state;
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

  return state;
}

function settledEnding(ending: AccessEnding): AccessEnding {
  return ending === 'failed' ? 'idle' : ending;
}

function operatorReducer(
  state: Extract<State, { readonly screen: 'operator' }>,
  action: Action,
): State {
  switch (action.type) {
    // Eine gescheiterte Meldung zu „Zugriff beenden“ gilt nur, bis sich der Stand ändert; sonst stünde sie veraltet da
    // und würde mit jedem Bereich neu angesagt.
    case 'operator_refreshed':
      return { ...state, session: action.session, ending: settledEnding(state.ending) };
    case 'operator_area':
      return { ...state, area: action.area, ending: settledEnding(state.ending) };
    case 'end_access_pending':
      return { ...state, ending: 'pending' };
    case 'end_access_failed':
      return { ...state, ending: 'failed' };
    default:
      return state;
  }
}

// Fläche samt der Unterzustände, deren Wechsel den Fokus neu setzt.
function screenKeyOf(state: State, peopleFocus: string | null, noticeShown: string): string {
  switch (state.screen) {
    case 'signin':
      return `signin:${peopleFocus ?? (state.expired ? 'expired' : state.active !== null ? 'switch' : 'list')}`;
    case 'entering':
      return `entering:${state.error === null ? 'pending' : `${state.error}:${noticeShown}`}`;
    case 'start_error':
      return `start_error:${state.variant}:${noticeShown}`;
    case 'choice':
      return `choice:${state.denied === null ? 'plain' : 'denied'}`;
    case 'operator':
      return `operator:${state.area}`;
    default:
      return state.screen;
  }
}

// Die Hülle der Annahme steht da, beim Restaurant oder im Betreiber-Zugriff.
function shellShownIn(state: State): boolean {
  return state.screen === 'shell' || (state.screen === 'operator' && state.area === 'annahme');
}

// Was die Adresse beim ersten Start schon entscheidet, bevor eine Sitzung abgefragt wird; `null`: die Sitzung zählt.
function bootFromAddress(staffAccessMark: boolean): Action | null {
  // Die Seiten rund um den Betreiber-Zugriff fragen keine Sitzung ab (ADR 0075).
  const accessPage = accessPageOf(window.location.pathname);
  if (accessPage !== null) return { type: 'show_access_page', page: accessPage };
  // Im Betreiber-Zugriff weder Einladung noch Geräte-Code: beide legten einen Code auf diesem Rechner ab. Das Fragment
  // verschwindet trotzdem aus Adresse und Verlauf; abgelegt wird nichts.
  if (staffAccessMark) {
    if (window.location.hash !== '') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    return null;
  }
  // Die Aktivierungsseite ist öffentlich und fragt keine Sitzung ab.
  if (isActivationPath(window.location.pathname)) {
    return { type: 'to_activation', token: takeInvitationTokenFromFragment() };
  }
  const incoming = takeDeviceCodeFromFragment();
  if (incoming === null) return null;
  const stored = readDeviceCode();
  if (stored === null) return writeDeviceCode(incoming) ? null : { type: 'storage_unavailable' };
  return stored === incoming ? null : { type: 'confirm_code', incoming };
}

// Nur was diese Sitzung schon per PIN geöffnet hat, übersteht das Neuladen. Die Adresse allein führt nicht hinein,
// auch nicht eine Inhaber-Sitzung aus der Annahme (ADR 0050 Punkt 4, 5).
function personStartAction(session: SessionInfo): Action {
  const ownerPath = isOwnerPath(window.location.pathname);
  const staysInOwnerArea =
    ownerPath &&
    session.user.role === 'owner' &&
    isOwnerAreaEntryOf(window.history.state, session.signed_in_at);
  if (ownerPath && !staysInOwnerArea) {
    window.history.replaceState(null, '', pathForView('orders'));
  }
  return { type: 'start_ok', session, area: staysInOwnerArea ? 'owner' : 'annahme' };
}

// Im Inhaber-Bereich trägt der Eintrag die Marke des Zugriffs, damit Zurück wie beim Inhaber zwischen den Seiten
// wechselt. Ob `/neu` offen ist, entscheidet die Hülle an der Befugnis.
function operatorAreaAtStart(session: OperatorSessionInfo): AccessArea {
  const { pathname } = window.location;
  if (isOwnerPath(pathname)) {
    window.history.replaceState(ownerAreaEntry(session.access_started_at), '', pathname);
    return 'owner';
  }
  return 'annahme';
}

interface StartContext {
  // Erste Prüfung seit dem Laden der Seite (kein „Neu beginnen“).
  readonly firstBoot: boolean;
  readonly staffAccessMark: boolean;
  readonly readStaffAccessMark: () => boolean;
  readonly reloadPage: () => void;
  readonly accessExpired: () => void;
  readonly dropSnapshot: () => void;
  readonly dispatch: Dispatch<Action>;
}

type AnsweredSession = Extract<SessionCheck, { status: 'operator' | 'ok' | 'unauthenticated' }>;

// Hat der Server zur Sitzung geantwortet? Sonst zählt beim Start der Stand für den Ausfall.
function isAnswered(session: SessionCheck): session is AnsweredSession {
  return (
    session.status === 'operator' || session.status === 'ok' || session.status === 'unauthenticated'
  );
}

// Was eine Antwort des Servers zur Sitzung beim Start auslöst.
function startOnAnswer(session: AnsweredSession, context: StartContext): void {
  const { firstBoot, staffAccessMark, dispatch } = context;
  if (session.status === 'operator') {
    // Lief der Tab schon (als Restaurant, mit Entwürfen und Stand für den Ausfall) und fehlte beim Start der Merker,
    // lädt er neu: Erst ein neuer Start richtet für den Zugriff nichts auf dem Rechner ein (`planStart`).
    if (!firstBoot && !staffAccessMark) context.reloadPage();
    else
      dispatch({
        type: 'operator_start',
        session: session.session,
        area: operatorAreaAtStart(session.session),
      });
  } else if (session.status === 'ok') {
    // Umgekehrt: Startete der Tab mit Merker und ist er jetzt weg (eine Person hat sich angemeldet, der Server löscht ihn
    // dabei), lädt er neu, damit ein neuer Start Ablage, Service Worker und Meldeweg einrichtet. Liegt der Merker noch,
    // fände ihn auch der neue Start wieder: dann kein Neuladen, sonst liefe es im Kreis.
    if (staffAccessMark && !context.readStaffAccessMark()) context.reloadPage();
    else dispatch(personStartAction(session.session));
  } else if (session.status === 'unauthenticated' && staffAccessMark) {
    context.accessExpired();
  } else {
    context.dropSnapshot();
    // „Nicht eingerichtet" (Server erreichbar, keine Sitzung, kein Code) von „keine Verbindung"
    // unterscheiden: ein Netz-/Serverfehler fällt NICHT auf den Einrichtungsweg (ADR 0037, Review).
    if (readDeviceCode() === null) dispatch({ type: 'need_setup' });
    else dispatch({ type: 'to_choice' });
  }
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
  // Tagespreis-Angebote des Inhabers.
  readonly ownerOffersApi?: OwnerOffersApi;
  // Lieferzonen und Abholzeit des Inhabers.
  readonly ownerZonesApi?: OwnerZonesApi;
  // Öffnungszeiten und Ausnahmen des Inhabers.
  readonly ownerHoursApi?: OwnerHoursApi;
  // Mitarbeiter und Geräte des Inhabers.
  readonly ownerStaffApi?: OwnerStaffApi;
  // Protokoll des Inhabers.
  readonly ownerLogApi?: OwnerLogApi;
  // Auskunft und Löschung von Kundendaten.
  readonly ownerCustomerDataApi?: OwnerCustomerDataApi;
  // Löschfristen des Restaurants.
  readonly ownerRetentionApi?: OwnerRetentionApi;
  // Schalter der KI-Annahme, für Inhaber und Annahme.
  readonly aiIntakeApi?: AiIntakeApi;
  // Lese-Ansicht einer Bestellung aus dem Protokoll.
  readonly ownerOrderApi?: OwnerOrderApi;
  // Uhr der sichtbaren PIN-Sperre.
  readonly lockClock?: LockClock;
  readonly orderAmendApi?: OrderAmendApi;
  // Nachdruck eines Bon-Exemplars im Blatt auf „Heute“.
  readonly orderReprintApi?: OrderReprintApi;
  // Geänderter Bon nach dem Ändern einer Bestellung.
  readonly orderChangedBonApi?: OrderChangedBonApi;
  // Druckzustand: Hinweis oben auf Übersicht und „Heute“, Stand der Bons im Detailblatt, Satz zum Bon.
  readonly printingApi?: PrintingApi;
  // Rückruf-Zettel der Telefon-KI in der Übersicht.
  readonly callbackTicketsApi?: CallbackTicketsApi;
  // Live-Meldung der Annahme (ADR 0076); ohne Angabe bleibt sie aus (Tests), wie der Stand für den Ausfall.
  readonly live?: LiveSetup;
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
  // „Zugriff beenden“ des Betreibers im Betrieb.
  readonly staffAccessApi?: StaffAccessApi;
  // Der Merker des Betreiber-Zugriffs lag beim Start vor (ADR 0075): nichts auf dem Rechner lesen oder ablegen, und
  // ohne Sitzung gilt der Zugriff als beendet statt dass die Anmeldung des Restaurants erscheint.
  readonly staffAccessMark?: boolean;
  // Zum spätesten Ende des Betreiber-Zugriffs; hereingereicht, damit Tests es auslösen.
  readonly accessEndTimer?: AccessEndTimer;
  // Seite neu laden; hereingereicht, damit Tests es sehen.
  readonly reloadPage?: () => void;
  // Liest den Merker des Betreiber-Zugriffs jetzt (nicht beim Start); hereingereicht, damit Tests ihn verschwinden lassen.
  readonly readStaffAccessMark?: () => boolean;
  // Schreibt ein Cookie, zum Löschen des Merkers nach dem Ende; hereingereicht, damit Tests es sehen.
  readonly writeCookie?: CookieWriter;
  // Verlässt die App nach „Zugriff beenden“ zur Kundenseite im Betreiber-Bereich; hereingereicht, damit Tests es sehen.
  readonly leaveTo?: LeaveTo;
}

export type SessionTicker = (onTick: () => void) => () => void;

// Ein Kiosk-Tablet verliert nie den Fokus: alle 5 Minuten die Sitzung leicht nachfragen, damit Ablauf und
// Wechsel des Geschäftstags auch ohne Fokuswechsel ankommen.
const SESSION_CHECK_MS = 5 * 60 * 1000;
function reloadWindow(): void {
  window.location.reload();
}
function readStaffAccessMarkCookie(): boolean {
  return hasStaffAccessMark(document.cookie);
}

const defaultSessionTicker: SessionTicker = (onTick) => {
  const timer = setInterval(onTick, SESSION_CHECK_MS);
  return () => clearInterval(timer);
};

const defaultTransport = createTransportSignal();
const defaultApi = createAuthApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOrdersApi = createOrdersApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOrderReprintApi = createOrderReprintApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOrderChangedBonApi = createOrderChangedBonApi(
  fetch,
  DEFAULT_TIMEOUT_MS,
  defaultTransport,
);
// Ohne Meldung an den Verbindungszustand: Der Druckzustand wird im Hintergrund abgefragt; ob die Verbindung trägt,
// entscheiden die Lesewege und Befehle, die jemand auslöst, und die Gesundheitsprüfung.
const defaultPrintingApi = createPrintingApi(fetch, DEFAULT_TIMEOUT_MS);
const defaultCallbackTicketsApi = createCallbackTicketsApi(
  fetch,
  DEFAULT_TIMEOUT_MS,
  defaultTransport,
);
const defaultNewOrderApi = createNewOrderApi(fetch, DEFAULT_TIMEOUT_MS, Date.now, defaultTransport);
const defaultOwnerMenuApi = createOwnerMenuApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerDayApi = createOwnerDayApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerClosingApi = createOwnerClosingApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerOffersApi = createOwnerOffersApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerZonesApi = createOwnerZonesApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerHoursApi = createOwnerHoursApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerStaffApi = createOwnerStaffApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerLogApi = createOwnerLogApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultOwnerCustomerDataApi = createOwnerCustomerDataApi(
  fetch,
  DEFAULT_TIMEOUT_MS,
  defaultTransport,
);
const defaultOwnerRetentionApi = createOwnerRetentionApi(
  fetch,
  DEFAULT_TIMEOUT_MS,
  defaultTransport,
);
const defaultOwnerOrderApi = createOwnerOrderApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
// Ohne Meldung an den Verbindungszustand wie der Druckstatus: Der Stand der KI wird auch im Hintergrund gelesen (Takt der
// Sitzung); ob die Verbindung trägt, entscheiden die Lesewege und Befehle der Seiten und die Gesundheitsprüfung.
const defaultAiIntakeApi = createAiIntakeApi(fetch, DEFAULT_TIMEOUT_MS);
const defaultHealthApi = createHealthApi();
const defaultInvitationsApi = createInvitationsApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);
const defaultStaffAccessApi = createStaffAccessApi(fetch, DEFAULT_TIMEOUT_MS, defaultTransport);

// Was der Betreiber-Zugriff außerhalb der Anzeige braucht; ohne Angabe die Standard-Wege.
function accessPortsOf(props: AppProps): OperatorAccessPorts {
  return {
    staffAccess: props.staffAccessApi ?? defaultStaffAccessApi,
    auth: props.api ?? defaultApi,
    endTimer: props.accessEndTimer ?? defaultAccessEndTimer,
    writeCookie: props.writeCookie ?? writeDocumentCookie,
    leaveTo: props.leaveTo ?? assignLocation,
  };
}

// Offene Eingaben gehören dem Tablet, nicht der Sitzung: sie überstehen Personenwechsel und neue
// Anmeldung, weil die Hülle dabei aushängt, die App aber bleibt (nur im Arbeitsspeicher). Der Speicher
// liegt über der Fehlergrenze der Bildschirme: stürzt eine Ansicht ab, bleiben Entwürfe und die Warnung
// beim Verlassen der Seite erhalten. Ebenso der Verbindungszustand (ADR 0013), die Marken der Eingaben,
// die während einer Störung offen waren, und „Verbindung wieder da“ bis „Übergaben nachgetragen“: sie
// überstehen den Wechsel der Ansicht, Personenwechsel und neue Anmeldung.
export function App(props: AppProps) {
  const drafts = useDraftsStore(newDraftId);
  const transport = props.transport ?? defaultTransport;
  const connection = useConnectivity({
    health: props.healthApi ?? defaultHealthApi,
    transport,
    ticker: props.connectivityTicker,
  });
  // Ist der Stand der Live-Meldung länger nicht abrufbar, meldet sie das wie eine gescheiterte Anfrage: Die Prüfung der
  // Verbindung entscheidet dann, ob auf Papier gearbeitet wird, auch wenn niemand tippt.
  const liveGiven = props.live;
  const live = useMemo(
    () =>
      liveGiven === undefined
        ? undefined
        : { ...liveGiven, reportOutage: () => transport.report('unreachable') },
    [liveGiven, transport],
  );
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
  // Im Betreiber-Zugriff gibt es keinen Stand, auch keinen gelesenen eines anderen Restaurants.
  const [snapshots] = useState((): OutageSnapshots | null =>
    props.snapshotStorage === undefined || props.staffAccessMark === true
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
            {...(live === undefined ? {} : { live })}
            accessPorts={accessPortsOf(props)}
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

// Die APIs des Inhaberbereichs; ohne Angabe die Standard-APIs.
function ownerAreaApis(
  props: Pick<
    AppProps,
    | 'ownerMenuApi'
    | 'ownerDayApi'
    | 'ownerClosingApi'
    | 'ownerOffersApi'
    | 'ownerZonesApi'
    | 'ownerHoursApi'
    | 'ownerStaffApi'
    | 'ownerLogApi'
    | 'ownerCustomerDataApi'
    | 'ownerRetentionApi'
    | 'aiIntakeApi'
    | 'ownerOrderApi'
  >,
) {
  return {
    api: props.ownerMenuApi ?? defaultOwnerMenuApi,
    dayApi: props.ownerDayApi ?? defaultOwnerDayApi,
    closingApi: props.ownerClosingApi ?? defaultOwnerClosingApi,
    offersApi: props.ownerOffersApi ?? defaultOwnerOffersApi,
    zonesApi: props.ownerZonesApi ?? defaultOwnerZonesApi,
    hoursApi: props.ownerHoursApi ?? defaultOwnerHoursApi,
    staffApi: props.ownerStaffApi ?? defaultOwnerStaffApi,
    logApi: props.ownerLogApi ?? defaultOwnerLogApi,
    customerDataApi: props.ownerCustomerDataApi ?? defaultOwnerCustomerDataApi,
    retentionApi: props.ownerRetentionApi ?? defaultOwnerRetentionApi,
    aiIntakeApi: props.aiIntakeApi ?? defaultAiIntakeApi,
    orderApi: props.ownerOrderApi ?? defaultOwnerOrderApi,
  };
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
  lockClock = systemLockClock,
  orderAmendApi = defaultOrdersApi,
  orderReprintApi = defaultOrderReprintApi,
  orderChangedBonApi = defaultOrderChangedBonApi,
  printingApi = defaultPrintingApi,
  callbackTicketsApi = defaultCallbackTicketsApi,
  live,
  sessionTicker = defaultSessionTicker,
  staffAccessMark = false,
  accessPorts,
  reloadPage = reloadWindow,
  readStaffAccessMark = readStaffAccessMarkCookie,
  drafts,
  connection,
  outageMarks,
  reconnected,
  onRecovered,
  outageSayDelayMs,
  snapshots,
  snapshotNotSaved,
  snapshotNotDeleted,
  ...ownerApis
}: AppProps & {
  readonly accessPorts: OperatorAccessPorts;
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
  const startNoticeOf = staffAccessMark ? accessStartNoticeOf : outageNoticeOf;
  const notice = startNoticeOf(connection);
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
  const businessDay = state.screen === 'shell' ? state.session.business_day : null;
  const sessionTenant = state.screen === 'shell' ? state.session.tenant_id : null;
  // Der Stand prüft Tag und Tenant der Sitzung selbst und löscht sich, wenn sie nicht mehr passen. Das Ergebnis
  // (auch ein gescheitertes Löschen) wertet der Baustein aus und meldet es über seinen Zustand.
  useEffect(() => {
    if (businessDay === null || sessionTenant === null) return;
    void snapshots?.load({ businessDay, tenantId: sessionTenant });
  }, [businessDay, sessionTenant, snapshots]);
  const bootedRef = useRef(false);

  // Betreiber-Zugriff (ADR 0075): Seiten zum Zugriff, „Zugriff beenden“ und der Wechsel der Bereiche ohne PIN.
  const access = useOperatorAccess(useAccessDrafts(state, drafts, accessPorts), state, dispatch);
  const { accessExpired, onAccessCheck } = access;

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
    const firstBoot = !bootedRef.current;
    if (firstBoot) {
      bootedRef.current = true;
      const boot = bootFromAddress(staffAccessMark);
      if (boot !== null) {
        dispatch(boot);
        return;
      }
    }
    let cancelled = false;
    void (async () => {
      let session: SessionCheck;
      try {
        session = sessionCheckOf(await api.getSession());
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, ein Fehler mit „Erneut versuchen".
        if (!cancelled) dispatch({ type: 'start_error', variant: 'error' });
        return;
      }
      if (cancelled) return;
      if (isAnswered(session)) {
        startOnAnswer(session, {
          firstBoot,
          staffAccessMark,
          readStaffAccessMark,
          reloadPage,
          accessExpired,
          dropSnapshot,
          dispatch,
        });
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
  }, [
    state.screen,
    api,
    snapshots,
    dropSnapshot,
    staffAccessMark,
    readStaffAccessMark,
    accessExpired,
    reloadPage,
  ]);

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
      let session: SessionCheck;
      try {
        session = sessionCheckOf(await api.getSession());
      } catch {
        session = { status: 'error' };
      }
      if (startedSnapshotCheck.current !== snapshotCheck) return;
      if (session.status === 'operator') {
        // Der Stand gehört einem Restaurant-Gerät; der Zugriff beginnt neu, ohne ihn.
        dispatch({ type: 'restart' });
      } else if (session.status === 'ok') {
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
    // Im Betreiber-Zugriff gibt es keine Anmeldung einer Person: kein Geräte-Code, keine Personenliste.
    if (staffAccessMark) {
      accessExpired();
      return;
    }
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
  }, [peopleLoading, api, staffAccessMark, accessExpired]);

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
    (action: PinKey) => {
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
        const session = sessionCheckOf(await api.getSession());
        // Während der Prüfung wurde die Person gewechselt: dieser Versuch zählt nicht mehr.
        if (generationRef.current !== generation) return;
        if (session.status === 'ok' && session.session.user.user_id === selectedId) {
          // Neue Anmeldung ohne „entering“: die Hülle liest ihre Ansicht beim Einhängen aus dem Pfad.
          startAtOverview();
          dispatch({ type: 'session_found', generation, session: session.session });
          return;
        }
        // Ohne Antwort bleibt offen, ob der verlorene Login ankam: nicht anmelden, den Fehler zeigen. Eine andere
        // Sitzung (auch die des Betreibers) ersetzt die Anmeldung wie bisher.
        if (
          session.status === 'network' ||
          session.status === 'timeout' ||
          session.status === 'error'
        ) {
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
      let session: SessionCheck;
      try {
        session = sessionCheckOf(await api.getSession());
      } catch {
        if (!cancelled) dispatch({ type: 'entering_failed', variant: 'error' });
        return;
      }
      if (cancelled) return;
      // Eine Sitzung des Betreibers ist nicht die eben angemeldete Person: neu beginnen, der Start entscheidet.
      if (session.status === 'operator') dispatch({ type: 'restart' });
      else if (session.status === 'ok') dispatch({ type: 'entered', session: session.session });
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
  // Mit dem Merker des Betreiber-Zugriffs gibt es keine Anmeldung, zu der es zurückginge.
  const sessionExpired = useCallback(() => {
    if (staffAccessMark) return accessExpired();
    dropSnapshot();
    dispatch({ type: 'to_signin', expired: true });
  }, [dropSnapshot, staffAccessMark, accessExpired]);
  const ownerSessionExpired = useCallback(() => {
    if (staffAccessMark) return accessExpired();
    dropSnapshot();
    dispatch({ type: 'to_signin', expired: true, area: 'owner' });
  }, [dropSnapshot, staffAccessMark, accessExpired]);

  // Vom Personenwechsel zurück in eine Ansicht der Hülle, ohne Neuladen: die Adresse zuerst, denn die
  // Hülle liest ihre Ansicht beim Einhängen aus dem Pfad.
  const backToShell = (view: ShellView) => {
    const path = pathForView(view);
    if (window.location.pathname !== path) window.history.pushState(null, '', path);
    dispatch({ type: 'back_to_shell' });
  };

  // Sitzung bei Rückkehr an das Tablet und im Takt erneut prüfen, auch im Betreiber-Zugriff.
  const loadSnapshot = useCallback(() => void snapshots?.load(), [snapshots]);
  useSessionCheck({
    area: checkedAreaOf(state),
    api,
    ticker: sessionTicker,
    dispatch,
    dropSnapshot,
    refreshSnapshot,
    loadSnapshot,
    staffAccessMark,
    accessExpired,
    onAccessCheck,
  });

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
  const screenKey = screenKeyOf(state, peopleFocus, notice === null ? 'plain' : 'notice');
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
      // Im Betreiber-Zugriff nur die Annahme; der Inhaber-Bereich setzt seinen Fokus selbst.
      case 'operator':
      case 'shell':
        // Öffnet die Hülle mit einem Blatt (Neuladen auf `?order=`), hat dessen Überschrift den Fokus
        // schon; die Hauptüberschrift darf ihn ihr nicht nehmen.
        if (!shellShownIn(state) || document.activeElement?.closest('[role="dialog"]')) break;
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
  // ihre eigene, auch im Betreiber-Zugriff.
  const shellShown = shellShownIn(state);
  return (
    <>
      {renderScreen()}
      {shellShown ? null : (
        <OutageAnnouncer
          connection={connection}
          withPaper={!staffAccessMark && state.screen !== 'access_page'}
          {...(outageSayDelayMs === undefined ? {} : { mountDelayMs: outageSayDelayMs })}
        />
      )}
      {/* Hülle und Personenwechsel tragen den Stand in ihrer Leiste. */}
      {shellShown ||
      (state.screen === 'signin' && state.active !== null && state.area === 'annahme') ? null : (
        <LooseUpdateNote />
      )}
      {shellShown ? null : (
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
    // Was die Annahme und der Inhaber-Bereich brauchen, beim Restaurant wie im Betreiber-Zugriff.
    const shellProps = {
      ordersApi,
      dayOrdersApi,
      daySearchApi,
      orderHistoryApi,
      newOrderApi,
      orderAmendApi,
      orderReprintApi,
      orderChangedBonApi,
      printingApi,
      callbackTicketsApi,
      aiIntakeApi: ownerApis.aiIntakeApi ?? defaultAiIntakeApi,
      drafts,
      connection,
      outageMarks,
      reconnected,
      onRecovered,
      ...(outageSayDelayMs === undefined ? {} : { outageSayDelayMs }),
      headingRef: shellHeadingRef,
    } satisfies AccessShellProps;
    const ownerProps = {
      load: loadOwnerShell,
      ...ownerAreaApis(ownerApis),
      ordersApi,
      connection,
    } satisfies AccessOwnerProps;

    if (state.screen === 'access_page')
      return <AccessPageView {...state} orderUnclear={drafts.clearedWhilePending} />;

    if (state.screen === 'operator') {
      return (
        <OperatorAccess
          session={state.session}
          area={state.area}
          ending={state.ending}
          returnsAfterEnd={access.returnsAfterEnd && !hasPendingSubmission(drafts.state)}
          onEnd={access.endAccess}
          onToOwner={access.toOwner}
          onToAnnahme={access.toAnnahme}
          onExpired={accessExpired}
          owner={ownerProps}
          shell={shellProps}
        />
      );
    }

    if (state.screen === 'loading') {
      return (
        <LoadingScreen connection={connection} noticeOf={startNoticeOf} statusRef={loadingRef} />
      );
    }

    if (state.screen === 'start_error') {
      return (
        <StartErrorScreen
          variant={state.variant}
          notice={notice}
          snapshotNotDeleted={snapshotNotDeleted}
          headingRef={startErrorRef}
          dispatch={dispatch}
        />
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
      return <StorageUnavailableScreen headingRef={storageRef} dispatch={dispatch} />;
    }

    if (state.screen === 'confirm_code') {
      return (
        <ConfirmCodeScreen incoming={state.incoming} headingRef={confirmRef} dispatch={dispatch} />
      );
    }

    if (state.screen === 'setup') {
      return (
        <SetupScreen
          connection={connection}
          pendingHint={resetWhilePending}
          emptySubmit={state.emptySubmit}
          headingRef={setupHeadingRef}
          dispatch={dispatch}
        />
      );
    }

    if (state.screen === 'device_unknown') {
      return <DeviceUnknownScreen pendingHint={resetWhilePending} headingRef={deviceUnknownRef} />;
    }

    if (state.screen === 'activation') {
      return (
        <ActivationRoute
          token={state.token}
          connection={connection}
          api={invitationsApi}
          dropSnapshot={dropSnapshot}
          dispatch={dispatch}
        />
      );
    }

    if (state.screen === 'choice') {
      return (
        <ChoiceScreen
          active={state.active}
          denied={state.denied}
          connection={connection}
          openInputs={drafts.state.drafts.filter(draftHoldsWork).length}
          snapshotNotDeleted={snapshotNotDeleted}
          headingRef={choiceHeadingRef}
          deniedRef={deniedNoteRef}
          dispatch={dispatch}
        />
      );
    }

    if (state.screen === 'owner') {
      return (
        <OwnerArea
          {...ownerProps}
          session={state.session}
          leave={state.leave}
          onLeave={() => void leaveOwner()}
          onSessionExpired={ownerSessionExpired}
        />
      );
    }

    // Derselbe Bildschirm für beide Zustände, damit beim Übergang der Ladehinweis samt Fokus bleibt.
    if (state.screen === 'entering' || state.screen === 'denying') {
      return (
        <EnteringScreen
          brandArea={state.screen === 'denying' ? null : 'Annahme'}
          error={state.screen === 'denying' ? null : state.error}
          connection={connection}
          notice={notice}
          statusRef={setEnteringRef}
          dispatch={dispatch}
        />
      );
    }

    if (state.screen === 'shell') {
      return (
        <Shell
          {...shellProps}
          session={state.session}
          onSwitchPerson={() => dispatch({ type: 'switch_person' })}
          live={live}
          onSessionExpired={sessionExpired}
          onShowAreaChoice={() => dispatch({ type: 'open_choice' })}
          onOpenListLoaded={() => refreshSnapshot(state.session)}
          snapshotNotSaved={snapshotNotSaved}
        />
      );
    }

    // screen === 'signin'
    return renderSignin(state);
  }

  function renderSignin(signin: Extract<State, { readonly screen: 'signin' }>) {
    return (
      <SigninScreen
        state={signin}
        connection={connection}
        pinLocked={pinLocked}
        signinOutage={signinOutage}
        peopleErrorReplaced={peopleErrorReplaced}
        snapshotNotDeleted={snapshotNotDeleted}
        outageNoteRef={outageNoteRef}
        switchNoteRef={switchNoteRef}
        expiredNoteRef={expiredNoteRef}
        peopleHeadingRef={peopleHeadingRef}
        peopleErrorRef={peopleErrorRef}
        pinHeadingRef={pinHeadingRef}
        dispatch={dispatch}
        onPinKey={pressPinKey}
        submit={submit}
        logout={logout}
        backToShell={backToShell}
      />
    );
  }
}

// Der Baustein des Stands wirft vertragsgemäß nicht; tut er es doch, nur der Fehlername, nie ein Inhalt.
function reportSnapshotError(error: unknown): void {
  console.error('outage-snapshot-error', error instanceof Error ? error.name : 'unknown');
  reportClientError('client.outage_snapshot', { error });
}
