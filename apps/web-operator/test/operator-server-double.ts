// Testhelfer: ersetzt `fetch` durch einen Nachbau der drei Betreiber-Wege (ADR 0071 Punkt 2). Jede Anfrage wird
// mitgeschrieben; die Antworten stellt der Test je Weg ein. Kein Netz, keine echte Sitzung.
import { OperatorCustomersResponseSchema } from '@fluvo/schemas/operator-customers';
import { vi } from 'vitest';

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  // Abfrageteil der Adresse samt Fragezeichen, sonst leer.
  readonly search: string;
  readonly headers: Headers;
  readonly body: string | undefined;
  readonly credentials: RequestCredentials | undefined;
  readonly signal: AbortSignal | undefined;
}

// Was ein Weg liefert: ein Statuscode (mit passendem Body), ein Netzfehler, ein unerwarteter Wurf von `fetch`, eine
// Antwort mit frei gewähltem Body oder eine Antwort, die erst auf Zuruf kommt. Wie das echte `fetch` bricht jede
// Anfrage ab, sobald ihr Signal abbricht, und wirft dann dessen Grund.
export type Reply = number | 'network-error' | 'crash' | RawReply | Deferred;

export interface RawReply {
  readonly kind: 'raw';
  readonly status: number;
  readonly body: string;
}

export function rawReply(status: number, body: string): RawReply {
  return { kind: 'raw', status, body };
}

type Settled = Exclude<Reply, Deferred>;

export interface Deferred {
  readonly kind: 'deferred';
  readonly promise: Promise<Settled>;
  readonly resolve: (reply: Settled) => void;
}

export function deferred(): Deferred {
  let resolve: (reply: Settled) => void = () => undefined;
  const promise = new Promise<Settled>((r) => {
    resolve = r;
  });
  return { kind: 'deferred', promise, resolve };
}

export interface OperatorServerDouble {
  readonly requests: RecordedRequest[];
  // Antwort auf `GET /api/operator/session`; der Test stellt sie um, etwa nach dem Ablauf der Sitzung.
  session: Reply;
  signIn: Reply;
  signOut: Reply;
  // Antworten weiterer GET-Wege je Pfad, etwa der Bereiche; ein Test überschreibt sie hier. Ein Pfad ohne Eintrag
  // antwortet 404. Ein Eintrag mit Abfrageteil (`/pfad?on=…`) geht dem ohne vor.
  readonly gets: Map<string, Reply>;
  // Dasselbe für weitere POST-Wege.
  readonly posts: Map<string, Reply>;
  readonly to: (method: string, path: string) => RecordedRequest[];
}

export const SESSION_PATH = '/api/operator/session';
export const SIGN_OUT_PATH = '/api/operator/session/end';

function bodyFor(status: number, path: string, method: string): string | null {
  if (status === 204) return null;
  if (status === 200 && method === 'GET' && path === SESSION_PATH) {
    return JSON.stringify({ signed_in: true });
  }
  const error =
    status === 401
      ? path === SESSION_PATH && method === 'POST'
        ? 'sign_in_failed'
        : 'unauthorized'
      : status === 400
        ? 'bad_request'
        : status === 403
          ? 'forbidden_origin'
          : status === 429
            ? 'too_many_requests'
            : 'internal_error';
  return JSON.stringify({ error });
}

function toResponse(reply: number, path: string, method: string): Response {
  const body = bodyFor(reply, path, method);
  return new Response(body, {
    status: reply,
    headers: body === null ? {} : { 'Content-Type': 'application/json' },
  });
}

function untilAborted(signal: AbortSignal | undefined): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    if (signal === undefined) return;
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

async function bodyOf(input: RequestInfo | URL, init?: RequestInit): Promise<string | undefined> {
  if (init?.body !== undefined && init.body !== null) {
    if (typeof init.body !== 'string') throw new Error('Body ist kein Text');
    return init.body;
  }
  if (input instanceof Request) {
    const text = await input.text();
    return text === '' ? undefined : text;
  }
  return undefined;
}

// Wie der echte Server kennt der Nachbau die Kundenliste; ohne Vorgabe eines Tests ist sie leer. Gebaut aus dem
// Schema der echten Antwort, damit beide nicht auseinanderlaufen.
const CUSTOMERS_PATH = '/api/operator/customers';
const NO_CUSTOMERS = rawReply(
  200,
  JSON.stringify(OperatorCustomersResponseSchema.parse({ customers: [] })),
);

export function stubOperatorServer(
  initial: { session?: Reply; signIn?: Reply; signOut?: Reply } = {},
): OperatorServerDouble {
  const requests: RecordedRequest[] = [];
  const double: OperatorServerDouble = {
    requests,
    session: initial.session ?? 401,
    signIn: initial.signIn ?? 204,
    signOut: initial.signOut ?? 204,
    gets: new Map<string, Reply>([[CUSTOMERS_PATH, NO_CUSTOMERS]]),
    posts: new Map<string, Reply>(),
    to: (method, path) => requests.filter((r) => r.method === method && r.path === path),
  };

  const fetchDouble = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(urlOf(input), window.location.href);
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}));
    const credentials =
      init?.credentials ?? (input instanceof Request ? input.credentials : undefined);
    const signal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined) ?? undefined;
    const body = await bodyOf(input, init);
    requests.push({
      method,
      path: url.pathname,
      search: url.search,
      headers,
      body,
      credentials,
      signal,
    });

    let reply: Reply;
    if (url.pathname === SESSION_PATH && method === 'GET') reply = double.session;
    else if (url.pathname === SESSION_PATH && method === 'POST') reply = double.signIn;
    else if (url.pathname === SIGN_OUT_PATH && method === 'POST') reply = double.signOut;
    else if (method === 'GET') {
      reply = double.gets.get(url.pathname + url.search) ?? double.gets.get(url.pathname) ?? 404;
    } else reply = (method === 'POST' ? double.posts.get(url.pathname) : undefined) ?? 404;

    const aborted = untilAborted(signal);
    // Ohne Abbruch bleibt `aborted` für immer offen; der Fänger verhindert nur die Meldung „unbehandelt“, gewertet
    // wird der Abbruch unten über `signal.aborted`.
    void aborted.catch(() => undefined);
    const settled: Settled =
      typeof reply === 'object' && reply.kind === 'deferred'
        ? await Promise.race([reply.promise, aborted])
        : reply;
    if (signal?.aborted) throw signal.reason;
    if (settled === 'network-error') throw new TypeError('Failed to fetch');
    if (settled === 'crash') throw new Error('unexpected failure inside fetch');
    if (typeof settled === 'object') {
      return new Response(settled.body, {
        status: settled.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return toResponse(settled, url.pathname, method);
  };

  vi.stubGlobal('fetch', vi.fn(fetchDouble));
  return double;
}
