import type { TransportSignal } from '../connectivity/transport-signal';
import { DEFAULT_TIMEOUT_MS, timedRequest } from './http';

// „Zugriff beenden“ des Betreibers im Betrieb (ADR 0075). Der einzige ändernde Weg, den der Server dieser Sitzung
// erlaubt. 204: beendet. 401: Es besteht kein Zugriff (mehr), etwa abgelaufen; für die Oberfläche ist er damit
// ebenso vorbei. 403: Der Browser trägt nur noch das Cookie einer Person (inzwischen angemeldet), dieser Browser ist
// also nicht mehr im Zugriff; ein erneuter Versuch scheiterte gleich. Alles andere ist ein Fehler; dann besteht der
// Zugriff womöglich noch, und die Oberfläche sagt das.

export type EndAccessResult =
  | { readonly status: 'ended' }
  | { readonly status: 'not_active' }
  | { readonly status: 'person_session' }
  | { readonly status: 'network' }
  | { readonly status: 'timeout' }
  | { readonly status: 'error' };

export interface StaffAccessApi {
  endAccess(): Promise<EndAccessResult>;
}

export function createStaffAccessApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): StaffAccessApi {
  return {
    endAccess() {
      return timedRequest(
        fetchImpl,
        '/api/staff-access/end',
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        },
        timeoutMs,
        (res): EndAccessResult => {
          if (res.status === 204 || res.status === 200) return { status: 'ended' };
          if (res.status === 401) return { status: 'not_active' };
          if (res.status === 403) return { status: 'person_session' };
          return { status: 'error' };
        },
        undefined,
        transport,
      );
    },
  };
}
