import {
  CreateOrderReceiptSchema,
  CreateOrderResultSchema,
  CustomerSearchBodySchema,
  CustomerSearchResponseSchema,
  DeliveryPlacesResponseSchema,
  ErrorCodeResponseSchema,
  InvalidInputResponseSchema,
  MenuSearchBodySchema,
  MenuSearchResponseSchema,
  OrderDetailSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  StreetSearchBodySchema,
  StreetSearchResponseSchema,
  type CreateOrderBody,
  type CreateOrderError,
  type DeliveryPlace,
  type MenuItemSuggestion,
  type OrderingMenu,
  type OrderPreviewResponse,
  type OrderPreviewBody,
  type RememberedCustomer,
  type StreetSuggestion,
} from '@fluvo/schemas';
import {
  DEFAULT_TIMEOUT_MS,
  readParsed,
  retryAfterSecondsOf,
  timedRequest,
  type TransportFailure,
} from './http';
import type { TransportSignal } from '../connectivity/transport-signal';
import type { GetOrderDetailResult } from './orders';
import { isStaffAccessRefusal } from './staff-access-name';

// Lesewege der Seite „Neue Bestellung“ (gleiches Muster wie orders.ts): die Karte zum Bestellen,
// die Orte des Liefergebiets, die Artikelsuche und die Vorschau einer Bestellung. Same-origin
// `fetch` mit Zeitlimit, jede 200-Antwort an der Grenze mit den Schemas geprüft, je Status ein
// typisiertes Ergebnis — nichts wird geworfen. Die Vorschau ist die Rechnung des Servers; die
// Oberfläche rechnet nie selbst (Regel 5). Ein Entwurf steht nur im Body, nie in der Adresse. Keine
// Anfrage folgt einer Umleitung, auch kein GET (einheitlich, nichts landet still woanders).
//
// Bremst der Server die Vorschau (429), merkt sich das API-Objekt das Ende der Frist: bis dahin geht
// keine Vorschau hinaus, auch nicht nach einem Wechsel der Seite (das Objekt lebt in der App). Die Uhr
// wird hereingereicht. Die Suche hat ihre eigene Frist: der Server führt für sie ein eigenes Budget.
// Der Suchbegriff steht nur im Body (ADR 0038) und wird vor dem Senden mit dem Schema der Route geprüft.

type Failure = 'bad_request' | 'session_expired' | 'network' | 'timeout' | 'error';

export type GetMenuResult =
  { readonly status: 'ok'; readonly menu: OrderingMenu } | { readonly status: Failure };

// Die anbietbaren Orte und, wie viele der Server nicht anbieten kann (`incomplete`): die Oberfläche
// nennt nur ihre Zahl, damit ein falsch gepflegter Ort nicht unbemerkt fehlt.
export type GetDeliveryPlacesResult =
  | {
      readonly status: 'ok';
      readonly places: readonly DeliveryPlace[];
      readonly incompleteCount: number;
    }
  | { readonly status: Failure };

// `rate_limited`: der Server bremst die Vorschau (429); `retryAfterSeconds` aus `Retry-After`.
export type PreviewOrderResult =
  | { readonly status: 'ok'; readonly preview: OrderPreviewResponse }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: Failure };

export type SearchMenuResult =
  | { readonly status: 'ok'; readonly suggestions: readonly MenuItemSuggestion[] }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: Failure };

// Straßenvorschläge der Lieferadresse. `aborted`: der Aufrufer hat die Anfrage selbst abgebrochen (ein
// neuerer Anfang) — weder Netz- noch Zeitfehler, und nie ein Erfolg.
export type SearchStreetsResult =
  | { readonly status: 'ok'; readonly suggestions: readonly StreetSuggestion[] }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: 'aborted' }
  | { readonly status: Failure };

