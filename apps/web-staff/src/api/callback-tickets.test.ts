import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listOf, ticket, ticketId } from '../callbacks/callback.test-support';
import {
  installClientErrorReporter,
  type ClientErrorReporter,
} from '../error-report/client-error-report';
import { createCallbackTicketsApi } from './callback-tickets';

// `GET /api/callback-tickets` und `POST /api/callback-tickets/:id/resolve`: same-origin mit Zeitlimit, die Antwort mit
// dem Schema des Servers geprüft, je Ausgang ein typisiertes Ergebnis, nichts geworfen. In der Adresse steht nur die
// Kennung des Zettels, nie Nummer oder Name. Erfundene Testdaten.

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>((input) => {
    const res = new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
    Object.defineProperty(res, 'url', { value: `http://localhost:5173${String(input)}` });
    return Promise.resolve(res);
  });
}

const rejecting = () => vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));

function hanging() {
  return vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      }),
  );
}

let report: ReturnType<typeof vi.fn<ClientErrorReporter['report']>>;

beforeEach(() => {
  report = vi.fn<ClientErrorReporter['report']>();
  installClientErrorReporter({ report });
});

afterEach(() => {
  installClientErrorReporter(null);
  vi.restoreAllMocks();
});

describe('getCallbackTickets', () => {
  it('liest die Zettel same-origin per GET und gibt sie geprüft zurück', async () => {
    const list = listOf([ticket(1)]);
    const fetchImpl = reply(200, list);

    expect(await createCallbackTicketsApi(fetchImpl, 1000).getCallbackTickets()).toEqual({
      status: 'ok',
      list,
    });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/callback-tickets');
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
  });

  it.each([
    [401, 'session_expired'],
    [429, 'error'],
    [500, 'error'],
  ] as const)('nennt den Ausgang bei %i', async (status, expected) => {
    const api = createCallbackTicketsApi(reply(status, { error: 'x' }), 1000);
    expect(await api.getCallbackTickets()).toEqual({ status: expected });
    expect(report).not.toHaveBeenCalled();
  });

  it('nimmt eine 200-Antwort in fremder Form nicht an und meldet den Schema-Bruch', async () => {
    const api = createCallbackTicketsApi(reply(200, { open: [] }), 1000);
    expect(await api.getCallbackTickets()).toEqual({ status: 'error' });
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0]).toBe('client.schema_mismatch');
    expect(report.mock.calls[0]?.[1]).toMatchObject({ route: '/api/callback-tickets' });
  });

  it('unterscheidet kein Netz und Zeitlimit', async () => {
    expect(await createCallbackTicketsApi(rejecting(), 1000).getCallbackTickets()).toEqual({
      status: 'network',
    });
    expect(await createCallbackTicketsApi(hanging(), 5).getCallbackTickets()).toEqual({
      status: 'timeout',
    });
  });
});

describe('resolveCallbackTicket', () => {
  it('schickt einen leeren Body per POST an den Zettel, auch noch beim Verlassen der Seite', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });

    expect(
      await createCallbackTicketsApi(fetchImpl, 1000).resolveCallbackTicket(ticketId(1)),
    ).toEqual({ status: 'ok', changed: true });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/callback-tickets/${ticketId(1)}/resolve`);
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe('{}');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.keepalive).toBe(true);
  });

  it('meldet „schon erledigt“ als Erfolg ohne Änderung', async () => {
    const api = createCallbackTicketsApi(reply(200, { ok: true, changed: false }), 1000);
    expect(await api.resolveCallbackTicket(ticketId(1))).toEqual({ status: 'ok', changed: false });
  });

  it.each([
    [401, 'session_expired'],
    [404, 'not_found'],
    [400, 'rejected'],
    [403, 'rejected'],
    // Ab hier ist offen, ob der Zettel erledigt ist.
    [500, 'unclear'],
    [503, 'unclear'],
  ] as const)('nennt den Ausgang bei %i', async (status, expected) => {
    const api = createCallbackTicketsApi(reply(status, { error: 'x' }), 1000);
    expect(await api.resolveCallbackTicket(ticketId(1))).toEqual({ status: expected });
  });

  it('behauptet ohne sichere Antwort keinen Ausgang', async () => {
    for (const [fetchImpl, timeoutMs] of [
      [rejecting(), 1000],
      [reply(200, { ok: true }), 1000],
      [hanging(), 5],
    ] as const) {
      const api = createCallbackTicketsApi(fetchImpl, timeoutMs);
      expect(await api.resolveCallbackTicket(ticketId(1))).toEqual({ status: 'unclear' });
    }
  });
});
