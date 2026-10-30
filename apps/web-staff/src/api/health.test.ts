import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHealthApi, HEALTH_TIMEOUT_MS } from './health';

// Prüfung der Erreichbarkeit über `GET /api/health` (ohne Anmeldung, `no-store` am Server).
// Erreichbar ist der Server, wenn der Health-Endpunkt mit 200 und JSON `{ ok: true }` antwortet. Eine
// gebremste Prüfung bekommt vom Server das gemerkte Ergebnis, nie 429; ein 429 stammt deshalb von einem
// fremden Vermittler und sagt nichts über fluvo. Ein 5xx heißt „gestört“ (`server_error`): erreichbar, aber nicht
// arbeitsfähig, für die Annahme wie offline. Ein WLAN-Anmeldeportal (Captive Portal) antwortet oft mit 200
// und HTML oder mit einer Umleitung — das ist kein Netz zu fluvo. Umleitungen werden nicht verfolgt
// (`redirect: 'error'`), Anmeldedaten nicht mitgeschickt (`credentials: 'omit'`). Nicht erreichbar sind
// deshalb: 200 mit anderem Körper, 3xx, 4xx (auch 429), eine Ablehnung von fetch (kein Netz) und das eigene
// Zeitlimit (~4 s). Für den allgemeinen Transport gilt
// dagegen jede HTTP-Antwort als Antwort (transport-report.test.ts). Geworfen wird nichts. Die Uhr ist
// gefälscht (Fake-Timer).

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function stubFetch(responder: () => Promise<Response> | Response): {
  readonly fetchImpl: typeof fetch;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  // Testdouble für die globale fetch-Signatur; die Überladungen von `fetch` lassen sich ohne Cast
  // nicht nachbilden.
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), init });
    return responder();
  }) as typeof fetch;
  return { fetchImpl, calls };
}

// Testdouble wie oben: fetch lehnt ab, ohne dass wir abgebrochen haben (kein Netz).
const rejectingFetch = (async () => {
  throw new TypeError('offline');
}) as typeof fetch;

// Hängt, bis unser AbortController abbricht. Testdouble wie oben.
function hangingFetch(): typeof fetch {
  return ((_input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError')),
      );
    })) as typeof fetch;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createHealthApi: Anfrage', () => {
  it('fragt GET /api/health ohne Zwischenspeicher und ohne Anmeldedaten', async () => {
    const { fetchImpl, calls } = stubFetch(() => new Response('{"ok":true}', { status: 200 }));

    await createHealthApi(fetchImpl).check();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/health');
    expect(calls[0]?.init?.method ?? 'GET').toBe('GET');
    expect(calls[0]?.init?.cache).toBe('no-store');
    expect(calls[0]?.init?.body ?? null).toBeNull();
    expect(calls[0]?.init?.redirect).toBe('error');
    expect(calls[0]?.init?.credentials).toBe('omit');
  });

  it('hat ein Zeitlimit von etwa vier Sekunden', () => {
    expect(HEALTH_TIMEOUT_MS).toBeGreaterThanOrEqual(3_000);
    expect(HEALTH_TIMEOUT_MS).toBeLessThanOrEqual(5_000);
  });
});

describe('createHealthApi: Ergebnis', () => {
  function json(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }

  it('zählt 200 mit `{ ok: true }` als erreichbar', async () => {
    const { fetchImpl } = stubFetch(() => json(200, { ok: true }));

    expect(await createHealthApi(fetchImpl).check()).toEqual({ status: 'reachable' });
  });

  for (const status of [500, 502, 503, 504]) {
    it(`zählt ${status} als gestört (Netz steht, Server nicht arbeitsfähig)`, async () => {
      const { fetchImpl } = stubFetch(() => new Response('gestört', { status }));

      expect(await createHealthApi(fetchImpl).check()).toEqual({ status: 'server_error' });
    });
  }

  it('zählt 503 mit `{ ok: false }` (Datenbank des Servers gestört) als gestört', async () => {
    const { fetchImpl } = stubFetch(() => json(503, { ok: false }));

    expect(await createHealthApi(fetchImpl).check()).toEqual({ status: 'server_error' });
  });

  it('zählt 200 mit `{ ok: false }` nicht als erreichbar', async () => {
    const { fetchImpl } = stubFetch(() => json(200, { ok: false }));

    expect(await createHealthApi(fetchImpl).check()).toEqual({ status: 'unreachable' });
  });

  it('zählt 200 mit HTML (Anmeldeportal) als nicht erreichbar', async () => {
    const { fetchImpl } = stubFetch(
      () =>
        new Response('<!doctype html><title>WLAN-Anmeldung (erfunden)</title>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    );

    expect(await createHealthApi(fetchImpl).check()).toEqual({ status: 'unreachable' });
  });

  it('zählt 200 mit anderem JSON als nicht erreichbar', async () => {
    for (const body of [{ ok: false }, {}, { ok: 'true' }, [true]]) {
      const { fetchImpl } = stubFetch(() => json(200, body));

      expect(await createHealthApi(fetchImpl).check(), JSON.stringify(body)).toEqual({
        status: 'unreachable',
      });
    }
  });

  it('zählt 200 mit kaputtem Körper als nicht erreichbar', async () => {
    const { fetchImpl } = stubFetch(() => new Response('{"ok":tr', { status: 200 }));

    expect(await createHealthApi(fetchImpl).check()).toEqual({ status: 'unreachable' });
  });

  for (const status of [301, 302, 307, 308]) {
    it(`zählt eine Umleitung ${status} als nicht erreichbar`, async () => {
      const { fetchImpl } = stubFetch(
        () => new Response(null, { status, headers: { location: 'http://portal.invalid/' } }),
      );

      expect(await createHealthApi(fetchImpl).check()).toEqual({ status: 'unreachable' });
    });
  }

  it('zählt 429 als nicht erreichbar — der Health-Endpunkt bremst nie mit 429, das kommt von fremd', async () => {
    const { fetchImpl } = stubFetch(() => json(429, { ok: true }));

    expect(await createHealthApi(fetchImpl).check()).toEqual({ status: 'unreachable' });
  });

  for (const status of [400, 401, 403, 404]) {
    it(`zählt ${status} als nicht erreichbar (kein fluvo-Health-Endpunkt)`, async () => {
      const { fetchImpl } = stubFetch(() => json(status, { ok: true }));

      expect(await createHealthApi(fetchImpl).check()).toEqual({ status: 'unreachable' });
    });
  }

  it('ist ohne Netz nicht erreichbar und wirft nicht', async () => {
    expect(await createHealthApi(rejectingFetch).check()).toEqual({ status: 'unreachable' });
  });

  it('ist nach dem Zeitlimit nicht erreichbar — nicht früher', async () => {
    let result: unknown = 'offen';
    const pending = createHealthApi(hangingFetch(), 4_000)
      .check()
      .then((value) => {
        result = value;
      });

    await vi.advanceTimersByTimeAsync(3_999);
    expect(result).toBe('offen');

    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(result).toEqual({ status: 'unreachable' });
  });

  it('nutzt ohne Angabe das eigene Zeitlimit', async () => {
    let result: unknown = 'offen';
    const pending = createHealthApi(hangingFetch())
      .check()
      .then((value) => {
        result = value;
      });

    await vi.advanceTimersByTimeAsync(HEALTH_TIMEOUT_MS);
    await pending;
    expect(result).toEqual({ status: 'unreachable' });
  });
});