// Gemerkter Kunde zur ganzen Rufnummer (ADR 0066 Abschnitt 3a): `customer` ist `null`, wenn es keinen genauen
// Treffer gibt. Die Antwort trägt Name und Adresse; sie bleibt im Arbeitsspeicher der Ansicht.
export type SearchRememberedCustomerResult =
  | { readonly status: 'ok'; readonly customer: RememberedCustomer | null }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: 'aborted' }
  | { readonly status: Failure };

// Ausgang des Anlegens. Maßgeblich ist, ob er SICHER ist:
//  - `created`: 201 mit gültiger Erfolgs-Form.
//  - `rejected`: der Server hat sicher nicht angelegt — 409 mit bekanntem Code, 404 `not_found`, 400
//    `invalid_input` mit den Feldpfaden (`paths`, nie Werte).
//  - `session_expired`: 401; die Sitzung prüft der Server vor dem Befehl.
//  - `unclear`: alles andere (Netz, Zeitlimit, 5xx, eine Antwort, die wir nicht verstehen). Ob die
//    Bestellung entstand, ist offen; wiederholt wird nur mit demselben Schlüssel und demselben Body.
//    Lieber einmal zu oft gesperrt als eine zweite Bestellung.
// Code einer sicheren Ablehnung: die des Kerns, dazu `forbidden_origin` (Herkunftsprüfung vor jeder
// Verarbeitung), `forbidden` (403 mit diesem Code: Die Sitzung darf das nicht; oder ein Fenster mit einem anderen
// Betreiber-Zugriff als dem des Browsers, beides geprüft vor jeder Verarbeitung) und
// `unknown` (404 ohne Antwort des Servers, etwa ein Proxy).
export type CreateRejectionCode = CreateOrderError | 'forbidden_origin' | 'forbidden' | 'unknown';

export type CreateOrderOutcome =
  | { readonly status: 'created'; readonly orderId: string; readonly orderNumber: string }
  | {
      readonly status: 'rejected';
      readonly error: CreateRejectionCode;
      readonly paths: readonly string[];
      // Pfade, die wegen eines unzulässigen Zeichens abgelehnt wurden (nicht wegen der Länge).
      readonly formatPaths?: readonly string[];
    }
  | { readonly status: 'session_expired' }
  | { readonly status: 'unclear' };

export interface NewOrderApi {
  getMenu(): Promise<GetMenuResult>;
  getDeliveryPlaces(): Promise<GetDeliveryPlacesResult>;
  // Beim Ändern einer Bestellung trägt der Body zusätzlich `amend` (ADR 0022); jeder Entwurf ohne ist gültig.
  previewOrder(draft: OrderPreviewBody): Promise<PreviewOrderResult>;
  searchMenu(query: string): Promise<SearchMenuResult>;
  searchStreets(prefix: string, signal?: AbortSignal): Promise<SearchStreetsResult>;
  createOrder(body: CreateOrderBody): Promise<CreateOrderOutcome>;
  // Die Antwort auf das Anlegen trägt keine Summe; die Bestätigung liest sie hier.
  getOrderDetail(id: string): Promise<GetOrderDetailResult>;
  // Fehlt sie (etwa beim Ändern einer Bestellung), schlägt die Rufnummer keinen gemerkten Kunden vor.
  // Als Feld, nicht als Methode: die Seite reicht die Funktion ungebunden weiter.
  readonly searchRememberedCustomer?: (
    phone: string,
    signal?: AbortSignal,
  ) => Promise<SearchRememberedCustomerResult>;
}

const API_BASE = '/api';

function failureFor(status: number): Failure {
  if (status === 400) return 'bad_request';
  if (status === 401) return 'session_expired';
  return 'error';
}

export function createNewOrderApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  now: () => number = Date.now,
  transport?: TransportSignal,
): NewOrderApi {
  return {
    ...orderingApi(fetchImpl, timeoutMs, now, transport),
    searchRememberedCustomer: rememberedCustomerSearch(fetchImpl, timeoutMs, now, transport),
  };
}

