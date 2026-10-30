import { describe, expect, it } from 'vitest';
import {
  connectivityReducer,
  initialConnectivity,
  initialTrackedConnectivity,
  isOffline,
  trackedConnectivityReducer,
  type ConnectionStatus,
  type ConnectivityEvent,
  type ConnectivityState,
  type TrackedConnectivity,
} from './connectivity';

// Verbindungszustand der Annahme-App als reiner Reducer (ADR 0013: ohne Netz auf Papier). Vier Zustände:
// `online`, `checking` (eine Anfrage ist mit Netzfehler, Zeitlimit oder 5xx gescheitert, eine Prüfung über
// `GET /api/health` steht an oder läuft), `offline` (kein Netz zu fluvo) und `degraded` (fluvo antwortet,
// aber gestört: die Prüfung bekam 5xx — für die Annahme wie offline, nur mit eigenem Text). Daneben der
// Stand der Prüfung: `idle`, `due` (soll starten), `running`. Regeln:
//  - Meldet der Browser „offline“, gilt sofort offline — ohne Prüfung.
//  - Eine gescheiterte Anfrage aus `online` führt zu `checking` mit genau einer fälligen Prüfung.
//  - Online macht nur eine erfolgreiche Prüfung. Eine beliebige HTTP-Antwort (etwa vom WLAN-Anmeldeportal)
//    macht aus offline/gestört nur eine Prüfung fällig und ändert `checking` nicht.
//  - Das `online`-Ereignis des Browsers macht nicht online; nur eine erfolgreiche Prüfung.
//  - Geprüft wird nur, solange offline oder gestört: im Takt, bei `online`, Fokus, Rückkehr in den Tab und
//    bei einer HTTP-Antwort. Online wird nie regelmäßig geprüft.
//  - Ergebnisse einer Prüfung, die nicht läuft, sind wirkungslos. Eine verworfene Prüfung macht eine neue
//    fällig (nie bleibt „läuft“ ohne Prüfung stehen).
//  - Jeder Eintritt in „fällig“ zählt den Prüf-Zähler hoch, auch wenn dazwischen nie gezeichnet wurde.

const ONLINE: ConnectivityState = { status: 'online', probe: 'idle' };
const CHECKING_DUE: ConnectivityState = { status: 'checking', probe: 'due' };
const CHECKING_RUNNING: ConnectivityState = { status: 'checking', probe: 'running' };
const OFFLINE: ConnectivityState = { status: 'offline', probe: 'idle' };
const OFFLINE_DUE: ConnectivityState = { status: 'offline', probe: 'due' };
const OFFLINE_RUNNING: ConnectivityState = { status: 'offline', probe: 'running' };
const DEGRADED: ConnectivityState = { status: 'degraded', probe: 'idle' };
const DEGRADED_DUE: ConnectivityState = { status: 'degraded', probe: 'due' };
const DEGRADED_RUNNING: ConnectivityState = { status: 'degraded', probe: 'running' };

const ALL_STATES: readonly ConnectivityState[] = [
  ONLINE,
  CHECKING_DUE,
  CHECKING_RUNNING,
  OFFLINE,
  OFFLINE_DUE,
  OFFLINE_RUNNING,
  DEGRADED,
  DEGRADED_DUE,
  DEGRADED_RUNNING,
];

const CUT_IDLE: readonly ConnectivityState[] = [OFFLINE, DEGRADED];
const RUNNING: readonly ConnectivityState[] = [CHECKING_RUNNING, OFFLINE_RUNNING, DEGRADED_RUNNING];

function run(state: ConnectivityState, ...events: ConnectivityEvent[]): ConnectivityState {
  return events.reduce(connectivityReducer, state);
}

function label(state: ConnectivityState): string {
  return `${state.status}/${state.probe}`;
}

describe('initialConnectivity', () => {
  it('beginnt online, wenn der Browser online meldet — ohne Prüfung', () => {
    expect(initialConnectivity(true)).toEqual(ONLINE);
  });

  it('beginnt offline, wenn der Browser beim Start offline meldet', () => {
    expect(initialConnectivity(false)).toEqual(OFFLINE);
  });
});

describe('isOffline', () => {
  it('gilt offline und bei gestörtem Server — in beiden Fällen auf Papier', () => {
    const cases: readonly [ConnectionStatus, boolean][] = [
      ['online', false],
      ['checking', false],
      ['offline', true],
      ['degraded', true],
    ];
    for (const [status, expected] of cases) expect(isOffline(status), status).toBe(expected);
  });
});

describe('connectivityReducer: Browser meldet „offline“', () => {
  for (const state of ALL_STATES) {
    it(`gilt aus ${label(state)} sofort als offline, ohne Prüfung`, () => {
      expect(run(state, { type: 'browser_offline' })).toEqual(OFFLINE);
    });
  }
});

