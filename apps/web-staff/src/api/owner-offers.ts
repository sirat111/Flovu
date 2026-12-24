import {
  AddOfferHolidayResponseSchema,
  ComboRejectionResponseSchema,
  ComboToppingsResponseSchema,
  CreateOfferResponseSchema,
  OwnerCombosResponseSchema,
  OfferHolidayRejectionResponseSchema,
  InvalidInputResponseSchema,
  OfferCommandResponseSchema,
  OfferRejectionResponseSchema,
  OwnerOffersResponseSchema,
  type AddOfferHolidayBody,
  type ComboRejectionResponse,
  type ComboToppingsBody,
  type ComboToppingsResponse,
  type CreateComboOfferBody,
  type CreateOfferBody,
  type OwnerCombosResponse,
  type UpdateComboOfferBody,
  type OfferHolidayRejectionResponse,
  type OfferRejectionResponse,
  type OwnerOffersResponse,
  type UpdateOfferBody,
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

// Tagespreis-Angebote des Inhabers (ADR 0065 Punkt 2). Same-origin `fetch` mit Zeitlimit, jede Antwort an der Grenze
// geprüft, nichts wird geworfen. `unclear` heißt: Ob es angekommen ist, ist offen (Netz, Zeitlimit, 5xx, unverständliche
// Antwort); die Seite lädt dann neu und zeigt den Stand des Servers. Pflege nur online (ADR 0013/0051): keine
// Warteschlange.

export type OfferRejection =
  | { readonly status: 'not_found' }
  | { readonly status: 'forbidden' }
  // Feldpfade der Prüfung (ohne Werte); leer, wenn der Kern selbst ablehnt.
  | { readonly status: 'invalid'; readonly paths: readonly string[] }
  | { readonly status: 'session_expired' }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: 'unclear' };

export type OfferCommandOutcome =
  { readonly status: 'ok'; readonly changed: boolean } | OfferRejection;

// Fachliche Ablehnung beim Anlegen und Ändern (409) mit Code und betroffenen Gerichten; der wiederholbare Fall und der
// wiederverwendete Schlüssel stehen für sich.
export type OfferConflictCode = Exclude<
  OfferRejectionResponse['error'],
  'request_in_progress' | 'idempotency_key_reused'
>;

export type OfferSaveRejection =
  | OfferRejection
  | {
      readonly status: 'conflict';
      readonly error: OfferConflictCode;
      readonly itemIds: readonly string[];
    }
  // Der Schlüssel gehört schon zu einer anderen Anfrage: Es wurde nichts geschrieben, ein neuer Schlüssel hilft.
  | { readonly status: 'key_reused' }
  // Derselbe Schlüssel läuft gerade in einer zweiten Anfrage: nach der Wartezeit mit demselben Schlüssel wiederholen.
  | { readonly status: 'in_progress'; readonly retryAfterSeconds: number };

export type CreateOfferOutcome =
  { readonly status: 'ok'; readonly offerId: string } | OfferSaveRejection;
export type UpdateOfferOutcome =
  { readonly status: 'ok'; readonly changed: boolean } | OfferSaveRejection;

// Feiertag eintragen (ADR 0065, Variante B): fachliche Ablehnungen mit Code; der Rest wie beim Anlegen eines Angebots.
export type HolidayConflictCode = Exclude<
  OfferHolidayRejectionResponse['error'],
  'request_in_progress' | 'idempotency_key_reused'
>;

export type AddHolidayOutcome =
  | { readonly status: 'ok'; readonly holidayId: string }
  | OfferRejection
  | { readonly status: 'conflict'; readonly error: HolidayConflictCode }
  | { readonly status: 'key_reused' }
  | { readonly status: 'in_progress'; readonly retryAfterSeconds: number };

// Kombis (ADR 0065, Nachtrag 2026-11-19): eine fachliche Ablehnung nennt den Bestandteil (ab 0), wo sie einen betrifft,
// und die Gerichte, wo es um sie geht; der Rest wie beim Tagespreis.
export type ComboConflictCode = Exclude<
  ComboRejectionResponse['error'],
  'request_in_progress' | 'idempotency_key_reused'
>;

export type ComboSaveRejection =
  | OfferRejection
  | {
      readonly status: 'conflict';
      readonly error: ComboConflictCode;
      readonly componentIndex: number | null;
      readonly itemIds: readonly string[];
    }
  | { readonly status: 'key_reused' }
  | { readonly status: 'in_progress'; readonly retryAfterSeconds: number };