// Karte, Orte, Suchen, Vorschau und Anlegen; die Methoden lesen nur ihre Umgebung, nie `this`.
function orderingApi(
  fetchImpl: typeof fetch,
  timeoutMs: number,
  now: () => number,
  transport: TransportSignal | undefined,
): NewOrderApi {
  // Ende der Sperrfrist (Millisekunden der Uhr) oder `null`, je für Vorschau, Artikel- und Straßensuche
  // (der Server führt je ein eigenes Budget).
  let blockedUntil: number | null = null;
  let searchBlockedUntil: number | null = null;
  let streetsBlockedUntil: number | null = null;
  // Zuletzt vom Server genannte Frist der Straßensuche: obere Grenze der Restzeit, falls die Geräteuhr
  // zurückspringt.
  let streetsRetryAfterSeconds = 0;

  return {
    getMenu() {
      return timedRequest(
        fetchImpl,
        `${API_BASE}/menu`,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<GetMenuResult> => {
          if (res.status !== 200) return { status: failureFor(res.status) };
          const menu = await readParsed(res, OrderingMenuSchema);
          return menu === undefined ? { status: 'error' } : { status: 'ok', menu };
        },
        undefined,
        transport,
      );
    },

    getDeliveryPlaces() {
      return timedRequest(
        fetchImpl,
        `${API_BASE}/delivery-places`,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<GetDeliveryPlacesResult> => {
          if (res.status !== 200) return { status: failureFor(res.status) };
          const answer = await readParsed(res, DeliveryPlacesResponseSchema);
          return answer === undefined
            ? { status: 'error' }
            : { status: 'ok', places: answer.places, incompleteCount: answer.incomplete.length };
        },
        undefined,
        transport,
      );
    },

    // Keiner Umleitung folgen (wie orders.ts): ein 307/308 schickte den Body an eine andere Adresse.
    async previewOrder(draft) {
      if (blockedUntil !== null) {
        const left = blockedUntil - now();
        if (left > 0) return { status: 'rate_limited', retryAfterSeconds: Math.ceil(left / 1000) };
        blockedUntil = null;
      }
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/orders/preview`,
        {
          method: 'POST',
          credentials: 'same-origin',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(draft),
        },
        timeoutMs,
        async (res): Promise<PreviewOrderResult> => {
          if (res.status === 429) {
            return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
          }
          // Nur 200 ist Erfolg, auch wenn ein anderer Status eine gültige Form trägt.
          if (res.status !== 200) return { status: failureFor(res.status) };
          const preview = await readParsed(res, OrderPreviewResponseSchema);
          return preview === undefined ? { status: 'error' } : { status: 'ok', preview };
        },
        undefined,
        transport,
      );
      if (result.status === 'rate_limited') {
        blockedUntil = now() + result.retryAfterSeconds * 1000;
      }
      return result;
    },

    // Keiner Umleitung folgen: ein 307/308 schickte den Begriff an eine andere Adresse.
    async searchMenu(query) {
      const body = MenuSearchBodySchema.safeParse({ query });
      if (!body.success) return { status: 'bad_request' };
      if (searchBlockedUntil !== null) {
        const left = searchBlockedUntil - now();
        if (left > 0) return { status: 'rate_limited', retryAfterSeconds: Math.ceil(left / 1000) };
        searchBlockedUntil = null;
      }
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/menu/search`,
        {
          method: 'POST',
          credentials: 'same-origin',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body.data),
        },
        timeoutMs,
        async (res): Promise<SearchMenuResult> => {
          if (res.status === 429) {
            return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
          }
          if (res.status !== 200) return { status: failureFor(res.status) };
          const answer = await readParsed(res, MenuSearchResponseSchema);
          return answer === undefined
            ? { status: 'error' }
            : { status: 'ok', suggestions: answer.suggestions };
        },
        undefined,
        transport,
      );
      if (result.status === 'rate_limited') {
        searchBlockedUntil = now() + result.retryAfterSeconds * 1000;
      }
      return result;
    },

    // Der Anfang einer Straße ist Teil einer Kundenadresse: nur im Body (ADR 0038), keiner Umleitung
    // folgen.
    async searchStreets(prefix, signal) {
      const body = StreetSearchBodySchema.safeParse({ prefix });
      if (!body.success) return { status: 'bad_request' };
      if (cancelled(signal)) return { status: 'aborted' };
      if (streetsBlockedUntil !== null) {
        const left = streetsBlockedUntil - now();
        if (left > 0) {
          // Nach einem Rücksprung der Geräteuhr läge das Ende weiter weg als die Frist des Servers:
          // dann gilt die Frist von jetzt an, damit die Suche nicht stundenlang ruht.
          if (left > streetsRetryAfterSeconds * 1000) {
            streetsBlockedUntil = now() + streetsRetryAfterSeconds * 1000;
          }
          return {
            status: 'rate_limited',
            retryAfterSeconds: Math.min(streetsRetryAfterSeconds, Math.ceil(left / 1000)),
          };
        }
        streetsBlockedUntil = null;
      }
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/streets/search`,
        {
          method: 'POST',
          credentials: 'same-origin',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body.data),
        },
        timeoutMs,
        async (res): Promise<SearchStreetsResult> => {
          if (res.status === 429) {
            return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
          }
          if (res.status !== 200) return { status: failureFor(res.status) };
          const answer = await readParsed(res, StreetSearchResponseSchema);
          return answer === undefined
            ? { status: 'error' }
            : { status: 'ok', suggestions: answer.suggestions };
        },
        signal,
        transport,
      );
      if (result.status === 'rate_limited') {
        streetsBlockedUntil = now() + result.retryAfterSeconds * 1000;
        streetsRetryAfterSeconds = result.retryAfterSeconds;
      }
      // Nach dem Abbruch zählt keine Antwort mehr, auch eine schon gelesene nicht.
      if (cancelled(signal)) return { status: 'aborted' };
      return result;
    },

    // Keiner Umleitung folgen: ein 307/308 schickte Body und Personendaten an eine andere Adresse.
    async createOrder(body) {
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/orders`,
        {
          method: 'POST',
          credentials: 'same-origin',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        timeoutMs,
        (res) => createOutcomeOf(res),
        undefined,
        transport,
      );
      // Transportfehler (Netz, Zeitlimit, Lesefehler): die Anfrage kann angekommen sein.
      return isTransportFailure(result) ? UNCLEAR : result;
    },

    getOrderDetail(id) {
      return timedRequest(
        fetchImpl,
        `${API_BASE}/orders/${encodeURIComponent(id)}`,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<GetOrderDetailResult> => {
          if (res.status === 404) return { status: 'not_found' };
          if (res.status !== 200) return { status: failureFor(res.status) };
          const order = await readParsed(res, OrderDetailSchema);
          return order === undefined ? { status: 'error' } : { status: 'ok', order };
        },
        undefined,
        transport,
      );
    },
  };
}