describe('connectivityReducer: gescheiterte Anfrage (Netzfehler, Zeitlimit oder 5xx)', () => {
  it('führt aus online zu „wird geprüft“ mit einer fälligen Prüfung', () => {
    expect(run(ONLINE, { type: 'request_failed' })).toEqual(CHECKING_DUE);
  });

  it('löst bei mehreren gescheiterten Anfragen genau eine Prüfung aus', () => {
    expect(run(ONLINE, { type: 'request_failed' }, { type: 'request_failed' })).toEqual(
      CHECKING_DUE,
    );
    expect(run(CHECKING_RUNNING, { type: 'request_failed' })).toEqual(CHECKING_RUNNING);
  });

  for (const state of [
    OFFLINE,
    OFFLINE_DUE,
    OFFLINE_RUNNING,
    DEGRADED,
    DEGRADED_DUE,
    DEGRADED_RUNNING,
  ]) {
    it(`ändert offline oder gestört nichts (${label(state)}) — dort prüft der Takt`, () => {
      expect(run(state, { type: 'request_failed' })).toEqual(state);
    });
  }
});

describe('connectivityReducer: HTTP-Antwort', () => {
  it('lässt online online', () => {
    expect(run(ONLINE, { type: 'request_answered' })).toEqual(ONLINE);
  });

  for (const state of [CHECKING_DUE, CHECKING_RUNNING]) {
    it(`macht aus ${label(state)} nicht online — das entscheidet die Prüfung`, () => {
      expect(run(state, { type: 'request_answered' })).toEqual(state);
    });
  }

  for (const state of CUT_IDLE) {
    it(`macht aus ${label(state)} nur eine Prüfung fällig (etwa ein Anmeldeportal antwortet)`, () => {
      expect(run(state, { type: 'request_answered' })).toEqual({
        status: state.status,
        probe: 'due',
      });
    });
  }

  for (const state of [OFFLINE_DUE, OFFLINE_RUNNING, DEGRADED_DUE, DEGRADED_RUNNING]) {
    it(`startet aus ${label(state)} keine zweite Prüfung`, () => {
      expect(run(state, { type: 'request_answered' })).toEqual(state);
    });
  }

  it('Anmeldeportal nach einem Ausfall: Antwort, dann gescheiterte Prüfung — bleibt offline', () => {
    expect(
      run(
        OFFLINE,
        { type: 'request_answered' },
        { type: 'probe_started' },
        { type: 'probe_failed' },
      ),
    ).toEqual(OFFLINE);
  });
});

describe('connectivityReducer: Prüfung', () => {
  it('startet nur, wenn sie fällig ist', () => {
    expect(run(CHECKING_DUE, { type: 'probe_started' })).toEqual(CHECKING_RUNNING);
    expect(run(OFFLINE_DUE, { type: 'probe_started' })).toEqual(OFFLINE_RUNNING);
    expect(run(DEGRADED_DUE, { type: 'probe_started' })).toEqual(DEGRADED_RUNNING);
    for (const state of [ONLINE, OFFLINE, DEGRADED, ...RUNNING]) {
      expect(run(state, { type: 'probe_started' }), label(state)).toEqual(state);
    }
  });

  it('macht nach Erfolg online — aus „wird geprüft“, offline und gestört', () => {
    for (const state of RUNNING) {
      expect(run(state, { type: 'probe_succeeded' }), label(state)).toEqual(ONLINE);
    }
  });

  it('macht nach Misserfolg offline', () => {
    for (const state of RUNNING) {
      expect(run(state, { type: 'probe_failed' }), label(state)).toEqual(OFFLINE);
    }
  });

  it('macht nach einem Serverfehler (5xx) „gestört“', () => {
    for (const state of RUNNING) {
      expect(run(state, { type: 'probe_degraded' }), label(state)).toEqual(DEGRADED);
    }
  });

  it('ignoriert ein Ergebnis, wenn keine Prüfung läuft', () => {
    for (const state of [ONLINE, CHECKING_DUE, OFFLINE, OFFLINE_DUE, DEGRADED, DEGRADED_DUE]) {
      expect(run(state, { type: 'probe_succeeded' }), label(state)).toEqual(state);
      expect(run(state, { type: 'probe_failed' }), label(state)).toEqual(state);
      expect(run(state, { type: 'probe_degraded' }), label(state)).toEqual(state);
    }
  });

  it('verwirft eine laufende Prüfung, wenn der Browser inzwischen „offline“ meldet', () => {
    const offline = run(CHECKING_RUNNING, { type: 'browser_offline' });
    expect(offline).toEqual(OFFLINE);
    expect(run(offline, { type: 'probe_succeeded' })).toEqual(OFFLINE);
  });

  it('macht nach einer verworfenen Prüfung eine neue fällig — nie bleibt „läuft“ ohne Prüfung', () => {
    expect(run(CHECKING_RUNNING, { type: 'probe_abandoned' })).toEqual(CHECKING_DUE);
    expect(run(OFFLINE_RUNNING, { type: 'probe_abandoned' })).toEqual(OFFLINE_DUE);
    expect(run(DEGRADED_RUNNING, { type: 'probe_abandoned' })).toEqual(DEGRADED_DUE);
    for (const state of [ONLINE, CHECKING_DUE, OFFLINE, OFFLINE_DUE, DEGRADED, DEGRADED_DUE]) {
      expect(run(state, { type: 'probe_abandoned' }), label(state)).toEqual(state);
    }
  });
});

