// Verbindungszustand der Annahme-App (ADR 0013: ohne Netz auf Papier, keine Warteschlange) als reiner
// Reducer. `online`; `checking`: eine Anfrage ist mit Netzfehler, Zeitlimit oder 5xx gescheitert, eine
// Prüfung über `GET /api/health` steht an oder läuft; `offline`: kein Netz zu fluvo; `degraded`: fluvo
// antwortet, ist aber gestört (die Prüfung bekam 5xx) — für die Annahme wie offline, nur mit eigenem Text.
// Daneben der Stand der Prüfung: `idle`, `due` (soll starten), `running`. Der Browser kann „offline“
// sofort melden; „online“ meldet er auch in einem WLAN ohne Internet, und eine beliebige HTTP-Antwort kann
// vom Anmeldeportal stammen — deshalb macht nur eine gelungene Prüfung wieder online. Geprüft wird nur,
// solange offline oder gestört (Takt, `online`, Fokus, Rückkehr in den Tab, eine HTTP-Antwort), nie
// regelmäßig online.

export type ConnectionStatus = 'online' | 'checking' | 'offline' | 'degraded';

export type ProbeStage = 'idle' | 'due' | 'running';

export type ConnectivityState =
  | { readonly status: 'online'; readonly probe: 'idle' }
  | { readonly status: 'checking'; readonly probe: 'due' | 'running' }
  | { readonly status: 'offline' | 'degraded'; readonly probe: ProbeStage };

export type ConnectivityEvent =
  | { readonly type: 'browser_offline' }
  | { readonly type: 'browser_online' }
  | { readonly type: 'request_failed' }
  | { readonly type: 'request_answered' }
  | { readonly type: 'probe_started' }
  | { readonly type: 'probe_succeeded' }
  | { readonly type: 'probe_failed' }
  | { readonly type: 'probe_degraded' }
  // Die laufende Prüfung wurde verworfen, ohne dass ihr Ergebnis noch zählt: eine neue wird fällig.
  | { readonly type: 'probe_abandoned' }
  | { readonly type: 'tick' }
  | { readonly type: 'focus' }
  | { readonly type: 'visible' };

// Ohne Netz und bei gestörtem Server wird auf Papier gearbeitet: nichts anlegen, keine Beträge.
export function isOffline(status: ConnectionStatus): boolean {
  return status === 'offline' || status === 'degraded';
}

const ONLINE: ConnectivityState = { status: 'online', probe: 'idle' };
const OFFLINE: ConnectivityState = { status: 'offline', probe: 'idle' };
const DEGRADED: ConnectivityState = { status: 'degraded', probe: 'idle' };

export function initialConnectivity(browserOnline: boolean): ConnectivityState {
  return browserOnline ? ONLINE : OFFLINE;
}

// Offline oder gestört ohne laufende Prüfung: ein Anlass macht eine fällig.
function nudge(state: ConnectivityState): ConnectivityState {
  if (state.status === 'offline' || state.status === 'degraded') {
    return state.probe === 'idle' ? { status: state.status, probe: 'due' } : state;
  }
  return state;
}

export function connectivityReducer(
  state: ConnectivityState,
  event: ConnectivityEvent,
): ConnectivityState {
  switch (event.type) {
    case 'browser_offline':
      return state.status === 'offline' && state.probe === 'idle' ? state : OFFLINE;
    case 'request_answered':
      // Eine Antwort beweist nicht, dass sie von fluvo kommt (Anmeldeportal): nur ein Anlass zur Prüfung.
      return nudge(state);
    case 'request_failed':
      // Offline prüft der Takt; läuft schon eine Prüfung, genügt sie.
      return state.status === 'online' ? { status: 'checking', probe: 'due' } : state;
    case 'probe_started':
      return state.status !== 'online' && state.probe === 'due'
        ? { status: state.status, probe: 'running' }
        : state;
    case 'probe_succeeded':
      return state.probe === 'running' ? ONLINE : state;
    case 'probe_failed':
      return state.probe === 'running' ? OFFLINE : state;
    case 'probe_degraded':
      return state.probe === 'running' ? DEGRADED : state;
    case 'probe_abandoned':
      return state.status !== 'online' && state.probe === 'running'
        ? { status: state.status, probe: 'due' }
        : state;
    case 'browser_online':
    case 'tick':
    case 'focus':
    case 'visible':
      return nudge(state);
    default: {
      const unknown: never = event;
      return unknown;
    }
  }
}

// Zustand mit Prüf-Zähler: jeder Eintritt in „fällig“ zählt hoch. Der Hook startet eine Prüfung je Zähler,
// so auch dann, wenn „fällig“ zwischen zwei Zeichnungen verlassen und wieder erreicht wurde.
export interface TrackedConnectivity {
  readonly state: ConnectivityState;
  readonly probeSeq: number;
}

export function initialTrackedConnectivity(browserOnline: boolean): TrackedConnectivity {
  return { state: initialConnectivity(browserOnline), probeSeq: 0 };
}

export function trackedConnectivityReducer(
  tracked: TrackedConnectivity,
  event: ConnectivityEvent,
): TrackedConnectivity {
  const next = connectivityReducer(tracked.state, event);
  if (next === tracked.state) return tracked;
  const entersDue = next.probe === 'due' && tracked.state.probe !== 'due';
  return { state: next, probeSeq: entersDue ? tracked.probeSeq + 1 : tracked.probeSeq };
}
