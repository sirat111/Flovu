import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateOrderBody, OrderQuoteDraft } from '@fluvo/schemas';
import { createTransportSignal, type TransportEvent } from '../connectivity/transport-signal';
import { createAuthApi } from './auth';
import { timedRequest } from './http';
import { createNewOrderApi } from './new-order';
import { createOrdersApi } from './orders';

// Jede Anfrage der App meldet dem Verbindungszustand, wie sie ausging: `answered`, sobald eine
// HTTP-Antwort unter 500 kam (auch 4xx), `server_error` bei 5xx (der Server ist gestört — wie ein
// Netzfehler ein Anlass zur Prüfung), `unreachable` bei Ablehnung von fetch (kein Netz) oder dem eigenen
// Zeitlimit. Bricht der Aufrufer selbst ab (ein neuerer Anfang der Straßensuche), wird nichts gemeldet —
// das sagt nichts über das Netz. Eine Anfrage, die gar nicht hinausgeht (Sperrfrist nach 429), meldet
// ebenfalls nichts. Die Uhr ist gefälscht (Fake-Timer).

function recorder(): {
  readonly signal: ReturnType<typeof createTransportSignal>;
  readonly events: TransportEvent[];
} {
  const signal = createTransportSignal();
  const events: TransportEvent[] = [];
  signal.subscribe((event) => events.push(event));
  return { signal, events };
}

// Testdouble für die globale fetch-Signatur; die Überladungen von `fetch` lassen sich ohne Cast nicht
// nachbilden.
function respondingFetch(status: number, body: unknown = {}): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
}

// Testdouble wie oben: fetch lehnt ab, ohne dass wir abgebrochen haben (kein Netz).
const rejectingFetch = (async () => {
  throw new TypeError('offline');
}) as typeof fetch;

// Hängt, bis das Signal der Anfrage abbricht. Testdouble wie oben.
function hangingFetch(): typeof fetch {
  return ((_input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError')),
      );
    })) as typeof fetch;
}

// Kopf sofort, der Körper hängt, bis das Signal der Anfrage abbricht (wie ein echter fetch-Körper).
// Testdouble wie oben.
function hangingBodyFetch(status: number): typeof fetch {
  return (async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        init?.signal?.addEventListener('abort', () =>
          controller.error(new DOMException('aborted', 'AbortError')),
        );
      },
    });
    return new Response(body, { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

const read = (res: Response) => res.status;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createTransportSignal', () => {
  it('reicht jede Meldung an alle Zuhörer weiter', () => {
    const signal = createTransportSignal();
    const first: TransportEvent[] = [];
    const second: TransportEvent[] = [];
    signal.subscribe((event) => first.push(event));
    signal.subscribe((event) => second.push(event));

    signal.report('unreachable');
    signal.report('answered');

    expect(first).toEqual(['unreachable', 'answered']);
    expect(second).toEqual(['unreachable', 'answered']);
  });

  it('reicht weiter, auch wenn ein Zuhörer wirft — an alle übrigen, ohne selbst zu werfen', () => {
    const signal = createTransportSignal();
    const after: TransportEvent[] = [];
    signal.subscribe(() => {
      throw new Error('Zuhörer kaputt');
    });
    signal.subscribe((event) => after.push(event));

    expect(() => signal.report('unreachable')).not.toThrow();
    expect(after).toEqual(['unreachable']);
  });

  it('meldet nach dem Abmelden nichts mehr', () => {
    const signal = createTransportSignal();
    const events: TransportEvent[] = [];
    const stop = signal.subscribe((event) => events.push(event));

    stop();
    signal.report('unreachable');

    expect(events).toEqual([]);
  });
});

