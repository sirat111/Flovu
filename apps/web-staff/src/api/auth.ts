import {
  AuthPeopleResponseSchema,
  SessionInfoSchema,
  type PersonForDevice,
  type SessionInfo,
} from '@fluvo/schemas';

// Strenge CSP (ADR 0035, ohne 'unsafe-eval'): Zod v4 wuerde sonst beim Schema-Aufbau `new Function`
// sondieren (JIT), was eine strenge CSP als `securitypolicyviolation` meldet. `jitless` wird einmalig
// VOR dem Schema-Aufbau gesetzt — in `src/zod-jitless.ts`, das `main.tsx` als allererstes importiert.

// Kleine API-Schicht der Annahme-PWA (ADR 0037): same-origin `fetch` mit Zeitlimit, je HTTP-Status ein
// typisiertes Ergebnis. Der Geräte-Code und die PIN stehen nur im JSON-Body, nie in der URL (Regel 8).
// Alle erwartbaren Fälle sind typisierte Ergebnisse — nichts wird geworfen. Bewusst getrennt: unser
// EIGENES Zeitlimit (AbortController) ist `timeout` (neutraler „zu lange gedauert"-Hinweis), eine echte
// fetch-Ablehnung OHNE unseren Abbruch ist `network` („keine Verbindung"). Ein unerwarteter Status
// (5xx/403) oder eine kaputte 200-Antwort (ungültiges JSON, Form passt nicht) ist `error`.

// Sentinel für unseren eigenen Zeitüberschreitungs-Abbruch, damit er sich von „offline" trennen lässt.
class TimeoutError extends Error {}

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

export type GetSessionResult =
  | { readonly status: 'ok'; readonly session: SessionInfo }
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

// Eine fetch-Ablehnung zu einem Ergebnis machen: unser Timeout-Abbruch → `timeout`, sonst `network`.
function rejectionStatus(error: unknown): 'timeout' | 'network' {
  return error instanceof TimeoutError ? 'timeout' : 'network';
}

export interface AuthApi {
  listPeople(deviceCode: string): Promise<ListPeopleResult>;
  login(deviceCode: string, userId: string, pin: string): Promise<LoginResult>;
  logout(): Promise<LogoutResult>;
  getSession(): Promise<GetSessionResult>;
}

const API_BASE = '/api';
// Zeitlimit je Anfrage: eine hängende Verbindung darf die Oberfläche nicht dauerhaft blockieren. Wird
// hereingereicht, damit Tests ohne echte Wartezeit prüfen können (ADR 0037, L08/L04).
export const DEFAULT_TIMEOUT_MS = 10_000;

// Leichtgewichtige Sicht auf `schema.parse` — so braucht diese Schicht keinen eigenen zod-Import.
interface Parser<T> {
  parse(input: unknown): T;
}

export function createAuthApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): AuthApi {
  // Jede Anfrage bekommt ein Zeitlimit über einen AbortController. Bricht UNSER Controller ab (Zeitlimit),
  // wird das als `TimeoutError` gekennzeichnet — damit es sich von „offline" trennen lässt. `finally`
  // räumt den Timer immer weg.
  async function request(path: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(`${API_BASE}${path}`, { ...init, signal: controller.signal });
    } catch (error) {
      if (controller.signal.aborted) throw new TimeoutError();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function post(path: string, body: unknown): Promise<Response> {
    return request(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  // 200-Körper lesen und gegen das Schema prüfen; ungültiges JSON oder eine unerwartete Form ergibt
  // `undefined` (→ `error` beim Aufrufer), nie einen Wurf.
  async function readParsed<T>(res: Response, schema: Parser<T>): Promise<T | undefined> {
    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      return undefined;
    }
    try {
      return schema.parse(raw);
    } catch {
      return undefined;
    }
  }

  return {
    async listPeople(deviceCode) {
      let res: Response;
      try {
        res = await post('/auth/people', { device_token: deviceCode });
      } catch (error) {
        return { status: rejectionStatus(error) };
      }
      if (res.status === 200) {
        const parsed = await readParsed(res, AuthPeopleResponseSchema);
        return parsed === undefined ? { status: 'error' } : { status: 'ok', people: parsed.people };
      }
      if (res.status === 401) return { status: 'device_unknown' };
      if (res.status === 429) return { status: 'throttled' };
      if (res.status === 400) return { status: 'bad_request' };
      return { status: 'error' };
    },

    async login(deviceCode, userId, pin) {
      let res: Response;
      try {
        res = await post('/auth/login', { device_token: deviceCode, user_id: userId, pin });
      } catch (error) {
        return { status: rejectionStatus(error) };
      }
      // Die 200-Antwort trägt nur { user_id, role }; die Oberfläche braucht davon nichts und holt den
      // Kopf danach über getSession. Deshalb kein Body-Schema hier.
      if (res.status === 200) return { status: 'ok' };
      if (res.status === 401) return { status: 'invalid' };
      if (res.status === 423) return { status: 'locked' };
      if (res.status === 429) return { status: 'throttled' };
      if (res.status === 400) return { status: 'bad_request' };
      return { status: 'error' };
    },

    async logout() {
      let res: Response;
      try {
        res = await post('/auth/logout', {});
      } catch (error) {
        return { status: rejectionStatus(error) };
      }
      if (res.status === 204 || res.status === 200) return { status: 'ok' };
      if (res.status === 401) return { status: 'unauthenticated' };
      return { status: 'error' };
    },

    async getSession() {
      let res: Response;
      try {
        res = await request('/session', { method: 'GET', credentials: 'same-origin' });
      } catch (error) {
        return { status: rejectionStatus(error) };
      }
      if (res.status === 200) {
        const parsed = await readParsed(res, SessionInfoSchema);
        return parsed === undefined ? { status: 'error' } : { status: 'ok', session: parsed };
      }
      if (res.status === 401) return { status: 'unauthenticated' };
      return { status: 'error' };
    },
  };
}
