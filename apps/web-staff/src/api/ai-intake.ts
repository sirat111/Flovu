import {
  AiIntakeReadResponseSchema,
  SetAiIntakeResponseSchema,
  type AiIntakeState,
  type SetAiIntakeBody,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import {
  DEFAULT_TIMEOUT_MS,
  readParsed,
  retryAfterSecondsOf,
  timedRequest,
  type TransportFailure,
} from './http';

// Schalter der KI-Annahme (FA-13, Q15): den Zustand zur Uhr des Servers lesen, samt dieser Uhrzeit, und den Schalter
// umlegen. Inhaber und Annahme nutzen denselben Zugang. Same-origin `fetch` mit Zeitlimit, jede Antwort an der Grenze geprüft, nichts wird
// geworfen. Ein Umschalten ohne sichere Antwort heißt `unclear`: Ob es angekommen ist, zeigt erst ein neues Lesen.

export type ReadAiIntakeOutcome =
  // `serverTime`: Uhr des Servers, zu der der Zustand gilt.
  | { readonly status: 'ok'; readonly state: AiIntakeState; readonly serverTime: Date }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export type SetAiIntakeOutcome =
  | { readonly status: 'ok'; readonly changed: boolean }
  | { readonly status: 'invalid' | 'session_expired' | 'forbidden' | 'unclear' }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number };

export interface AiIntakeApi {
  read(): Promise<ReadAiIntakeOutcome>;
  set(enabled: boolean): Promise<SetAiIntakeOutcome>;
}

const PATH = '/api/ai-intake';

function isTransportFailure(result: { readonly status: string }): result is TransportFailure {
  return result.status === 'network' || result.status === 'timeout' || result.status === 'error';
}

async function setOutcomeOf(res: Response): Promise<SetAiIntakeOutcome> {
  switch (res.status) {
    case 200: {
      const parsed = await readParsed(res, SetAiIntakeResponseSchema);
      return parsed === undefined
        ? { status: 'unclear' }
        : { status: 'ok', changed: parsed.changed };
    }
    case 400:
      return { status: 'invalid' };
    case 401:
      return { status: 'session_expired' };
    case 403:
      return { status: 'forbidden' };
    case 429:
      return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
    default:
      return { status: 'unclear' };
  }
}

export function createAiIntakeApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): AiIntakeApi {
  return {
    async read() {
      const result = await timedRequest(
        fetchImpl,
        PATH,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<ReadAiIntakeOutcome> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return { status: 'failed' };
          const read = await readParsed(res, AiIntakeReadResponseSchema);
          return read === undefined
            ? { status: 'failed' }
            : { status: 'ok', state: read.state, serverTime: new Date(read.server_time) };
        },
        undefined,
        transport,
      );
      return isTransportFailure(result) ? { status: 'failed' } : result;
    },

    async set(enabled) {
      const body: SetAiIntakeBody = { enabled };
      const result = await timedRequest(
        fetchImpl,
        PATH,
        {
          method: 'PUT',
          credentials: 'same-origin',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        timeoutMs,
        setOutcomeOf,
        undefined,
        transport,
      );
      return isTransportFailure(result) ? { status: 'unclear' } : result;
    },
  };
}