describe('timedRequest: Meldung an den Verbindungszustand', () => {
  it('meldet eine Ablehnung von fetch als nicht erreichbar', async () => {
    const { signal, events } = recorder();

    await timedRequest(rejectingFetch, '/api/x', {}, 1_000, read, undefined, signal);

    expect(events).toEqual(['unreachable']);
  });

  it('meldet das eigene Zeitlimit als nicht erreichbar', async () => {
    const { signal, events } = recorder();

    const pending = timedRequest(hangingFetch(), '/api/x', {}, 1_000, read, undefined, signal);
    await vi.advanceTimersByTimeAsync(1_000);
    await pending;

    expect(events).toEqual(['unreachable']);
  });

  for (const status of [200, 400, 401, 404, 429, 499]) {
    it(`meldet eine Antwort ${status} als erreichbar`, async () => {
      const { signal, events } = recorder();

      await timedRequest(respondingFetch(status), '/api/x', {}, 1_000, read, undefined, signal);

      expect(events).toEqual(['answered']);
    });
  }

  for (const status of [500, 502, 503, 504]) {
    it(`meldet eine Antwort ${status} als Serverstörung`, async () => {
      const { signal, events } = recorder();

      const result = await timedRequest(
        respondingFetch(status),
        '/api/x',
        {},
        1_000,
        read,
        undefined,
        signal,
      );

      expect(events).toEqual(['server_error']);
      // Der Aufrufer bekommt die Antwort trotzdem wie bisher.
      expect(result).toBe(status);
    });
  }

  // Kopf kommt, der Körper hängt: das eigene Zeitlimit bricht das Lesen ab. Die Verbindung trägt dann
  // nicht — nach der Meldung der Antwort zusätzlich „nicht erreichbar“.
  for (const [status, first] of [
    [200, 'answered'],
    [503, 'server_error'],
  ] as const) {
    it(`meldet nach ${first} zusätzlich nicht erreichbar, wenn der Körper bis zum Zeitlimit hängt`, async () => {
      const { signal, events } = recorder();

      const pending = timedRequest(
        hangingBodyFetch(status),
        '/api/x',
        {},
        1_000,
        (res) => res.json(),
        undefined,
        signal,
      );
      await vi.advanceTimersByTimeAsync(1_000);

      expect(await pending).toEqual({ status: 'timeout' });
      expect(events).toEqual([first, 'unreachable']);
    });
  }

  it('meldet nicht zusätzlich nicht erreichbar, wenn der Aufrufer beim Lesen des Körpers abbricht', async () => {
    const { signal, events } = recorder();
    const cancel = new AbortController();

    const pending = timedRequest(
      hangingBodyFetch(200),
      '/api/x',
      {},
      1_000,
      (res) => res.json(),
      cancel.signal,
      signal,
    );
    await vi.advanceTimersByTimeAsync(0);
    cancel.abort();
    await pending;
    await vi.advanceTimersByTimeAsync(1_000);

    expect(events).toEqual(['answered']);
  });

  it('bricht nicht ab, wenn ein Zuhörer des Signals wirft — die Anfrage liefert ihr Ergebnis', async () => {
    const signal = createTransportSignal();
    signal.subscribe(() => {
      throw new Error('Zuhörer kaputt');
    });

    expect(
      await timedRequest(respondingFetch(200), '/api/x', {}, 1_000, read, undefined, signal),
    ).toBe(200);
    expect(
      await timedRequest(rejectingFetch, '/api/x', {}, 1_000, read, undefined, signal),
    ).toEqual({ status: 'network' });
  });

  it('meldet nichts, wenn der Aufrufer schon vor dem Senden abgebrochen hat', async () => {
    const { signal, events } = recorder();
    const cancel = new AbortController();
    cancel.abort();

    await timedRequest(hangingFetch(), '/api/x', {}, 1_000, read, cancel.signal, signal);

    expect(events).toEqual([]);
  });

  it('meldet nichts, wenn der Aufrufer während der Anfrage abbricht', async () => {
    const { signal, events } = recorder();
    const cancel = new AbortController();

    const pending = timedRequest(hangingFetch(), '/api/x', {}, 1_000, read, cancel.signal, signal);
    cancel.abort();
    await pending;
    await vi.advanceTimersByTimeAsync(1_000);

    expect(events).toEqual([]);
  });
});

const QUOTE: OrderQuoteDraft = { order_type: 'pickup', items: [] };

// Erfundene Bestellung; ihr Inhalt ist hier gleichgültig, das Testdouble antwortet fest.
const BODY: CreateOrderBody = {
  order_type: 'pickup',
  idempotency_key: '0e5e0e5e-0e5e-4e5e-8e5e-0000000000f1.1',
  items: [
    {
      item_id: '0f6f0f6f-0f6f-4f6f-8f6f-000000000023',
      variant_id: '0a7a0a7a-0a7a-4a7a-8a7a-000000002302',
      quantity: 1,
    },
  ],
  contact_name: 'Testkundin Netz (erfunden)',
  contact_phone: '+49 30 23125 901',
  note: '',
};

describe('Lesewege und Befehle melden über das hereingereichte Signal', () => {
  it('Anlegen ohne Netz meldet nicht erreichbar (der Ausgang bleibt unklar)', async () => {
    const { signal, events } = recorder();
    const api = createNewOrderApi(rejectingFetch, 1_000, Date.now, signal);

    const outcome = await api.createOrder(BODY);

    expect(outcome).toEqual({ status: 'unclear' });
    expect(events).toEqual(['unreachable']);
  });

  it('Anlegen mit 503 meldet eine Serverstörung', async () => {
    const { signal, events } = recorder();
    const api = createNewOrderApi(
      respondingFetch(503, { error: 'internal' }),
      1_000,
      Date.now,
      signal,
    );

    await api.createOrder(BODY);

    expect(events).toEqual(['server_error']);
  });

  it('Vorschau nach dem Zeitlimit meldet nicht erreichbar', async () => {
    const { signal, events } = recorder();
    const api = createNewOrderApi(hangingFetch(), 1_000, Date.now, signal);

    const pending = api.previewOrder(QUOTE);
    await vi.advanceTimersByTimeAsync(1_000);
    await pending;

    expect(events).toEqual(['unreachable']);
  });

  it('Vorschau in der Sperrfrist nach 429 schickt nichts und meldet nichts', async () => {
    const { signal, events } = recorder();
    const limited = (async () =>
      new Response('{}', { status: 429, headers: { 'retry-after': '30' } })) as typeof fetch;
    // Testdouble für die globale fetch-Signatur, siehe respondingFetch.
    const api = createNewOrderApi(limited, 1_000, () => 0, signal);

    await api.previewOrder(QUOTE);
    await api.previewOrder(QUOTE);

    expect(events).toEqual(['answered']);
  });

  it('Straßensuche, die ein neuerer Anfang abbricht, meldet nichts', async () => {
    const { signal, events } = recorder();
    const api = createNewOrderApi(hangingFetch(), 1_000, Date.now, signal);
    const cancel = new AbortController();

    const pending = api.searchStreets('Lin', cancel.signal);
    cancel.abort();
    expect(await pending).toEqual({ status: 'aborted' });
    await vi.advanceTimersByTimeAsync(1_000);

    expect(events).toEqual([]);
  });

  it('Liste der Übersicht ohne Netz meldet nicht erreichbar', async () => {
    const { signal, events } = recorder();
    const api = createOrdersApi(rejectingFetch, 1_000, signal);

    await api.listOrders('open');

    expect(events).toEqual(['unreachable']);
  });

  it('Sitzungsabfrage ohne Netz meldet nicht erreichbar', async () => {
    const { signal, events } = recorder();
    const api = createAuthApi(rejectingFetch, 1_000, signal);

    await api.getSession();

    expect(events).toEqual(['unreachable']);
  });
});
