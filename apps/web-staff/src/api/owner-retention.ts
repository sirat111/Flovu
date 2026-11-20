import {
  RetentionSettingsSchema,
  SetRetentionSettingsResponseSchema,
  type RetentionSettings,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import {
  DEFAULT_TIMEOUT_MS,
  readParsed,
  retryAfterSecondsOf,
  timedRequest,
  type TransportFailure,
} from './http';

// Löschfristen des Inhabers (ADR 0066, „Löschfrist im Inhaber-Bereich“): beide Monatszahlen lesen und ändern.
// Same-origin `fetch` mit Zeitlimit, jede Antwort an der Grenze geprüft, nichts wird geworfen. Ein Speichern ohne
// sichere Antwort heißt `unclear`: Ob es angekommen ist, zeigt erst ein neues Laden.

export type ReadRetentionOutcome =
  | { readonly status: 'ok'; readonly settings: RetentionSettings }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export type SaveRetentionOutcome =
  | { readonly status: 'ok'; readonly changed: boolean }
  | { readonly status: 'invalid' | 'session_expired' | 'forbidden' | 'unclear' }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number };

export interface OwnerRetentionApi {
  read(): Promise<ReadRetentionOutcome>;
  save(settings: RetentionSettings): Promise<SaveRetentionOutcome>;
}

const PATH = '/api/owner/retention';

function isTransportFailure(result: { readonly status: string }): result is TransportFailure {
  return result.status === 'network' || result.status === 'timeout' || result.status === 'error';
}

async function saveOutcomeOf(res: Response): Promise<SaveRetentionOutcome> {
  switch (res.status) {
    case 200: {
      const parsed = await readParsed(res, SetRetentionSettingsResponseSchema);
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

export function createOwnerRetentionApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerRetentionApi {
  return {
    async read() {
      const result = await timedRequest(
        fetchImpl,
        PATH,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<ReadRetentionOutcome> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return { status: 'failed' };
          const settings = await readParsed(res, RetentionSettingsSchema);
          return settings === undefined ? { status: 'failed' } : { status: 'ok', settings };
        },
        undefined,
        transport,
      );
      return isTransportFailure(result) ? { status: 'failed' } : result;
    },

    async save(settings) {
      const result = await timedRequest(
        fetchImpl,
        PATH,
        {
          method: 'PUT',
          credentials: 'same-origin',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(settings),
        },
        timeoutMs,
        saveOutcomeOf,
        undefined,
        transport,
      );
      return isTransportFailure(result) ? { status: 'unclear' } : result;
    },
  };
}
