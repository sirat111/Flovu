import type { SessionInfo } from '@fluvo/schemas';
import {
  isOutageLike,
  type Action,
  type SignInArea,
  type SigninState,
  type State,
} from './app-state';

export const PIN_MIN = 4; // Anmelden ab 4 Ziffern (ADR 0025)
const PIN_MAX = 6;

// Welche Fläche eine Sitzung im gewählten Bereich bekommt. Für den Inhaberbereich zählt allein die Rolle vom
// Server; die Annahme steht jeder Person offen, auch dem Inhaber.
export function enteredArea(session: SessionInfo, area: SignInArea): State {
  if (area === 'annahme') return { screen: 'shell', session };
  return session.user.role === 'owner'
    ? { screen: 'owner', session, leave: 'idle' }
    : { screen: 'denying', session };
}

// Übergänge des Anmelde-Bildschirms, auch als Personenwechsel aus einer laufenden Sitzung. Aktionen, die
// für jeden Bildschirm gelten (Neustart, Hinweise), entscheidet der Aufrufer vorher. Wo sich nichts ändert,
// kommt derselbe Zustand zurück, damit React nicht neu rendert.
export function signinReducer(state: SigninState, action: Action): State {
  if (action.type === 'connection_changed') {
    // Ein angesagter Sperrgrund gehört zum Tipp, nicht zur Verbindung: kehrt derselbe Grund nach einem
    // Wechsel zurück, darf er nicht von selbst erneut angesagt werden.
    return state.blockedSaid !== null && state.blockedSaid !== 'silent'
      ? { ...state, blockedSaid: 'silent' }
      : state;
  }
  if (action.type === 'connection_back') return afterConnectionBack(state);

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
  return entryReducer(state, action);
}

function afterConnectionBack(state: SigninState): State {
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

// Personenwahl, PIN-Eingabe und die Antworten auf einen Anmeldeversuch.
function entryReducer(state: SigninState, action: Action): State {
  switch (action.type) {
    case 'people_loaded':
      return { ...state, people: action.people, peopleError: null };
    case 'people_failed':
      return { ...state, peopleError: action.error };
    case 'retry_people':
      return { ...state, people: 'loading', peopleError: null };
    case 'select':
      return freshAttempt(state, action.id);
    case 'unpick':
      return freshAttempt(state, null);
    case 'lock_over':
      return {
        ...state,
        error: state.error === 'locked' ? null : state.error,
        blockedSaid: null,
        lockOverSaid: true,
      };
    case 'digit':
      return typeDigit(state, action.d);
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
      return loginResult(state, action);
    default:
      return state;
  }
}

// Jede Änderung der Auswahl beginnt einen neuen Versuch; der Zähler entwertet Antworten auf den alten.
function freshAttempt(state: SigninState, selectedId: string | null): State {
  return {
    ...state,
    selectedId,
    pin: '',
    error: null,
    submitting: false,
    generation: state.generation + 1,
    loginTimedOut: false,
    blockedSaid: null,
    lockOverSaid: false,
  };
}

function typeDigit(state: SigninState, digit: string): State {
  if (state.submitting || state.pin.length >= PIN_MAX) return state;
  return {
    ...state,
    pin: state.pin + digit,
    error: state.error === 'invalid' ? null : state.error,
    blockedSaid: null,
    lockOverSaid: false,
  };
}

function loginResult(
  state: SigninState,
  action: Extract<Action, { readonly type: 'login_result' }>,
): State {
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
}