describe('connectivityReducer: Anlässe für eine Prüfung', () => {
  const NUDGES: readonly ConnectivityEvent[] = [
    { type: 'browser_online' },
    { type: 'tick' },
    { type: 'focus' },
    { type: 'visible' },
  ];

  for (const event of NUDGES) {
    it(`„${event.type}“ macht offline und gestört eine Prüfung fällig, aber nicht online`, () => {
      expect(run(OFFLINE, event)).toEqual(OFFLINE_DUE);
      expect(run(DEGRADED, event)).toEqual(DEGRADED_DUE);
    });

    it(`„${event.type}“ prüft online nie`, () => {
      expect(run(ONLINE, event)).toEqual(ONLINE);
    });

    it(`„${event.type}“ startet keine zweite Prüfung neben einer fälligen oder laufenden`, () => {
      for (const state of [
        CHECKING_DUE,
        CHECKING_RUNNING,
        OFFLINE_DUE,
        OFFLINE_RUNNING,
        DEGRADED_DUE,
        DEGRADED_RUNNING,
      ]) {
        expect(run(state, event), label(state)).toEqual(state);
      }
    });
  }

  it('das `online`-Ereignis allein macht nicht online', () => {
    expect(run(OFFLINE, { type: 'browser_online' }).status).toBe('offline');
    expect(
      run(OFFLINE, { type: 'browser_online' }, { type: 'probe_started' }, { type: 'probe_failed' }),
    ).toEqual(OFFLINE);
  });

  it('prüft nach einem Misserfolg beim nächsten Takt erneut', () => {
    expect(
      run(
        OFFLINE,
        { type: 'tick' },
        { type: 'probe_started' },
        { type: 'probe_failed' },
        { type: 'tick' },
      ),
    ).toEqual(OFFLINE_DUE);
  });

  it('bleibt gestört, solange die Prüfung 5xx bekommt, und wird online, sobald sie gelingt', () => {
    const still = run(
      DEGRADED,
      { type: 'tick' },
      { type: 'probe_started' },
      { type: 'probe_degraded' },
    );
    expect(still).toEqual(DEGRADED);
    expect(
      run(still, { type: 'tick' }, { type: 'probe_started' }, { type: 'probe_succeeded' }),
    ).toEqual(ONLINE);
  });
});

describe('trackedConnectivityReducer: Prüf-Zähler', () => {
  function track(start: TrackedConnectivity, ...events: ConnectivityEvent[]): TrackedConnectivity {
    return events.reduce(trackedConnectivityReducer, start);
  }

  it('beginnt mit dem Zustand des Browsers und Zähler 0', () => {
    expect(initialTrackedConnectivity(true)).toEqual({ state: ONLINE, probeSeq: 0 });
    expect(initialTrackedConnectivity(false)).toEqual({ state: OFFLINE, probeSeq: 0 });
  });

  it('zählt bei jedem Eintritt in „fällig“ hoch', () => {
    const due = track(initialTrackedConnectivity(true), { type: 'request_failed' });
    expect(due).toEqual({ state: CHECKING_DUE, probeSeq: 1 });
  });

  it('zählt auch, wenn derselbe Stand „fällig“ ohne Zeichnen dazwischen wieder erreicht wird', () => {
    const due = track(initialTrackedConnectivity(true), { type: 'request_failed' });
    const again = track(
      due,
      { type: 'probe_started' },
      { type: 'browser_offline' },
      { type: 'tick' },
    );
    expect(again.state).toEqual(OFFLINE_DUE);
    expect(again.probeSeq).toBe(due.probeSeq + 1);
  });

  it('zählt nach einer verworfenen Prüfung hoch', () => {
    const running = track(
      initialTrackedConnectivity(true),
      { type: 'request_failed' },
      { type: 'probe_started' },
    );
    const abandoned = track(running, { type: 'probe_abandoned' });
    expect(abandoned).toEqual({ state: CHECKING_DUE, probeSeq: running.probeSeq + 1 });
  });

  it('liefert dasselbe Objekt, wenn sich nichts ändert', () => {
    const start = initialTrackedConnectivity(true);
    expect(trackedConnectivityReducer(start, { type: 'tick' })).toBe(start);
    const due = track(start, { type: 'request_failed' });
    expect(trackedConnectivityReducer(due, { type: 'request_failed' })).toBe(due);
  });
});

describe('connectivityReducer: reine Funktion', () => {
  it('verändert den übergebenen Zustand nicht', () => {
    const state: ConnectivityState = { status: 'online', probe: 'idle' };
    const frozen = Object.freeze(state);
    run(frozen, { type: 'request_failed' }, { type: 'probe_started' }, { type: 'probe_failed' });
    expect(frozen).toEqual(ONLINE);
  });
});
