import {
  AddClosureResponseSchema,
  ClosureOverlapResponseSchema,
  ErrorCodeResponseSchema,
  InvalidWindowsResponseSchema,
  OpeningCommandResponseSchema,
  OpeningHoursResponseSchema,
  PreordersAffectedResponseSchema,
  type AddClosureBody,
  type AffectedPreorder,
  type OpeningHoursResponse,
  type OpeningWindowIssue,
  type RemoveClosureBody,
  type SetOpeningDayBody,
} from '@fluvo/schemas';
import { readReply } from '@fluvo/schemas/read-reply';
import type { TransportSignal } from '../connectivity/transport-signal';
import {
  DEFAULT_TIMEOUT_MS,
  readParsed,
  retryAfterSecondsOf,
  timedRequest,
  type TransportFailure,
} from './http';

// Öffnungszeiten und datierte Ausnahmen des Inhabers (FA-18). Same-origin `fetch` mit Zeitlimit, jede Antwort an
// der Grenze geprüft, nichts wird geworfen. Die Warnung mit den betroffenen Vorbestellungen kommt als eigener
// Ausgang an; die Seite fragt nach und sendet dieselbe Änderung mit den bestätigten IDs noch einmal. `unclear`
// heißt: Ob es gespeichert ist, ist offen; die Seite lädt dann neu und zeigt den Stand des Servers.

export type HoursRejection =
  | { readonly status: 'preorders_affected'; readonly orders: readonly AffectedPreorder[] }
  | { readonly status: 'invalid_windows'; readonly windows: readonly OpeningWindowIssue[] }
  | { readonly status: 'closure_overlap'; readonly closureId: string }
  | { readonly status: 'in_past' }
  | { readonly status: 'not_found' }
  | { readonly status: 'forbidden' }
  | { readonly status: 'invalid' }
  | { readonly status: 'session_expired' }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: 'unclear' };

export type HoursCommandOutcome =
  { readonly status: 'ok'; readonly changed: boolean } | HoursRejection;
export type AddClosureOutcome =
  { readonly status: 'ok'; readonly closureId: string } | HoursRejection;

export type GetHoursResult =
  | { readonly status: 'ok'; readonly hours: OpeningHoursResponse }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export interface OwnerHoursApi {
  getHours(): Promise<GetHoursResult>;
  setDay(weekday: number, body: SetOpeningDayBody): Promise<HoursCommandOutcome>;
  addClosure(body: AddClosureBody): Promise<AddClosureOutcome>;
  removeClosure(closureId: string, body: RemoveClosureBody): Promise<HoursCommandOutcome>;
}

const API_BASE = '/api';
const UNCLEAR = { status: 'unclear' } as const;
const FAILED = { status: 'failed' } as const;

function isTransportFailure(result: { readonly status: string }): result is TransportFailure {
  return result.status === 'network' || result.status === 'timeout' || result.status === 'error';
}

async function conflictOf(res: Response): Promise<HoursRejection> {
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // Kein JSON: offen, nie ein sicheres Nein.
    return UNCLEAR;
  }
  const affected = readReply(PreordersAffectedResponseSchema, body);
  if (affected.success) return { status: 'preorders_affected', orders: affected.data.orders };
  const windows = readReply(InvalidWindowsResponseSchema, body);
  if (windows.success) return { status: 'invalid_windows', windows: windows.data.windows };
  const overlap = readReply(ClosureOverlapResponseSchema, body);
  if (overlap.success) return { status: 'closure_overlap', closureId: overlap.data.closure_id };
  const code = readReply(ErrorCodeResponseSchema, body);
  if (code.success && code.data.error === 'in_past') return { status: 'in_past' };
  return UNCLEAR;
}

async function rejectionOf(res: Response): Promise<HoursRejection> {
  switch (res.status) {
    case 400:
      return { status: 'invalid' };
    case 401:
      return { status: 'session_expired' };
    case 403:
      return { status: 'forbidden' };
    case 404:
      return { status: 'not_found' };
    case 409:
      return conflictOf(res);
    case 429:
      return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
    default:
      return UNCLEAR;
  }
}

export function createOwnerHoursApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerHoursApi {
  async function post<T extends { readonly status: string }>(
    path: string,
    body: unknown,
    handle: (res: Response) => Promise<T | HoursRejection>,
  ): Promise<T | HoursRejection> {
    const result = await timedRequest(
      fetchImpl,
      `${API_BASE}${path}`,
      {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      timeoutMs,
      handle,
      undefined,
      transport,
    );
    return isTransportFailure(result) ? UNCLEAR : result;
  }

  async function command(path: string, body: unknown): Promise<HoursCommandOutcome> {
    return post<HoursCommandOutcome>(path, body, async (res) => {
      if (res.status !== 200) return rejectionOf(res);
      const parsed = await readParsed(res, OpeningCommandResponseSchema);
      return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
    });
  }

  return {
    async getHours() {
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/opening-hours`,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<GetHoursResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return FAILED;
          const hours = await readParsed(res, OpeningHoursResponseSchema);
          return hours === undefined ? FAILED : { status: 'ok', hours };
        },
        undefined,
        transport,
      );
      return isTransportFailure(result) ? FAILED : result;
    },

    setDay(weekday, body) {
      return command(`/opening-hours/${encodeURIComponent(String(weekday))}`, body);
    },

    addClosure(body) {
      return post<AddClosureOutcome>('/closures', body, async (res) => {
        if (res.status !== 201) return rejectionOf(res);
        const parsed = await readParsed(res, AddClosureResponseSchema);
        return parsed === undefined ? UNCLEAR : { status: 'ok', closureId: parsed.closureId };
      });
    },

    removeClosure(closureId, body) {
      return command(`/closures/${encodeURIComponent(closureId)}/remove`, body);
    },
  };
}
