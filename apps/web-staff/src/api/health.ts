import { HealthOkSchema } from '@fluvo/schemas';
import { readParsed, timedRequest } from './http';

// Prüfung der Erreichbarkeit über `GET /api/health` (ohne Anmeldung; der Server fragt dabei seine
// Datenbank). Erreichbar ist der Server, wenn der Health-Endpunkt mit 200 und JSON `{ ok: true }` antwortet.
// Seine Bremse antwortet nie mit 429, sondern mit dem zuletzt gemerkten Ergebnis; ein 429 kommt deshalb von
// einem fremden Vermittler, sagt nichts über fluvo und zählt wie jede andere fremde Antwort als nicht
// erreichbar (sicher: die Annahme bleibt auf Papier). Ein 5xx (auch 503 `{ ok: false }`, die
// Datenbank antwortet nicht) heißt gestört (`server_error`): das Netz steht, aber fluvo ist nicht
// arbeitsfähig; für die Annahme gilt das wie offline (auf Papier). Ein WLAN-Anmeldeportal antwortet oft
// mit 200 und HTML oder mit einer Umleitung: das ist kein Netz zu fluvo. Umleitungen werden nicht
// verfolgt, Anmeldedaten nicht mitgeschickt (die Prüfung braucht keine). Anders als der allgemeine
// Transport meldet die Prüfung nichts an das Transport-Signal: sie ist die Antwort auf dessen Meldung.
// Geworfen wird nichts.

export type HealthCheckResult =
  | { readonly status: 'reachable' }
  | { readonly status: 'unreachable' }
  | { readonly status: 'server_error' };

export interface HealthApi {
  check(): Promise<HealthCheckResult>;
}

// Kürzer als das Zeitlimit der übrigen Anfragen: die Prüfung entscheidet, ob die Annahme auf Papier
// umstellt, und soll nicht lange „wird geprüft“ stehen lassen.
export const HEALTH_TIMEOUT_MS = 4_000;

const REACHABLE: HealthCheckResult = { status: 'reachable' };
const UNREACHABLE: HealthCheckResult = { status: 'unreachable' };
const SERVER_ERROR: HealthCheckResult = { status: 'server_error' };

export function createHealthApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = HEALTH_TIMEOUT_MS,
): HealthApi {
  return {
    async check() {
      const result = await timedRequest(
        fetchImpl,
        '/api/health',
        { method: 'GET', cache: 'no-store', redirect: 'error', credentials: 'omit' },
        timeoutMs,
        async (res): Promise<HealthCheckResult> => {
          if (res.status >= 500 && res.status <= 599) return SERVER_ERROR;
          if (res.status !== 200) return UNREACHABLE;
          const body = await readParsed(res, HealthOkSchema);
          return body === undefined ? UNREACHABLE : REACHABLE;
        },
      );
      switch (result.status) {
        case 'reachable':
        case 'server_error':
          return result;
        default:
          return UNREACHABLE;
      }
    },
  };
}
