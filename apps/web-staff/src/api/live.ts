import { LiveStateSchema, SignOfLifeResponseSchema, type LiveState } from '@fluvo/schemas';
import { DEFAULT_TIMEOUT_MS, readParsed, timedRequest } from './http';

// Live-Meldung (ADR 0076): `GET /api/live/state` sagt, ob sich etwas geändert hat und was klingelt, und die offene
// Leitung `GET /api/live/stream` (SSE), wann sich das Fragen lohnt. In der anderen Richtung sagt das Tablet mit
// `POST /api/devices/sign-of-life`, dass hier jemand Bestellungen sehen kann. Alles ohne Personendaten. `EventSource`
// ist neben dem Fehler-Meldeweg die zweite benannte Ausnahme davon, dass jede Anfrage über `timedRequest` läuft: Die
// Leitung bleibt offen und hat kein Zeitlimit.

export type GetLiveStateResult =
  | { readonly status: 'ok'; readonly state: LiveState }
  | { readonly status: 'session_expired' | 'network' | 'timeout' | 'error' };

export type SendSignOfLifeResult =
  | { readonly status: 'ok'; readonly counts: boolean }
  | { readonly status: 'session_expired' | 'network' | 'timeout' | 'error' };

export interface LiveApi {
  getLiveState(): Promise<GetLiveStateResult>;
  sendSignOfLife(): Promise<SendSignOfLifeResult>;
}

// Was die App von `EventSource` braucht.
export interface LiveStreamSource {
  readonly readyState: number;
  addEventListener(type: string, listener: () => void): void;
  close(): void;
}

// `null`: Der Browser kann keine Leitung halten; dann trägt der Takt allein.
export type OpenLiveStream = () => LiveStreamSource | null;

const STATE_PATH = '/api/live/state';
const STREAM_PATH = '/api/live/stream';
const SIGN_PATH = '/api/devices/sign-of-life';
const READ: RequestInit = { method: 'GET', credentials: 'same-origin' };
const SEND: RequestInit = { method: 'POST', credentials: 'same-origin' };

async function stateOf(res: Response): Promise<GetLiveStateResult> {
  if (res.status === 401) return { status: 'session_expired' };
  if (res.status !== 200) return { status: 'error' };
  const state = await readParsed(res, LiveStateSchema);
  return state === undefined ? { status: 'error' } : { status: 'ok', state };
}

async function countsOf(res: Response): Promise<SendSignOfLifeResult> {
  if (res.status === 401) return { status: 'session_expired' };
  if (res.status !== 200) return { status: 'error' };
  const reply = await readParsed(res, SignOfLifeResponseSchema);
  return reply === undefined ? { status: 'error' } : { status: 'ok', counts: reply.counts };
}

// Ohne Meldung jeder einzelnen Abfrage an den Verbindungszustand: Sie läuft im Hintergrund (wie der Druckzustand), ein
// kurzer Aussetzer soll niemanden auf Papier schicken. Scheitert sie anhaltend, stößt die Hülle die Gesundheitsprüfung
// an (`live/use-shell-live.ts`).
export function createLiveApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): LiveApi {
  return {
    getLiveState: () => timedRequest(fetchImpl, STATE_PATH, READ, timeoutMs, stateOf),
    sendSignOfLife: () => timedRequest(fetchImpl, SIGN_PATH, SEND, timeoutMs, countsOf),
  };
}

export const openLiveStream: OpenLiveStream = () =>
  typeof EventSource === 'undefined' ? null : new EventSource(STREAM_PATH);