// Suche nach einem gemerkten Kunden. Die Rufnummer ist Personendatum: nur im Body (ADR 0038), keiner Umleitung
// folgen. Die Antwort trägt Name und Adresse und wird an der Grenze geprüft. Der Server führt für die Suche ein
// eigenes Budget, also hält sie ihre eigene Frist nach 429. Wie die Straßensuche lässt sie sich über `signal`
// abbrechen, wenn die Nummer sich ändert oder die Ansicht verschwindet.
function rememberedCustomerSearch(
  fetchImpl: typeof fetch,
  timeoutMs: number,
  now: () => number,
  transport: TransportSignal | undefined,
): (phone: string, signal?: AbortSignal) => Promise<SearchRememberedCustomerResult> {
  let blockedUntil: number | null = null;
  return async (phone, signal) => {
    const body = CustomerSearchBodySchema.safeParse({ phone });
    if (!body.success) return { status: 'bad_request' };
    if (cancelled(signal)) return { status: 'aborted' };
    if (blockedUntil !== null) {
      const left = blockedUntil - now();
      if (left > 0) return { status: 'rate_limited', retryAfterSeconds: Math.ceil(left / 1000) };
      blockedUntil = null;
    }
    const result = await timedRequest(
      fetchImpl,
      `${API_BASE}/customers/search`,
      {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body.data),
      },
      timeoutMs,
      async (res): Promise<SearchRememberedCustomerResult> => {
        if (res.status === 429) {
          return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
        }
        if (res.status !== 200) return { status: failureFor(res.status) };
        const answer = await readParsed(res, CustomerSearchResponseSchema);
        return answer === undefined
          ? { status: 'error' }
          : { status: 'ok', customer: answer.customer };
      },
      signal,
      transport,
    );
    if (result.status === 'rate_limited') {
      blockedUntil = now() + result.retryAfterSeconds * 1000;
    }
    // Nach dem Abbruch zählt keine Antwort mehr, auch eine schon gelesene nicht.
    if (cancelled(signal)) return { status: 'aborted' };
    return result;
  };
}

