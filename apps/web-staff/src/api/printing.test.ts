import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderPrintCopiesResponse, PrintingStatusResponse } from '@fluvo/schemas';
import {
  installClientErrorReporter,
  type ClientErrorReporter,
} from '../error-report/client-error-report';
import { createPrintingApi } from './printing';

// Lesewege des Druckzustands: `GET /api/printing/status` und `GET /api/orders/:id/print-copies`, same-origin mit
// Zeitlimit, die 200-Antwort an der Grenze mit dem Schema des Servers geprüft, je Status ein typisiertes Ergebnis,
// nichts geworfen. Eine fremde Form einer 200-Antwort ist ein Schema-Bruch und wird gemeldet. In der Adresse steht
// nur die Bestell-ID. Erfundene Testdaten.

const ORDER_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000871';

const STATUS: PrintingStatusResponse = {
  printer: { state: 'fault', cause: 'paper_out', since: '2026-10-06T16:02:00.000Z' },
  waiting: [
    {
      order_id: ORDER_ID,
      order_number: '0871',
      copy_label: 'station',
      cause: 'paper_out',
      waiting_since: '2026-10-06T16:03:00.000Z',
    },
  ],
  waiting_more: 0,
  checked_at: '2026-10-06T16:05:00.000Z',
};

const COPIES: OrderPrintCopiesResponse = {
  copies: [
    { copy_label: 'station', state: { state: 'printed', at: '2026-10-06T16:04:00.000Z' } },
    { copy_label: 'fahrer_kunde', state: { state: 'not_printed', reason: 'paper_out' } },
  ],
};

// Eine selbst gebaute Response hat keine Adresse; fetch setzt sie auf die absolute Adresse der Anfrage.
function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>((input) => {
    const res = new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
    Object.defineProperty(res, 'url', { value: `http://localhost:5173${String(input)}` });
    return Promise.resolve(res);
  });
}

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

const rejecting = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));

let report: ReturnType<typeof vi.fn<ClientErrorReporter['report']>>;

beforeEach(() => {
  report = vi.fn<ClientErrorReporter['report']>();
  installClientErrorReporter({ report });
});

afterEach(() => {
  installClientErrorReporter(null);
  vi.restoreAllMocks();
});

describe('getPrintingStatus', () => {
  it('liest den Druckzustand same-origin per GET und gibt ihn geprüft zurück', async () => {
    const fetchImpl = reply(200, STATUS);

    expect(await createPrintingApi(fetchImpl, 1000).getPrintingStatus()).toEqual({
      status: 'ok',
      printing: STATUS,
    });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/printing/status');
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.credentials).toBe('same-origin');
  });

  it('nennt eine abgelaufene Sitzung (401)', async () => {
    expect(await createPrintingApi(reply(401, {}), 1000).getPrintingStatus()).toEqual({
      status: 'session_expired',
    });
  });

  it.each([[403], [500], [503]])('macht aus %i einen Fehler', async (status) => {
    expect(await createPrintingApi(reply(status, {}), 1000).getPrintingStatus()).toEqual({
      status: 'error',
    });
  });

  it('nennt eine Ablehnung von fetch ohne eigenen Abbruch „network“', async () => {
    expect(await createPrintingApi(rejecting, 1000).getPrintingStatus()).toEqual({
      status: 'network',
    });
  });

  it('bricht nach dem Zeitlimit mit „timeout“ ab', async () => {
    expect(await createPrintingApi(hanging(), 5).getPrintingStatus()).toEqual({
      status: 'timeout',
    });
  });

  it('meldet eine 200-Antwort mit fremder Form als Schema-Bruch und gibt „error“', async () => {
    const odd = { ...STATUS, printer: { state: 'smoking' } };

    expect(await createPrintingApi(reply(200, odd), 1000).getPrintingStatus()).toEqual({
      status: 'error',
    });

    expect(report).toHaveBeenCalledWith(
      'client.schema_mismatch',
      expect.objectContaining({ route: '/api/printing/status' }),
    );
  });

  it('meldet bei einer Fehlerantwort keinen Schema-Bruch', async () => {
    expect(await createPrintingApi(reply(500, 'kaputt'), 1000).getPrintingStatus()).toEqual({
      status: 'error',
    });

    expect(report).not.toHaveBeenCalled();
  });
});

describe('getOrderPrintCopies', () => {
  it('liest die Exemplare der Bestellung same-origin per GET und gibt sie geprüft zurück', async () => {
    const fetchImpl = reply(200, COPIES);

    expect(await createPrintingApi(fetchImpl, 1000).getOrderPrintCopies(ORDER_ID)).toEqual({
      status: 'ok',
      copies: COPIES.copies,
    });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/orders/${ORDER_ID}/print-copies`);
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.credentials).toBe('same-origin');
  });

  it('setzt nur die kodierte ID in den Pfad', async () => {
    const fetchImpl = reply(200, COPIES);

    await createPrintingApi(fetchImpl, 1000).getOrderPrintCopies('a/b');

    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/orders/a%2Fb/print-copies');
  });

  it('nennt eine fremde oder unbekannte Bestellung (404) „not_found“', async () => {
    expect(await createPrintingApi(reply(404, {}), 1000).getOrderPrintCopies(ORDER_ID)).toEqual({
      status: 'not_found',
    });
  });

  it('nennt eine abgelaufene Sitzung (401)', async () => {
    expect(await createPrintingApi(reply(401, {}), 1000).getOrderPrintCopies(ORDER_ID)).toEqual({
      status: 'session_expired',
    });
  });

  it('macht aus 500 einen Fehler', async () => {
    expect(await createPrintingApi(reply(500, {}), 1000).getOrderPrintCopies(ORDER_ID)).toEqual({
      status: 'error',
    });
  });

  it('nennt Netzausfall und Zeitlimit getrennt', async () => {
    expect(await createPrintingApi(rejecting, 1000).getOrderPrintCopies(ORDER_ID)).toEqual({
      status: 'network',
    });
    expect(await createPrintingApi(hanging(), 5).getOrderPrintCopies(ORDER_ID)).toEqual({
      status: 'timeout',
    });
  });

  it('meldet eine 200-Antwort mit fremder Form als Schema-Bruch mit dem Routen-Muster, nie mit der ID', async () => {
    const odd = { copies: [{ copy_label: 'station', state: { state: 'burnt' } }] };

    expect(await createPrintingApi(reply(200, odd), 1000).getOrderPrintCopies(ORDER_ID)).toEqual({
      status: 'error',
    });

    expect(report).toHaveBeenCalledWith(
      'client.schema_mismatch',
      expect.objectContaining({ route: '/api/orders/:id/print-copies' }),
    );
    expect(JSON.stringify(report.mock.calls)).not.toContain(ORDER_ID);
  });
});
