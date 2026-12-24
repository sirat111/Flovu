import {
  AcknowledgeOrderResultSchema,
  AdvanceOrderResultSchema,
  AmendOrderResponseSchema,
  AmendOrderResultSchema,
  CancelOrderResponseSchema,
  type CancelPrintOutcome,
  ChangeOrderNoteResultSchema,
  CompleteDeliveryAddressResponseSchema,
  CompleteDeliveryAddressResultSchema,
  DayOrdersResponseSchema,
  ErrorCodeResponseSchema,
  IdempotencyKeyReusedSchema,
  InvalidInputResponseSchema,
  PhoneSuffixSearchResponseSchema,
  type AcknowledgeOrderBody,
  type AdvanceOrderBody,
  type AmendOrderBody,
  type AmendOrderError,
  type ComboCarryRejection,
  type ComboChoiceError,
  type AmendOrderWarning,
  type CopyPrintState,
  type ReprintNotice,
  type CancelOrderBody,
  type ChangeOrderNoteBody,
  type ChangeOrderNoteError,
  type CompleteDeliveryAddressBody,
  type CompleteDeliveryAddressError,
  type DayOrdersResponse,
  type PhoneSuffixSearchResponse,
  DoneOrdersResponseSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
  OrderHistoryResponseSchema,
  OutageOrdersResponseSchema,
  OrderTimeOptionsSchema,
  RescheduleOrderResultSchema,
  type DoneOrdersResponse,
  type OpenOrdersResponse,
  type OrderDetail,
  type OrderHistoryResponse,
  type OutageOrdersResponse,
  type OrderTimeOptions,
  type OverviewListView,
  type RescheduleOrderBody,
  type RescheduleOrderError,
} from '@fluvo/schemas';
import {
  DEFAULT_TIMEOUT_MS,
  type Parser,
  readParsed,
  retryAfterSecondsOf,
  timedRequest,
  type TransportFailure,
} from './http';
import type { TransportSignal } from '../connectivity/transport-signal';

// API der Übersicht (ADR 0037, gleiches Muster wie auth.ts): same-origin `fetch` mit Zeitlimit,
// jede 200-Antwort an der Grenze mit den Schemas aus @fluvo/schemas geprüft, je Status ein typisiertes
// Ergebnis — nichts wird geworfen. In der URL steht höchstens die Bestell-ID, nie Personendaten
// (Regel 8). Unser eigenes Zeitlimit ist `timeout`, eine fetch-Ablehnung ohne unseren Abbruch
// `network`; kaputtes JSON, eine unerwartete Form und jeder andere Status sind `error`.

type Failure = 'bad_request' | 'session_expired' | 'network' | 'timeout' | 'error';

// Die Liste trägt ihre Ansicht mit, damit der Aufrufer die Form ohne Überladung unterscheiden kann.
// `retryAfterSeconds`: Der Server hat gebremst (429) und diese Wartezeit genannt; für die Seite bleibt es ein Fehler.
export type ListOrdersResult =
  | { readonly status: 'ok'; readonly view: 'open'; readonly list: OpenOrdersResponse }
  | { readonly status: 'ok'; readonly view: 'done'; readonly list: DoneOrdersResponse }
  | { readonly status: Failure; readonly retryAfterSeconds?: number | undefined };

// Tagesliste der Seite „Heute“ (ADR 0033): eine Form, deshalb ohne Ansicht im Ergebnis.
export type ListDayOrdersResult =
  { readonly status: 'ok'; readonly list: DayOrdersResponse } | { readonly status: Failure };

// Suche nach dem Ende der Rufnummer: nur IDs und ob die Tagesseite gekürzt war.
// `rate_limited`: der Server bremst die Suche (429); `retryAfterSeconds` aus `Retry-After`.
export type PhoneSuffixSearchResult =
  | { readonly status: 'ok'; readonly result: PhoneSuffixSearchResponse }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: Failure };

export type GetOrderHistoryResult =
  | { readonly status: 'ok'; readonly history: OrderHistoryResponse }
  | { readonly status: Failure | 'not_found' };

