import { describe, expect, it } from 'vitest';
import type { PersonForDevice, SessionInfo } from '@fluvo/schemas';
import type { Action, LoadError, PinError, SigninState, State } from './app-state';
import { signinReducer } from './signin-reducer';

// Übergänge des Anmelde-Bildschirms (Personen + PIN, ADR 0025/0037), auch als Personenwechsel aus einer
// laufenden Sitzung. Wo sich nichts ändert, kommt derselbe Zustand zurück — React rendert dann nicht neu.
// Aktionen, die für alle Bildschirme gelten (Neustart, Hinweise), entscheidet die App-Hülle vorher.
// Erfundene, erkennbar unechte Testdaten.

const ALEX: PersonForDevice = {
  user_id: '11111111-1111-4111-8111-111111111111',
  display_name: 'Aushilfe Alex (erfunden)',
  role: 'annahme',
};
const OWNER: PersonForDevice = {
  user_id: '22222222-2222-4222-8222-222222222222',
  display_name: 'Inhaber Test (erfunden)',
  role: 'owner',
};

const SESSION: SessionInfo = {
  user: ALEX,
  signed_in_at: '2026-10-06T10:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};
const OWNER_SESSION: SessionInfo = { ...SESSION, user: OWNER };

function signin(overrides: Partial<Omit<SigninState, 'screen'>> = {}): SigninState {
  return {
    screen: 'signin',
    area: 'annahme',
    toast: null,
    lockOverSaid: false,
    people: [ALEX, OWNER],
    peopleError: null,
    selectedId: ALEX.user_id,
    pin: '',
    error: null,
    expired: false,
    submitting: false,
    generation: 2,
    loginTimedOut: false,
    blockedSaid: null,
    blockedSeq: 0,
    active: null,
    ...overrides,
  };
}

// Für Folgen von Aktionen: der nächste Schritt setzt voraus, dass die Anmeldung noch offen ist.
function stillSignin(state: State): SigninState {
  if (state.screen !== 'signin') throw new Error(`expected signin, got ${state.screen}`);
  return state;
}

const SWITCHING = { session: SESSION, loggingOut: false, logoutError: false } as const;

describe('signinReducer — Personenliste', () => {
  it('übernimmt die geladenen Personen und vergisst einen Ladefehler', () => {
    const state = signin({ people: 'loading', peopleError: 'network' });
    expect(signinReducer(state, { type: 'people_loaded', people: [OWNER] })).toEqual({
      ...state,
      people: [OWNER],
      peopleError: null,
    });
  });

  it('merkt sich einen Ladefehler und lässt die Liste stehen', () => {
    const state = signin({ people: 'loading' });
    expect(signinReducer(state, { type: 'people_failed', error: 'throttled' })).toEqual({
      ...state,
      peopleError: 'throttled',
    });
  });

  it('lädt auf „Erneut versuchen“ neu', () => {
    const state = signin({ peopleError: 'error' });
    expect(signinReducer(state, { type: 'retry_people' })).toEqual({
      ...state,
      people: 'loading',
      peopleError: null,
    });
  });
});

describe('signinReducer — Personenwahl', () => {
  const busy = signin({
    selectedId: OWNER.user_id,
    pin: '1234',
    error: 'invalid',
    submitting: true,
    generation: 5,
    loginTimedOut: true,
    blockedSaid: { text: 'Grund', key: 3 },
    blockedSeq: 3,
    lockOverSaid: true,
  });

  it('wählt eine Person neu und beginnt einen frischen Versuch', () => {
    expect(signinReducer(busy, { type: 'select', id: ALEX.user_id })).toEqual({
      ...busy,
      selectedId: ALEX.user_id,
      pin: '',
      error: null,
      submitting: false,
      generation: 6,
      loginTimedOut: false,
      blockedSaid: null,
      lockOverSaid: false,
    });
  });

  it('hebt die Wahl auf und beginnt ebenso frisch', () => {
    expect(signinReducer(busy, { type: 'unpick' })).toEqual({
      ...busy,
      selectedId: null,
      pin: '',
      error: null,
      submitting: false,
      generation: 6,
      loginTimedOut: false,
      blockedSaid: null,
      lockOverSaid: false,
    });
  });

  it('zählt auch bei derselben Person weiter, damit ein altes Ergebnis nicht mehr zählt', () => {
    const state = signin({ generation: 9 });
    const next = signinReducer(state, { type: 'select', id: ALEX.user_id });
    expect(next).toMatchObject({ screen: 'signin', generation: 10 });
  });
});

describe('signinReducer — PIN-Eingabe', () => {
  it('hängt eine Ziffer an und nimmt eine angesagte Sperre und „Sperre vorbei“ zurück', () => {
    const state = signin({
      pin: '12',
      blockedSaid: { text: 'Grund', key: 1 },
      blockedSeq: 1,
      lockOverSaid: true,
    });
    expect(signinReducer(state, { type: 'digit', d: '7' })).toEqual({
      ...state,
      pin: '127',
      blockedSaid: null,
      lockOverSaid: false,
    });
  });

  it('löscht mit der ersten Ziffer nur den Fehler „falsche PIN“', () => {
    const invalid = signin({ pin: '', error: 'invalid' });
    expect(signinReducer(invalid, { type: 'digit', d: '1' })).toMatchObject({
      pin: '1',
      error: null,
    });
    const kept: readonly PinError[] = [
      'locked',
      'throttled',
      'network',
      'timeout',
      'bad_request',
      'error',
    ];
    for (const error of kept) {
      expect(signinReducer(signin({ error }), { type: 'digit', d: '1' })).toMatchObject({
        pin: '1',
        error,
      });
    }
  });

  it('nimmt die sechste Ziffer noch an', () => {
    const state = signin({ pin: '12345' });
    expect(signinReducer(state, { type: 'digit', d: '6' })).toMatchObject({ pin: '123456' });
  });

  it('nimmt bei sechs Ziffern keine weitere an und gibt denselben Zustand zurück', () => {
    const state = signin({ pin: '123456', blockedSaid: { text: 'Grund', key: 1 } });
    expect(signinReducer(state, { type: 'digit', d: '7' })).toBe(state);
  });

  it('nimmt während des Anmeldens keine Ziffer und kein Löschen an', () => {
    const state = signin({ pin: '1234', submitting: true });
    expect(signinReducer(state, { type: 'digit', d: '5' })).toBe(state);
    expect(signinReducer(state, { type: 'del' })).toBe(state);
  });

  it('löscht die letzte Ziffer, lässt einen Fehler stehen und nimmt Ansagen zurück', () => {
    const state = signin({
      pin: '123',
      error: 'invalid',
      blockedSaid: 'silent',
      lockOverSaid: true,
    });
    expect(signinReducer(state, { type: 'del' })).toEqual({
      ...state,
      pin: '12',
      blockedSaid: null,
      lockOverSaid: false,
    });
  });

  it('lässt beim Löschen ohne Ziffern die PIN leer', () => {
    const state = signin({ pin: '' });
    const next = signinReducer(state, { type: 'del' });
    expect(next).toEqual(state);
  });

  it('sagt den Grund eines Tipps auf das gesperrte „Anmelden“ jedes Mal neu an', () => {
    const state = signin({ blockedSeq: 4, lockOverSaid: true });
    const once = signinReducer(state, { type: 'blocked_tap', reason: 'Keine Verbindung.' });
    expect(once).toEqual({
      ...state,
      blockedSaid: { text: 'Keine Verbindung.', key: 5 },
      blockedSeq: 5,
      lockOverSaid: false,
    });
    expect(
      signinReducer(stillSignin(once), { type: 'blocked_tap', reason: 'Keine Verbindung.' }),
    ).toMatchObject({ blockedSaid: { text: 'Keine Verbindung.', key: 6 }, blockedSeq: 6 });
  });

  it('beginnt das Anmelden und blendet den Fehler aus', () => {
    const state = signin({ pin: '1234', error: 'network' });
    expect(signinReducer(state, { type: 'submitting' })).toEqual({
      ...state,
      submitting: true,
      error: null,
    });
  });
});

describe('signinReducer — Sperre', () => {
  it('nach einer Sperre: Ende der Sperre nimmt den Fehler zurück und sagt es an', () => {
    const state = signin({ error: 'locked', blockedSaid: { text: 'Gesperrt', key: 2 } });
    expect(signinReducer(state, { type: 'lock_over' })).toEqual({
      ...state,
      error: null,
      blockedSaid: null,
      lockOverSaid: true,
    });
  });

  it('Ende der Sperre lässt einen anderen Fehler stehen', () => {
    const state = signin({ error: 'invalid' });
    expect(signinReducer(state, { type: 'lock_over' })).toEqual({
      ...state,
      lockOverSaid: true,
    });
  });

  it('merkt sich das Ende der Sperre auch, wenn keine Sperre bestand', () => {
    const state = signin();
    const next = signinReducer(state, { type: 'lock_over' });
    expect(next).toEqual({ ...state, lockOverSaid: true });
  });

  it('die nächste Ziffer nach dem Ende der Sperre nimmt die Ansage zurück', () => {
    const over = signinReducer(signin({ error: 'locked' }), { type: 'lock_over' });
    expect(signinReducer(stillSignin(over), { type: 'digit', d: '1' })).toMatchObject({
      pin: '1',
      error: null,
      lockOverSaid: false,
    });
  });
});

describe('signinReducer — Ergebnis des Anmeldens', () => {
  const sending = signin({
    pin: '1234',
    submitting: true,
    generation: 7,
    blockedSaid: { text: 'Grund', key: 1 },
    blockedSeq: 1,
  });

  it('verwirft das Ergebnis eines abgebrochenen Versuchs', () => {
    for (const generation of [6, 8]) {
      const action: Action = { type: 'login_result', generation, result: { status: 'ok' } };
      expect(signinReducer(sending, action)).toBe(sending);
    }
  });

  it('führt nach Erfolg in „Anmeldung läuft“ des gewählten Bereichs', () => {
    expect(
      signinReducer(sending, { type: 'login_result', generation: 7, result: { status: 'ok' } }),
    ).toEqual({ screen: 'entering', area: 'annahme', error: null });
    const owner = { ...sending, area: 'owner' } as const;
    expect(
      signinReducer(owner, { type: 'login_result', generation: 7, result: { status: 'ok' } }),
    ).toEqual({ screen: 'entering', area: 'owner', error: null });
  });

  it('zeigt einen Fehler, leert die PIN und gibt die Eingabe frei', () => {
    expect(
      signinReducer(sending, {
        type: 'login_result',
        generation: 7,
        result: { status: 'invalid' },
      }),
    ).toEqual({
      ...sending,
      submitting: false,
      pin: '',
      error: 'invalid',
      loginTimedOut: false,
      blockedSaid: null,
    });
  });

  it('meldet eine Sperre als Fehler „locked“', () => {
    expect(
      signinReducer(sending, { type: 'login_result', generation: 7, result: { status: 'locked' } }),
    ).toMatchObject({ screen: 'signin', error: 'locked', pin: '', submitting: false });
  });

  it('merkt sich ein Zeitlimit, bis eine echte Antwort des Servers kommt', () => {
    const timedOut = signinReducer(sending, {
      type: 'login_result',
      generation: 7,
      result: { status: 'timeout' },
    });
    expect(timedOut).toMatchObject({ error: 'timeout', loginTimedOut: true });

    const stillOut = { ...sending, loginTimedOut: true } as const;
    for (const status of ['network', 'timeout', 'error'] as const) {
      expect(
        signinReducer(stillOut, { type: 'login_result', generation: 7, result: { status } }),
      ).toMatchObject({ error: status, loginTimedOut: true });
    }
    for (const status of ['invalid', 'locked', 'throttled', 'bad_request'] as const) {
      expect(
        signinReducer(stillOut, { type: 'login_result', generation: 7, result: { status } }),
      ).toMatchObject({ error: status, loginTimedOut: false });
    }
  });

  it('ohne vorheriges Zeitlimit setzt eine Störung die Kennung nicht', () => {
    for (const status of ['network', 'error'] as const) {
      expect(
        signinReducer(sending, { type: 'login_result', generation: 7, result: { status } }),
      ).toMatchObject({ error: status, loginTimedOut: false });
    }
  });
});

describe('signinReducer — Sitzung nach einem Zeitlimit gefunden', () => {
  it('verwirft den Fund, wenn die Person inzwischen gewechselt wurde', () => {
    const state = signin({ generation: 4, loginTimedOut: true });
    expect(signinReducer(state, { type: 'session_found', generation: 3, session: SESSION })).toBe(
      state,
    );
  });

  it('führt in der Annahme in die Hülle', () => {
    const state = signin({ generation: 4 });
    expect(
      signinReducer(state, { type: 'session_found', generation: 4, session: OWNER_SESSION }),
    ).toEqual({ screen: 'shell', session: OWNER_SESSION });
  });

  it('führt im Inhaberbereich nach der Rolle vom Server', () => {
    const state = signin({ generation: 4, area: 'owner' });
    expect(
      signinReducer(state, { type: 'session_found', generation: 4, session: OWNER_SESSION }),
    ).toEqual({ screen: 'owner', session: OWNER_SESSION, leave: 'idle' });
    expect(
      signinReducer(state, { type: 'session_found', generation: 4, session: SESSION }),
    ).toEqual({ screen: 'denying', session: SESSION });
  });
});

describe('signinReducer — Personenwechsel aus einer laufenden Sitzung', () => {
  it('geht ohne laufende Sitzung zur Bereichswahl ohne Sitzung', () => {
    expect(signinReducer(signin(), { type: 'open_choice' })).toEqual({
      screen: 'choice',
      active: null,
      denied: null,
      toast: null,
    });
  });

  it('nimmt die laufende Sitzung mit zur Bereichswahl', () => {
    expect(signinReducer(signin({ active: SWITCHING }), { type: 'open_choice' })).toEqual({
      screen: 'choice',
      active: SESSION,
      denied: null,
      toast: null,
    });
  });

  it('bleibt, solange das Abmelden noch läuft', () => {
    const state = signin({ active: { ...SWITCHING, loggingOut: true } });
    expect(signinReducer(state, { type: 'open_choice' })).toBe(state);
  });

  it('geht zurück zur Übersicht der laufenden Sitzung', () => {
    expect(signinReducer(signin({ active: SWITCHING }), { type: 'back_to_shell' })).toEqual({
      screen: 'shell',
      session: SESSION,
    });
  });

  it('zeigt das laufende und das gescheiterte Abmelden', () => {
    const failed = signin({ active: { ...SWITCHING, logoutError: true } });
    const pending = signinReducer(failed, { type: 'logout_pending' });
    expect(pending).toEqual({
      ...failed,
      active: { session: SESSION, loggingOut: true, logoutError: false },
    });
    expect(signinReducer(stillSignin(pending), { type: 'logout_failed' })).toEqual({
      ...failed,
      active: { session: SESSION, loggingOut: false, logoutError: true },
    });
  });

  it('ohne laufende Sitzung bleiben Zurück und Abmelden ohne Wirkung', () => {
    const state = signin();
    for (const type of ['back_to_shell', 'logout_pending', 'logout_failed'] as const) {
      expect(signinReducer(state, { type })).toBe(state);
    }
  });

  it('die Eingabe der PIN geht auch beim Personenwechsel', () => {
    const state = signin({ active: SWITCHING, pin: '1' });
    expect(signinReducer(state, { type: 'digit', d: '2' })).toMatchObject({
      pin: '12',
      active: SWITCHING,
    });
  });
});

describe('signinReducer — Verbindung', () => {
  it('ein Verbindungswechsel lässt einen angesagten Sperrgrund verstummen', () => {
    const state = signin({ blockedSaid: { text: 'Keine Verbindung.', key: 2 }, blockedSeq: 2 });
    expect(signinReducer(state, { type: 'connection_changed' })).toEqual({
      ...state,
      blockedSaid: 'silent',
    });
  });

  it('ohne angesagten Grund ändert ein Verbindungswechsel nichts', () => {
    for (const blockedSaid of [null, 'silent'] as const) {
      const state = signin({ blockedSaid });
      expect(signinReducer(state, { type: 'connection_changed' })).toBe(state);
    }
  });

  it('nach der Rückkehr lädt jeder Ladefehler der Personen neu', () => {
    const errors: readonly LoadError[] = [
      'throttled',
      'bad_request',
      'network',
      'timeout',
      'error',
    ];
    for (const peopleError of errors) {
      const state = signin({ peopleError, error: 'invalid' });
      expect(signinReducer(state, { type: 'connection_back' })).toEqual({
        ...state,
        people: 'loading',
        peopleError: null,
      });
    }
  });

  it('nach der Rückkehr verschwindet nur ein Fehler aus der Störung, das Zeitlimit bleibt gemerkt', () => {
    for (const error of ['network', 'timeout', 'error'] as const) {
      const state = signin({ error, loginTimedOut: true });
      expect(signinReducer(state, { type: 'connection_back' })).toEqual({ ...state, error: null });
    }
    for (const error of ['invalid', 'locked', 'throttled', 'bad_request', null] as const) {
      const state = signin({ error });
      expect(signinReducer(state, { type: 'connection_back' })).toBe(state);
    }
  });

  it('nach der Rückkehr räumt sie beides auf einmal', () => {
    const state = signin({ peopleError: 'timeout', error: 'timeout' });
    expect(signinReducer(state, { type: 'connection_back' })).toEqual({
      ...state,
      people: 'loading',
      peopleError: null,
      error: null,
    });
  });
});

describe('signinReducer — Aktionen anderer Bildschirme', () => {
  const others: readonly Action[] = [
    { type: 'setup_empty' },
    { type: 'snapshot_check_failed', check: 0 },
    { type: 'retry_snapshot_check' },
    { type: 'choose_annahme' },
    { type: 'choose_owner' },
    { type: 'denied', stillSignedIn: true },
    { type: 'leave_owner_pending' },
    { type: 'leave_owner_failed' },
    { type: 'left_owner' },
    { type: 'entering_failed', variant: 'network' },
    { type: 'retry_entering' },
    { type: 'entered', session: SESSION },
    { type: 'session_refreshed', session: SESSION },
    { type: 'switch_person' },
  ];

  it('geben denselben Zustand zurück', () => {
    const states = [signin(), signin({ active: SWITCHING, pin: '12', error: 'network' })];
    for (const state of states) {
      for (const action of others) {
        expect(signinReducer(state, action)).toBe(state);
      }
    }
  });
});
