import {
  ReprintDecisionResponseSchema,
  type OnlyCopy,
  type ReprintCopies,
  RequestChangedBonResponseSchema,
  type ReprintDecisionBody,
  type ReprintDecisionRefusal,
  type ReprintNotice,
  type RequestChangedBonBody,
  type RequestChangedBonRefusal,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import {
  DEFAULT_TIMEOUT_MS,
  readParsed,
  retryAfterSecondsOf,
  timedRequest,
  type TransportFailure,
} from './http';

// Geänderter Bon auf Wunsch (FA-06 4e, FA-11), `POST /orders/:id/changed-bon`. Gleiche Grenze wie der Nachdruck: Sicher
// ist nur ein 200 mit der Erfolgs-Form („angefordert“, nie „gedruckt“) und eine fachliche Ablehnung (409) in der Form
// des Servers. Was die App nicht sicher versteht, ist `unclear`; wiederholt wird nur mit demselben Schlüssel. In der
// Adresse steht nur die Bestell-ID (Regel 8).

export type ChangedBonRefusalCode = Exclude<RequestChangedBonRefusal, 'request_in_progress'>;

// `onlyCopy`: Der Server fordert nur das Fahrer-Exemplar an; fehlt es, alle Exemplare der Bestellart.
export type ChangedBonOutcome =
  | { readonly status: 'requested'; readonly onlyCopy?: OnlyCopy }
  | { readonly status: 'refused'; readonly error: ChangedBonRefusalCode }
  | { readonly status: 'in_progress'; readonly retryAfterSeconds: number }
  | { readonly status: 'not_found' }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: 'session_expired' }
  // 400 oder 403: vor dem Befehl abgelehnt, sicher nichts angefordert.
  | { readonly status: 'rejected' }
  | { readonly status: 'unclear'; readonly cause: 'connection' | 'server' };

// Wahl aus dem Pflicht-Hinweis (ADR 0022 Punkt 9), `POST /orders/:id/reprint-decision`: dieselbe Grenze. Der Body
// trägt keinen Betrag; den rechnet der Server. `notice_changed`: Seit dem gezeigten Hinweis kam eine Änderung dazu, nichts
// ist protokolliert; der Server schickt den heutigen Hinweis mit.
export type ReprintDecisionRefusalCode = Exclude<ReprintDecisionRefusal, 'request_in_progress'>;

// `copies` nach „Drucken“: die Exemplare, die der Server angefordert hat.
export type ReprintDecisionOutcome =
  | { readonly status: 'recorded'; readonly copies?: ReprintCopies }
  | { readonly status: 'refused'; readonly error: ReprintDecisionRefusalCode }
  | { readonly status: 'notice_changed'; readonly notice: ReprintNotice }
  | Exclude<ChangedBonOutcome, { readonly status: 'requested' | 'refused' }>;

// Eigene Schnittstelle: ohne sie bietet die Ansicht nach dem Ändern weder den geänderten Bon noch den Pflicht-Hinweis
// an.
export interface OrderChangedBonApi {
  requestChangedBon(orderId: string, body: RequestChangedBonBody): Promise<ChangedBonOutcome>;
  recordReprintDecision(
    orderId: string,
    body: ReprintDecisionBody,
  ): Promise<ReprintDecisionOutcome>;
}

const API_BASE = '/api';
const FROM_SERVER = { status: 'unclear', cause: 'server' } as const;

// Was nicht fachlich ist, liest sich für beide Wege gleich.
async function commonOutcomeOf(
  res: Response,
): Promise<Exclude<ChangedBonOutcome, { readonly status: 'requested' | 'refused' }>> {
  switch (res.status) {
    case 404:
      return { status: 'not_found' };
    case 429:
      return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
    case 401:
      return { status: 'session_expired' };
    case 400:
    case 403:
      return { status: 'rejected' };
    default:
      return FROM_SERVER;
  }
}

function isTransportFailure(
  result: ChangedBonOutcome | ReprintDecisionOutcome | TransportFailure,
): result is TransportFailure {
  return result.status === 'network' || result.status === 'timeout' || result.status === 'error';
}

async function outcomeOf(res: Response): Promise<ChangedBonOutcome> {
  switch (res.status) {
    case 200: {
      const body = await readParsed(res, RequestChangedBonResponseSchema);
      if (body?.ok !== true) return FROM_SERVER;
      return body.only_copy === undefined
        ? { status: 'requested' }
        : { status: 'requested', onlyCopy: body.only_copy };
    }
    case 409: {
      const body = await readParsed(res, RequestChangedBonResponseSchema);
      if (body === undefined || body.ok) return FROM_SERVER;
      if (body.error === 'request_in_progress') {
        return { status: 'in_progress', retryAfterSeconds: retryAfterSecondsOf(res) };
      }
      return { status: 'refused', error: body.error };
    }
    default:
      return commonOutcomeOf(res);
  }
}

async function decisionOutcomeOf(res: Response): Promise<ReprintDecisionOutcome> {
  switch (res.status) {
    case 200: {
      const body = await readParsed(res, ReprintDecisionResponseSchema);
      if (body?.ok !== true) return FROM_SERVER;
      return body.copies === undefined
        ? { status: 'recorded' }
        : { status: 'recorded', copies: body.copies };
    }
    case 409: {
      const body = await readParsed(res, ReprintDecisionResponseSchema);
      if (body === undefined || body.ok) return FROM_SERVER;
      if ('reprint_notice' in body)
        return { status: 'notice_changed', notice: body.reprint_notice };
      if (body.error === 'request_in_progress') {
        return { status: 'in_progress', retryAfterSeconds: retryAfterSecondsOf(res) };
      }
      return { status: 'refused', error: body.error };
    }
    default:
      return commonOutcomeOf(res);
  }
}

export function createOrderChangedBonApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OrderChangedBonApi {
  async function post<T extends ChangedBonOutcome | ReprintDecisionOutcome>(
    orderId: string,
    path: string,
    body: unknown,
    read: (res: Response) => Promise<T>,
  ): Promise<T | { readonly status: 'unclear'; readonly cause: 'connection' | 'server' }> {
    const result = await timedRequest(
      fetchImpl,
      `${API_BASE}/orders/${encodeURIComponent(orderId)}/${path}`,
      {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      timeoutMs,
      read,
      undefined,
      transport,
    );
    if (isTransportFailure(result)) {
      return result.status === 'error' ? FROM_SERVER : { status: 'unclear', cause: 'connection' };
    }
    return result;
  }
  return {
    requestChangedBon: (orderId, body) => post(orderId, 'changed-bon', body, outcomeOf),
    recordReprintDecision: (orderId, body) =>
      post(orderId, 'reprint-decision', body, decisionOutcomeOf),
  };
}