export type GetOrderDetailResult =
  | { readonly status: 'ok'; readonly order: OrderDetail }
  | { readonly status: Failure | 'not_found' };

// Befehle: die 200-Antwort wird mit dem Ergebnis-Schema des Befehls geprüft und trägt `changed` nach
// oben — `changed:false` heißt „war schon so“, damit die Übersicht das ehrlich melden kann. Eine
// 200-Antwort ohne gültige Erfolgs-Form ist `error`, nie ein stiller Erfolg. `conflict` ist jede 409
// des Servers (unzulässiger Übergang, fehlender oder ungültiger Grund, Tag abgeschlossen, siehe
// apps/api http-result.ts): die Bestellung steht nicht mehr so, wie die Ansicht sie zeigt. `forbidden`
// (403) ist eigener Fall, weil ein neuer Versuch nicht hilft. `key_reused`: eine 409, deren Schlüssel schon zu
// einer anderen Bestellung oder einem anderen Befehl gehört; sie sagt nichts über den Stand der Bestellung.
// `printOutcome` nur beim Storno: was mit dem Bon ist; fehlt er, sagt die Übersicht den bisherigen Satz.
export type OrderCommandResult =
  | {
      readonly status: 'ok';
      readonly changed: boolean;
      readonly printOutcome?: CancelPrintOutcome;
    }
  | { readonly status: Failure | 'not_found' | 'conflict' | 'forbidden' | 'key_reused' };

// Nachtrag der Adresse: Anders als die übrigen Befehle unterscheidet er die 409 (`error`, `null` bei einer
// unlesbaren Antwort) und nennt bei einer 400 die Feldpfade, nie Werte, damit das Blatt offen bleiben und
// zum Feld führen kann.
export type CompleteDeliveryAddressOutcome =
  | {
      readonly status: 'ok';
      readonly changed: boolean;
      // Pflicht-Hinweis (ADR 0022 Punkt 9), nur wenn der Server ihn meldet.
      readonly reprintNotice?: ReprintNotice;
    }
  | { readonly status: 'conflict'; readonly error: CompleteDeliveryAddressError | null }
  | { readonly status: 'rejected'; readonly paths: readonly string[] }
  | { readonly status: Exclude<Failure, 'bad_request'> | 'not_found' | 'forbidden' };

export interface OrdersApi {
  listOrders(view: OverviewListView): Promise<ListOrdersResult>;
  getOrderDetail(id: string): Promise<GetOrderDetailResult>;
  advanceOrder(id: string, body: AdvanceOrderBody): Promise<OrderCommandResult>;
  cancelOrder(id: string, body: CancelOrderBody): Promise<OrderCommandResult>;
  acknowledgeOrder(id: string, body: AcknowledgeOrderBody): Promise<OrderCommandResult>;
  completeDeliveryAddress(
    id: string,
    body: CompleteDeliveryAddressBody,
  ): Promise<CompleteDeliveryAddressOutcome>;
}

// Ausgang des Änderns. Maßgeblich ist wie beim Anlegen (ADR 0043), ob er SICHER ist:
//  - `ok`: 200 mit gültiger Erfolgs-Form, mit der Fassung und der Warnung des Servers.
//  - `rejected`: Der Server hat sicher nichts geändert: 409 mit bekanntem Code, 404, 400 mit Feldpfaden (nie
//    Werten), 403 der Herkunftsprüfung.
//  - `session_expired`: 401; die Sitzung prüft der Server vor dem Befehl.
//  - `unclear`: alles andere (Netz, Zeitlimit, 5xx, eine Antwort, die wir nicht verstehen). Ob eine neue
//    Fassung entstand, ist offen; wiederholt wird nur mit demselben Schlüssel und demselben Body.
// Dazu die Codes einer Kombi: eine abgelehnte neue Wahl und eine Gruppe, die nicht als Ganzes mitgeht (ADR 0065).
export type AmendRejectionCode =
  | AmendOrderError
  | ComboChoiceError
  | ComboCarryRejection['error']
  | 'forbidden_origin'
  | 'forbidden'
  | 'unknown';

