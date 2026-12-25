import {
  OwnerLogResponseSchema,
  type OwnerLogActorFilter,
  type OwnerLogArea,
  type OwnerLogCursor,
  type OwnerLogResponse,
  type UserRole,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import { DEFAULT_TIMEOUT_MS, readParsed, timedRequest } from './http';

// Protokoll des Inhabers: nur lesen. Same-origin `fetch` mit Zeitlimit, die Antwort an der Grenze geprüft, nichts
// wird geworfen. Was keine gültige Antwort ist, heißt `failed`; die Seite bietet dann „Erneut versuchen“ oder wartet
// auf die Verbindung. Filter und Weiterblättern stehen nur in der Query, Personendaten nie.

export interface OwnerLogRequest {
  readonly area?: OwnerLogArea;
  readonly role?: UserRole;
  // Nur, was der Betreiber getan hat.
  readonly actor?: OwnerLogActorFilter;
  readonly limit?: number;
  readonly before?: OwnerLogCursor;
}

export type ReadOwnerLogResult =
  | { readonly status: 'ok'; readonly page: OwnerLogResponse }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export interface OwnerLogApi {
  readLog(request: OwnerLogRequest): Promise<ReadOwnerLogResult>;
}

const FAILED = { status: 'failed' } as const;

function urlOf(request: OwnerLogRequest): string {
  const query = new URLSearchParams();
  if (request.area !== undefined) query.set('area', request.area);
  if (request.role !== undefined) query.set('role', request.role);
  if (request.actor !== undefined) query.set('actor', request.actor);
  if (request.limit !== undefined) query.set('limit', String(request.limit));
  if (request.before !== undefined) {
    query.set('before_at', request.before.at);
    query.set('before_id', request.before.id);
  }
  const text = query.toString();
  return text === '' ? '/api/owner-log' : `/api/owner-log?${text}`;
}

export function createOwnerLogApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerLogApi {
  return {
    async readLog(request) {
      const result = await timedRequest(
        fetchImpl,
        urlOf(request),
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<ReadOwnerLogResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return FAILED;
          const page = await readParsed(res, OwnerLogResponseSchema);
          return page === undefined ? FAILED : { status: 'ok', page };
        },
        undefined,
        transport,
      );
      return result.status === 'timeout' || result.status === 'network' || result.status === 'error'
        ? FAILED
        : result;
    },
  };
}
