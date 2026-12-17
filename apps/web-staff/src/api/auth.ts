import {
  AuthPeopleResponseSchema,
  SessionResponseSchema,
  type PersonForDevice,
  type SessionResponse,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import { DEFAULT_TIMEOUT_MS, readParsed, timedRequest } from './http';

// Strenge CSP (ADR 0035, ohne 'unsafe-eval'): Zod v4 wuerde sonst beim Schema-Aufbau `new Function`
// sondieren (JIT), was eine strenge CSP als `securitypolicyviolation` meldet. `jitless` wird einmalig
// VOR dem Schema-Aufbau gesetzt — in `src/zod-jitless.ts`, das `main.tsx` als allererstes importiert.

// Kleine API-Schicht der Annahme-PWA (ADR 0037): same-origin `fetch` mit Zeitlimit, je HTTP-Status ein
// typisiertes Ergebnis. Der Geräte-Code und die PIN stehen nur im JSON-Body, nie in der URL (Regel 8).
// Alle erwartbaren Fälle sind typisierte Ergebnisse — nichts wird geworfen. Bewusst getrennt: unser
// EIGENES Zeitlimit (AbortController) ist `timeout` (neutraler „zu lange gedauert"-Hinweis), eine echte
// fetch-Ablehnung OHNE unseren Abbruch ist `network` („keine Verbindung"). Ein unerwarteter Status
// (5xx/403) oder eine kaputte 200-Antwort (ungültiges JSON, Form passt nicht) ist `error`.

export type ListPeopleResult =
  | { readonly status: 'ok'; readonly people: readonly PersonForDevice[] }
  | { readonly status: 'device_unknown' }
  | { readonly status: 'throttled' }
  | { readonly status: 'bad_request' }
  | { readonly status: 'network' }
  | { readonly status: 'timeout' }
  | { readonly status: 'error' };

export type LoginResult =
  | { readonly status: 'ok' }
  | { readonly status: 'invalid' }
  | { readonly status: 'locked' }
  | { readonly status: 'throttled' }
  | { readonly status: 'bad_request' }
  | { readonly status: 'network' }
  | { readonly status: 'timeout' }
  | { readonly status: 'error' };

// Die Sitzung einer Person oder die des Betreibers im Betrieb (ADR 0075); unterscheiden über `isOperatorSession`.
export type GetSessionResult =
  | { readonly status: 'ok'; readonly session: SessionResponse }
  | { readonly status: 'unauthenticated' }
  | { readonly status: 'network' }
  | { readonly status: 'timeout' }
  | { readonly status: 'error' };

export type LogoutResult =
  | { readonly status: 'ok' }
  | { readonly status: 'unauthenticated' }
  | { readonly status: 'network' }
  | { readonly status: 'timeout' }
  | { readonly status: 'error' };

export interface AuthApi {
  listPeople(deviceCode: string): Promise<ListPeopleResult>;
  login(deviceCode: string, userId: string, pin: string): Promise<LoginResult>;
  logout(): Promise<LogoutResult>;
  getSession(): Promise<GetSessionResult>;
}

const API_BASE = '/api';

export function createAuthApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): AuthApi {
  // `handle` liest auch den Koerper innerhalb des Zeitlimits (siehe http.ts).
  function request<T>(path: string, init: RequestInit, handle: (res: Response) => T | Promise<T>) {
    return timedRequest(
      fetchImpl,
      `${API_BASE}${path}`,
      init,
      timeoutMs,
      handle,
      undefined,
      transport,
    );
  }

  function post<T>(path: string, body: unknown, handle: (res: Response) => T | Promise<T>) {
    return request(
      path,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      handle,
    );
  }

  return {
    listPeople(deviceCode) {
      return post(
        '/auth/people',
        { device_token: deviceCode },
        async (res): Promise<ListPeopleResult> => {
          if (res.status === 200) {
            const parsed = await readParsed(res, AuthPeopleResponseSchema);
            return parsed === undefined
              ? { status: 'error' }
              : { status: 'ok', people: parsed.people };
          }
          if (res.status === 401) return { status: 'device_unknown' };
          if (res.status === 429) return { status: 'throttled' };
          if (res.status === 400) return { status: 'bad_request' };
          return { status: 'error' };
        },
      );
    },

    login(deviceCode, userId, pin) {
      return post(
        '/auth/login',
        { device_token: deviceCode, user_id: userId, pin },
        (res): LoginResult => {
          // Die 200-Antwort trägt nur { user_id, role }; die Oberfläche braucht davon nichts und holt
          // den Kopf danach über getSession. Deshalb kein Body-Schema hier.
          if (res.status === 200) return { status: 'ok' };
          if (res.status === 401) return { status: 'invalid' };
          if (res.status === 423) return { status: 'locked' };
          if (res.status === 429) return { status: 'throttled' };
          if (res.status === 400) return { status: 'bad_request' };
          return { status: 'error' };
        },
      );
    },

    logout() {
      return post('/auth/logout', {}, (res): LogoutResult => {
        if (res.status === 204 || res.status === 200) return { status: 'ok' };
        if (res.status === 401) return { status: 'unauthenticated' };
        return { status: 'error' };
      });
    },

    getSession() {
      return request(
        '/session',
        { method: 'GET', credentials: 'same-origin' },
        async (res): Promise<GetSessionResult> => {
          if (res.status === 200) {
            const parsed = await readParsed(res, SessionResponseSchema);
            return parsed === undefined ? { status: 'error' } : { status: 'ok', session: parsed };
          }
          if (res.status === 401) return { status: 'unauthenticated' };
          return { status: 'error' };
        },
      );
    },
  };
}