export type AmendOrderOutcome =
  | {
      readonly status: 'ok';
      readonly revision: number;
      readonly changed: boolean;
      readonly warnings: readonly AmendOrderWarning[];
      // Wo der Bon jedes Exemplars steht; fehlt bei einem älteren Server (dann unbekannt).
      readonly printCopies?: readonly CopyPrintState[];
      // Pflicht-Hinweis (ADR 0022 Punkt 9), nur wenn der Server ihn meldet.
      readonly reprintNotice?: ReprintNotice;
    }
  | {
      readonly status: 'rejected';
      readonly error: AmendRejectionCode;
      readonly paths: readonly string[];
    }
  | { readonly status: 'session_expired' }
  | { readonly status: 'unclear' };

// Notiz ändern: Wie beim Nachtrag der Adresse bleibt das Blatt bei einem Fehler offen; die 409 nennt ihren
// Code (`null` bei einer unlesbaren Antwort), die 400 nur Feldpfade.
export type ChangeOrderNoteOutcome =
  | { readonly status: 'ok'; readonly changed: boolean }
  | { readonly status: 'conflict'; readonly error: ChangeOrderNoteError | null }
  | { readonly status: 'rejected'; readonly paths: readonly string[] }
  | { readonly status: Exclude<Failure, 'bad_request'> | 'not_found' | 'forbidden' };

// Was sich an der Zeit umstellen lässt; `conflict`: beendet oder von einem anderen Tag.
export type GetOrderTimeResult =
  | { readonly status: 'ok'; readonly options: OrderTimeOptions }
  | { readonly status: Failure | 'not_found' | 'conflict' };

// Zeit umstellen: wie beim Ändern der Notiz bleibt das Blatt bei einem Fehler offen; die 409 nennt ihren Code.
export type RescheduleOrderOutcome =
  | { readonly status: 'ok'; readonly changed: boolean }
  | { readonly status: 'conflict'; readonly error: RescheduleOrderError | null }
  | { readonly status: 'rejected'; readonly paths: readonly string[] }
  | { readonly status: Exclude<Failure, 'bad_request'> | 'not_found' | 'forbidden' };

// Eigene Schnittstelle neben `OrdersApi`: Ohne sie zeigt das Detailblatt weder „Ändern“ noch „Notiz ändern“ noch
// die Zeitwahl, und die Test-Doubles der Übersicht bleiben gültig.
export interface OrderAmendApi {
  amendOrder(id: string, body: AmendOrderBody): Promise<AmendOrderOutcome>;
  changeOrderNote(id: string, body: ChangeOrderNoteBody): Promise<ChangeOrderNoteOutcome>;
  getOrderTime(id: string): Promise<GetOrderTimeResult>;
  rescheduleOrder(id: string, body: RescheduleOrderBody): Promise<RescheduleOrderOutcome>;
}

// Stand für den Internetausfall (ADR 0013): eigene Schnittstelle, weil nur die Ablage auf dem Gerät ihn liest.
export type GetOutageOrdersResult =
  | { readonly status: 'ok'; readonly outage: OutageOrdersResponse }
  | { readonly status: Failure | 'throttled' };

export interface OutageOrdersApi {
  getOutageOrders(): Promise<GetOutageOrdersResult>;
}

// Eigene Schnittstelle neben `OrdersApi`: die Übersicht braucht die Tagesliste nicht, und ihre
// Test-Doubles bleiben ohne sie gültig.
export interface DayOrdersApi {
  listDayOrders(): Promise<ListDayOrdersResult>;
}

// Der Begriff ist Personendatum (Regel 8): er steht nur im JSON-Body eines POST, nie in der Adresse.
export interface DaySearchApi {
  searchOrdersByPhoneSuffix(phoneSuffix: string): Promise<PhoneSuffixSearchResult>;
}

// Verlauf einer Bestellung (Detailblatt auf „Heute“); in der Adresse steht nur die ID.
export interface OrderHistoryApi {
  getOrderHistory(id: string): Promise<GetOrderHistoryResult>;
}

// Was das Detailblatt der Seite „Heute“ braucht: Detail und Verlauf, keine Befehle.
export type TodaySheetApi = Pick<OrdersApi, 'getOrderDetail'> & OrderHistoryApi;