// Eine Funktion statt `signal?.aborted` direkt: der Abbruch kann während eines `await` kommen.
function cancelled(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

const UNCLEAR: CreateOrderOutcome = { status: 'unclear' };

function isTransportFailure(
  result: CreateOrderOutcome | TransportFailure,
): result is TransportFailure {
  return result.status === 'network' || result.status === 'timeout' || result.status === 'error';
}

async function createOutcomeOf(res: Response): Promise<CreateOrderOutcome> {
  if (res.status === 401) return { status: 'session_expired' };
  // Im Browser läuft ein anderer Betreiber-Zugriff als der angezeigte (ADR 0075), geprüft vor jeder Verarbeitung.
  if (isStaffAccessRefusal(res.status)) {
    return { status: 'rejected', error: 'forbidden', paths: [] };
  }
  // Nur ID und Nummer zählen: ein neuer Status darf eine angelegte Bestellung nie „unklar“ machen.
  if (res.status === 201) {
    const receipt = await readParsed(res, CreateOrderReceiptSchema);
    if (receipt === undefined) return UNCLEAR;
    return { status: 'created', orderId: receipt.order_id, orderNumber: receipt.order_number };
  }
  if (res.status === 409) {
    const result = await readParsed(res, CreateOrderResultSchema);
    if (result === undefined || result.ok) return UNCLEAR;
    return { status: 'rejected', error: result.error, paths: [] };
  }
  // 404 trägt bewusst keine Einzelheiten (fremd wie unbekannt). Ohne den Code des Servers ist es eine
  // allgemeine Ablehnung, kein „Artikel unbekannt“.
  if (res.status === 404) {
    const body = await readParsed(res, ErrorCodeResponseSchema);
    const error = body?.error === 'not_found' ? 'not_found' : 'unknown';
    return { status: 'rejected', error, paths: [] };
  }
  // Herkunft und Befugnis prüft der Server vor jeder Verarbeitung: sicher abgelehnt. Jedes andere 403 bleibt unklar.
  if (res.status === 403) {
    const error = (await readParsed(res, ErrorCodeResponseSchema))?.error;
    return error === 'forbidden_origin' || error === 'forbidden'
      ? { status: 'rejected', error, paths: [] }
      : UNCLEAR;
  }
  if (res.status === 400) {
    const result = await readParsed(res, InvalidInputResponseSchema);
    const issues = result?.issues ?? [];
    const paths = issues.map((issue) => issue.path);
    const formatPaths = issues
      .filter((issue) => issue.code === 'invalid_format')
      .map((issue) => issue.path);
    return formatPaths.length === 0
      ? { status: 'rejected', error: 'invalid_input', paths }
      : { status: 'rejected', error: 'invalid_input', paths, formatPaths };
  }
  return UNCLEAR;
}