export type CreateComboOutcome =
  { readonly status: 'ok'; readonly offerId: string } | ComboSaveRejection;
export type UpdateComboOutcome =
  { readonly status: 'ok'; readonly changed: boolean } | ComboSaveRejection;

export type GetCombosResult =
  | { readonly status: 'ok'; readonly combos: OwnerCombosResponse }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export type ComboTopping = ComboToppingsResponse['available_toppings'][number];

export type ComboToppingsResult =
  | { readonly status: 'ok'; readonly toppings: readonly ComboTopping[] }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export type GetOffersResult =
  | { readonly status: 'ok'; readonly offers: OwnerOffersResponse }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export interface OwnerOffersApi {
  getOffers(): Promise<GetOffersResult>;
  setActive(offerId: string, active: boolean): Promise<OfferCommandOutcome>;
  create(body: CreateOfferBody): Promise<CreateOfferOutcome>;
  update(offerId: string, body: UpdateOfferBody): Promise<UpdateOfferOutcome>;
  archive(offerId: string): Promise<OfferCommandOutcome>;
  addHoliday(body: AddOfferHolidayBody): Promise<AddHolidayOutcome>;
  removeHoliday(holidayId: string): Promise<OfferCommandOutcome>;
  // An/aus und Entfernen einer Kombi laufen über `setActive` und `archive`.
  getCombos(): Promise<GetCombosResult>;
  createCombo(body: CreateComboOfferBody): Promise<CreateComboOutcome>;
  updateCombo(offerId: string, body: UpdateComboOfferBody): Promise<UpdateComboOutcome>;
  comboToppings(body: ComboToppingsBody): Promise<ComboToppingsResult>;
}

const API_BASE = '/api';
const UNCLEAR = { status: 'unclear' } as const;
const FAILED = { status: 'failed' } as const;

function isTransportFailure(result: { readonly status: string }): result is TransportFailure {
  return result.status === 'network' || result.status === 'timeout' || result.status === 'error';
}

// Ablehnungen ohne fachlichen Code. Eine 409 bleibt offen: Beim Schalten und Entfernen kennt der Server keine; Anlegen
// und Ändern lesen ihre Codes in `saveRejectionOf`.
async function rejectionOf(res: Response): Promise<OfferRejection> {
  switch (res.status) {
    case 400: {
      const body = await readParsed(res, InvalidInputResponseSchema);
      return { status: 'invalid', paths: body?.issues?.map((issue) => issue.path) ?? [] };
    }
    case 401:
      return { status: 'session_expired' };
    case 403:
      return { status: 'forbidden' };
    case 404:
      return { status: 'not_found' };
    case 429:
      return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
    default:
      return UNCLEAR;
  }
}

async function saveRejectionOf(res: Response): Promise<OfferSaveRejection> {
  if (res.status !== 409) return rejectionOf(res);
  const body = await readConflict(res);
  if (body === undefined) return UNCLEAR;
  if (body.error === 'request_in_progress') {
    return { status: 'in_progress', retryAfterSeconds: retryAfterSecondsOf(res) };
  }
  if (body.error === 'idempotency_key_reused') return { status: 'key_reused' };
  return {
    status: 'conflict',
    error: body.error,
    itemIds: 'item_ids' in body ? body.item_ids : [],
  };
}

async function holidayRejectionOf(
  res: Response,
): Promise<Exclude<AddHolidayOutcome, { status: 'ok' }>> {
  if (res.status !== 409) return rejectionOf(res);
  let raw: unknown;
  try {
    raw = await res.json();
  } catch {
    return UNCLEAR;
  }
  const parsed = readReply(OfferHolidayRejectionResponseSchema, raw);
  if (!parsed.success) return UNCLEAR;
  const body = parsed.data;
  if (body.error === 'request_in_progress') {
    return { status: 'in_progress', retryAfterSeconds: retryAfterSecondsOf(res) };
  }
  if (body.error === 'idempotency_key_reused') return { status: 'key_reused' };
  return { status: 'conflict', error: body.error };
}

async function comboRejectionOf(res: Response): Promise<ComboSaveRejection> {
  if (res.status !== 409) return rejectionOf(res);
  let raw: unknown;
  try {
    raw = await res.json();
  } catch {
    return UNCLEAR;
  }
  const parsed = readReply(ComboRejectionResponseSchema, raw);
  if (!parsed.success) return UNCLEAR;
  const body = parsed.data;
  if (body.error === 'request_in_progress') {
    return { status: 'in_progress', retryAfterSeconds: retryAfterSecondsOf(res) };
  }
  if (body.error === 'idempotency_key_reused') return { status: 'key_reused' };
  return {
    status: 'conflict',
    error: body.error,
    componentIndex: 'component_index' in body ? body.component_index : null,
    itemIds: 'item_ids' in body ? body.item_ids : [],
  };
}