const API_BASE = '/api';

// 404 ist nur beim Detail eine eigene Antwort; bei der Liste gibt es ihn nicht und er ist `error`.
function failureFor(status: number): Failure {
  if (status === 400) return 'bad_request';
  if (status === 401) return 'session_expired';
  return 'error';
}

// Was ein Befehl bei 200 antwortet; den Ausgang des Bons kennt nur der Storno.
interface CommandAnswer {
  readonly ok: boolean;
  readonly changed?: boolean;
  readonly print_outcome?: CancelPrintOutcome | undefined;
}

function commandDone(
  changed: boolean,
  printOutcome: CancelPrintOutcome | undefined,
): OrderCommandResult {
  return printOutcome === undefined
    ? { status: 'ok', changed }
    : { status: 'ok', changed, printOutcome };
}

export function createOrdersApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OrdersApi & DayOrdersApi & DaySearchApi & OrderHistoryApi & OrderAmendApi & OutageOrdersApi {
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

  function get<T>(path: string, handle: (res: Response) => T | Promise<T>) {
    return request(path, { method: 'GET', credentials: 'same-origin' }, handle);
  }

  // Wie auth.ts: JSON-Body, same-origin; der Browser schickt dabei den Origin mit (Herkunftsprüfung,
  // ADR 0037). Keiner Umleitung folgen: ein 307/308 schickte den Body (bei der Suche ein Personendatum)
  // an eine andere Adresse weiter; so wird daraus ein Fehler (`network`). Eine Umleitung durch einen Proxy
  // oder ein Captive Portal erscheint damit bewusst als „Keine Verbindung“.
  function post<T>(path: string, body: unknown, handle: (res: Response) => T | Promise<T>) {
    return request(
      path,
      {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      handle,
    );
  }

  function command(
    path: string,
    body: unknown,
    schema: Parser<CommandAnswer>,
  ): Promise<OrderCommandResult> {
    return post(path, body, async (res): Promise<OrderCommandResult> => {
      if (res.status === 404) return { status: 'not_found' };
      if (res.status === 409) {
        const reused = await readParsed(res, IdempotencyKeyReusedSchema);
        return reused === undefined ? { status: 'conflict' } : { status: 'key_reused' };
      }
      if (res.status === 403) return { status: 'forbidden' };
      // Nur 200 ist Erfolg; 201 hat nur POST /orders.
      if (res.status !== 200) return { status: failureFor(res.status) };
      const result = await readParsed(res, schema);
      if (result?.ok !== true || result.changed === undefined) return { status: 'error' };
      return commandDone(result.changed, result.print_outcome);
    });
  }

  return {
    listOrders(view) {
      return get(`/orders?view=${view}`, async (res): Promise<ListOrdersResult> => {
        if (res.status === 429) {
          return { status: 'error', retryAfterSeconds: retryAfterSecondsOf(res) };
        }
        if (res.status !== 200) return { status: failureFor(res.status) };
        if (view === 'open') {
          const list = await readParsed(res, OpenOrdersResponseSchema);
          return list === undefined ? { status: 'error' } : { status: 'ok', view, list };
        }
        const list = await readParsed(res, DoneOrdersResponseSchema);
        return list === undefined ? { status: 'error' } : { status: 'ok', view, list };
      });
    },

    listDayOrders() {
      return get('/orders?view=day', async (res): Promise<ListDayOrdersResult> => {
        if (res.status !== 200) return { status: failureFor(res.status) };
        const list = await readParsed(res, DayOrdersResponseSchema);
        return list === undefined ? { status: 'error' } : { status: 'ok', list };
      });
    },

    getOutageOrders() {
      return get('/orders/outage-snapshot', async (res): Promise<GetOutageOrdersResult> => {
        if (res.status === 429) return { status: 'throttled' };
        if (res.status !== 200) return { status: failureFor(res.status) };
        const outage = await readParsed(res, OutageOrdersResponseSchema);
        return outage === undefined ? { status: 'error' } : { status: 'ok', outage };
      });
    },

    searchOrdersByPhoneSuffix(phoneSuffix) {
      return post(
        '/orders/search',
        { phone_suffix: phoneSuffix },
        async (res): Promise<PhoneSuffixSearchResult> => {
          if (res.status === 429) {
            return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
          }
          // Nur 200 ist Erfolg, auch wenn ein anderer Status eine gültige Form trägt.
          if (res.status !== 200) return { status: failureFor(res.status) };
          const result = await readParsed(res, PhoneSuffixSearchResponseSchema);
          return result === undefined ? { status: 'error' } : { status: 'ok', result };
        },
      );
    },

    getOrderHistory(id) {
      return get(
        `/orders/${encodeURIComponent(id)}/history`,
        async (res): Promise<GetOrderHistoryResult> => {
          if (res.status === 404) return { status: 'not_found' };
          if (res.status !== 200) return { status: failureFor(res.status) };
          const history = await readParsed(res, OrderHistoryResponseSchema);
          return history === undefined ? { status: 'error' } : { status: 'ok', history };
        },
      );
    },

    getOrderDetail(id) {
      return get(
        `/orders/${encodeURIComponent(id)}`,
        async (res): Promise<GetOrderDetailResult> => {
          if (res.status === 404) return { status: 'not_found' };
          if (res.status !== 200) return { status: failureFor(res.status) };
          const order = await readParsed(res, OrderDetailSchema);
          return order === undefined ? { status: 'error' } : { status: 'ok', order };
        },
      );
    },
    advanceOrder(id, body) {
      return command(`/orders/${encodeURIComponent(id)}/advance`, body, AdvanceOrderResultSchema);
    },

    cancelOrder(id, body) {
      return command(`/orders/${encodeURIComponent(id)}/cancel`, body, CancelOrderResponseSchema);
    },

    acknowledgeOrder(id, body) {
      return command(
        `/orders/${encodeURIComponent(id)}/acknowledge`,
        body,
        AcknowledgeOrderResultSchema,
      );
    },

    completeDeliveryAddress(id, body) {
      return post(
        `/orders/${encodeURIComponent(id)}/delivery-address`,
        body,
        async (res): Promise<CompleteDeliveryAddressOutcome> => {
          if (res.status === 404) return { status: 'not_found' };
          if (res.status === 403) return { status: 'forbidden' };
          if (res.status === 409) {
            const result = await readParsed(res, CompleteDeliveryAddressResultSchema);
            return { status: 'conflict', error: result?.ok === false ? result.error : null };
          }
          if (res.status === 400) {
            const result = await readParsed(res, InvalidInputResponseSchema);
            return {
              status: 'rejected',
              paths: result?.issues?.map((issue) => issue.path) ?? [],
            };
          }
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return { status: 'error' };
          return addressCompletedOf(res);
        },
      );
    },

    async amendOrder(id, body) {
      const result = await post(`/orders/${encodeURIComponent(id)}/amend`, body, amendOutcomeOf);
      // Transportfehler (Netz, Zeitlimit, Lesefehler): die Anfrage kann angekommen sein.
      return isTransportFailure(result) ? { status: 'unclear' } : result;
    },

    getOrderTime(id) {
      return get(
        `/orders/${encodeURIComponent(id)}/time`,
        async (res): Promise<GetOrderTimeResult> => {
          if (res.status === 404) return { status: 'not_found' };
          if (res.status === 409) return { status: 'conflict' };
          if (res.status !== 200) return { status: failureFor(res.status) };
          const options = await readParsed(res, OrderTimeOptionsSchema);
          return options === undefined ? { status: 'error' } : { status: 'ok', options };
        },
      );
    },

    rescheduleOrder(id, body) {
      return post(
        `/orders/${encodeURIComponent(id)}/time`,
        body,
        async (res): Promise<RescheduleOrderOutcome> => {
          if (res.status === 404) return { status: 'not_found' };
          if (res.status === 403) return { status: 'forbidden' };
          if (res.status === 409) {
            const result = await readParsed(res, RescheduleOrderResultSchema);
            return { status: 'conflict', error: result?.ok === false ? result.error : null };
          }
          if (res.status === 400) {
            const result = await readParsed(res, InvalidInputResponseSchema);
            return {
              status: 'rejected',
              paths: result?.issues?.map((issue) => issue.path) ?? [],
            };
          }
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return { status: 'error' };
          const result = await readParsed(res, RescheduleOrderResultSchema);
          return result?.ok === true
            ? { status: 'ok', changed: result.changed }
            : { status: 'error' };
        },
      );
    },

    changeOrderNote(id, body) {
      return post(
        `/orders/${encodeURIComponent(id)}/note`,
        body,
        async (res): Promise<ChangeOrderNoteOutcome> => {
          if (res.status === 404) return { status: 'not_found' };
          if (res.status === 403) return { status: 'forbidden' };
          if (res.status === 409) {
            const result = await readParsed(res, ChangeOrderNoteResultSchema);
            return { status: 'conflict', error: result?.ok === false ? result.error : null };
          }
          if (res.status === 400) {
            const result = await readParsed(res, InvalidInputResponseSchema);
            return {
              status: 'rejected',
              paths: result?.issues?.map((issue) => issue.path) ?? [],
            };
          }
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return { status: 'error' };
          const result = await readParsed(res, ChangeOrderNoteResultSchema);
          return result?.ok === true
            ? { status: 'ok', changed: result.changed }
            : { status: 'error' };
        },
      );
    },
  };
}

function isTransportFailure(
  result: AmendOrderOutcome | TransportFailure,
): result is TransportFailure {
  return result.status === 'network' || result.status === 'timeout' || result.status === 'error';
}

// 200 des Nachtrags: der Erfolg, mit dem Pflicht-Hinweis, wenn der Server ihn meldet.
async function addressCompletedOf(res: Response): Promise<CompleteDeliveryAddressOutcome> {
  const result = await readParsed(res, CompleteDeliveryAddressResponseSchema);
  if (result?.ok !== true) return { status: 'error' };
  const { changed, reprint_notice: notice } = result;
  return { status: 'ok', changed, ...(notice === undefined ? {} : { reprintNotice: notice }) };
}

function refusedAtTheDoor(error: string | undefined): 'forbidden_origin' | 'forbidden' | null {
  return error === 'forbidden_origin' || error === 'forbidden' ? error : null;
}

// Nur was sicher verstanden ist, gilt als Ausgang; alles andere ist `unclear`.
async function amendOutcomeOf(res: Response): Promise<AmendOrderOutcome> {
  if (res.status === 401) return { status: 'session_expired' };
  if (res.status === 200) {
    const result = await readParsed(res, AmendOrderResponseSchema);
    if (result?.ok !== true) return { status: 'unclear' };
    return {
      status: 'ok',
      revision: result.revision,
      changed: result.changed,
      warnings: result.warnings,
      ...(result.print_copies === undefined ? {} : { printCopies: result.print_copies }),
      ...(result.reprint_notice === undefined ? {} : { reprintNotice: result.reprint_notice }),
    };
  }
  if (res.status === 409) {
    const result = await readParsed(res, AmendOrderResultSchema);
    if (result === undefined || result.ok) return { status: 'unclear' };
    return { status: 'rejected', error: result.error, paths: [] };
  }
  // 404 trägt bewusst keine Einzelheiten. Ohne den Code des Servers ist es eine allgemeine Ablehnung.
  if (res.status === 404) {
    const body = await readParsed(res, ErrorCodeResponseSchema);
    const error = body?.error === 'not_found' ? 'not_found' : 'unknown';
    return { status: 'rejected', error, paths: [] };
  }
  // Herkunft und Befugnis prüft der Server vor jeder Verarbeitung: sicher abgelehnt. Jedes andere 403 bleibt unklar.
  if (res.status === 403) {
    const error = refusedAtTheDoor((await readParsed(res, ErrorCodeResponseSchema))?.error);
    return error === null ? { status: 'unclear' } : { status: 'rejected', error, paths: [] };
  }
  if (res.status === 400) {
    const result = await readParsed(res, InvalidInputResponseSchema);
    return {
      status: 'rejected',
      error: 'invalid_input',
      paths: result?.issues?.map((issue) => issue.path) ?? [],
    };
  }
  return { status: 'unclear' };
}