// Eine 409 in fremder Form ist kein sicheres Nein; sie wird nicht gemeldet wie ein kaputter Erfolg.
async function readConflict(res: Response): Promise<OfferRejectionResponse | undefined> {
  let raw: unknown;
  try {
    raw = await res.json();
  } catch {
    return undefined;
  }
  const parsed = readReply(OfferRejectionResponseSchema, raw);
  return parsed.success ? parsed.data : undefined;
}

export function createOwnerOffersApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerOffersApi {
  async function post<T extends { readonly status: string }>(
    path: string,
    body: unknown,
    handle: (res: Response) => Promise<T>,
  ): Promise<T | typeof UNCLEAR> {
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

  async function command(path: string, body: unknown): Promise<OfferCommandOutcome> {
    return post<OfferCommandOutcome>(path, body, async (res) => {
      if (res.status !== 200) return rejectionOf(res);
      const parsed = await readParsed(res, OfferCommandResponseSchema);
      return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
    });
  }

  return {
    async getOffers() {
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/offers`,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<GetOffersResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return FAILED;
          const offers = await readParsed(res, OwnerOffersResponseSchema);
          return offers === undefined ? FAILED : { status: 'ok', offers };
        },
        undefined,
        transport,
      );
      return isTransportFailure(result) ? FAILED : result;
    },

    setActive(offerId, active) {
      return command(`/offers/${encodeURIComponent(offerId)}/active`, { active });
    },

    create(body) {
      return post<CreateOfferOutcome>('/offers', body, async (res) => {
        if (res.status !== 201) return saveRejectionOf(res);
        const parsed = await readParsed(res, CreateOfferResponseSchema);
        return parsed === undefined ? UNCLEAR : { status: 'ok', offerId: parsed.offerId };
      });
    },

    update(offerId, body) {
      return post<UpdateOfferOutcome>(
        `/offers/${encodeURIComponent(offerId)}`,
        body,
        async (res) => {
          if (res.status !== 200) return saveRejectionOf(res);
          const parsed = await readParsed(res, OfferCommandResponseSchema);
          return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
        },
      );
    },

    archive(offerId) {
      return command(`/offers/${encodeURIComponent(offerId)}/archive`, {});
    },

    addHoliday(body) {
      return post<AddHolidayOutcome>('/offer-holidays', body, async (res) => {
        if (res.status !== 201) return holidayRejectionOf(res);
        const parsed = await readParsed(res, AddOfferHolidayResponseSchema);
        return parsed === undefined ? UNCLEAR : { status: 'ok', holidayId: parsed.holidayId };
      });
    },

    removeHoliday(holidayId) {
      return command(`/offer-holidays/${encodeURIComponent(holidayId)}/archive`, {});
    },

    async getCombos() {
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/offers/combos`,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<GetCombosResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return FAILED;
          const combos = await readParsed(res, OwnerCombosResponseSchema);
          return combos === undefined ? FAILED : { status: 'ok', combos };
        },
        undefined,
        transport,
      );
      return isTransportFailure(result) ? FAILED : result;
    },

    createCombo(body) {
      return post<CreateComboOutcome>('/offers/combos', body, async (res) => {
        if (res.status !== 201) return comboRejectionOf(res);
        const parsed = await readParsed(res, CreateOfferResponseSchema);
        return parsed === undefined ? UNCLEAR : { status: 'ok', offerId: parsed.offerId };
      });
    },

    updateCombo(offerId, body) {
      return post<UpdateComboOutcome>(
        `/offers/combos/${encodeURIComponent(offerId)}`,
        body,
        async (res) => {
          if (res.status !== 200) return comboRejectionOf(res);
          const parsed = await readParsed(res, OfferCommandResponseSchema);
          return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
        },
      );
    },

    // Ändert nichts: Was nicht klappt, heißt `failed`, die Seite fragt beim nächsten Mal neu.
    async comboToppings(body) {
      const result = await post<ComboToppingsResult>(
        '/offers/combos/toppings',
        body,
        async (res) => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return FAILED;
          const parsed = await readParsed(res, ComboToppingsResponseSchema);
          return parsed === undefined
            ? FAILED
            : { status: 'ok', toppings: parsed.available_toppings };
        },
      );
      return result.status === 'unclear' ? FAILED : result;
    },
  };
}
