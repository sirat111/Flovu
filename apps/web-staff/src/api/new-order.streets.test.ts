import { describe, expect, it, vi } from 'vitest';
import { StreetSearchResponseSchema, type StreetSearchResponse } from '@fluvo/schemas';
import { createNewOrderApi } from './new-order';

// Straßenvorschläge der Lieferadresse (`POST /api/streets/search`, ADR 0038): der Anfang der Straße ist
// Teil einer Kundenadresse und steht nur im JSON-Body `{ prefix }`, nie in Adresse oder Query;
// same-origin, keiner Umleitung folgen, mit Zeitlimit. Der Anfang wird vor dem Senden mit dem Schema der
// Route geprüft; ein ungültiger geht nicht hinaus. Die 200-Antwort wird an der Grenze mit
// `StreetSearchResponseSchema` geprüft. Der Aufrufer kann eine Anfrage über ein `AbortSignal` abbrechen;
// das ist weder Netz- noch Zeitfehler. Bremst der Server (429), hält das API-Objekt eine eigene Frist —
// getrennt von Artikelsuche und Vorschau. Nichts wird geworfen, nichts geht in die Konsole. Erfundene
// Testdaten.

const PLACE_ALTDORF = '0d2d0d2d-0d2d-4d2d-8d2d-000000000001';
const PREFIX = 'Lin';

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function stubFetch(responder: (url: string) => Promise<Response> | Response): {
  readonly fetchImpl: typeof fetch;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    calls.push({ url: String(input), init });
    return responder(String(input));
  });
  return { fetchImpl, calls };
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

// Eine fetch-Ablehnung ohne unseren Abbruch (offline).
const rejectingFetch = vi.fn<typeof fetch>(async () => {
  throw new TypeError('offline');
});

// Hängt, bis ein Abbruch das Signal der Anfrage auslöst; merkt sich die Signale.
function hangingFetch(): { readonly fetchImpl: typeof fetch; readonly signals: AbortSignal[] } {
  const signals: AbortSignal[] = [];
  const fetchImpl = vi.fn<typeof fetch>(
    (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal === undefined || signal === null) return;
        signals.push(signal);
        if (signal.aborted) {
          reject(new DOMException('aborted', 'AbortError'));
          return;
        }
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
  );
  return { fetchImpl, signals };
}

const ANSWER: StreetSearchResponse = StreetSearchResponseSchema.parse({
  suggestions: [
    {
      street: 'Linienweg (erfunden)',
      city: 'Teststadt (erfunden)',
      district: 'Altdorf (erfunden)',
      postal_code: '99911',
      zone_id: PLACE_ALTDORF,
    },
    {
      street: 'Lindenhof (erfunden)',
      city: 'Teststadt (erfunden)',
      district: null,
      postal_code: '99912',
      zone_id: null,
    },
  ],
});

function clock(start: number): { readonly now: () => number; advance(ms: number): void } {
  let time = start;
  return {
    now: () => time,
    advance(ms) {
      time += ms;
    },
  };
}

describe('new-order API: searchStreets', () => {
  it('schickt nur den Anfang als JSON-Body per POST an /api/streets/search, ohne Umleitung zu folgen', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, ANSWER));
    const api = createNewOrderApi(fetchImpl);

    await api.searchStreets(PREFIX);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/streets/search');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(calls[0]?.init?.redirect).toBe('error');
    expect(new Headers(calls[0]?.init?.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ prefix: PREFIX });
  });

  it('setzt den Anfang nie in die Adresse', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, ANSWER));
    const api = createNewOrderApi(fetchImpl);

    await api.searchStreets('Lindenh');

    expect(calls[0]?.url).not.toContain('Lindenh');
    expect(calls[0]?.url).not.toContain('?');
  });

  it('schickt den Anfang ohne Rand-Leerraum', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, ANSWER));
    const api = createNewOrderApi(fetchImpl);

    await api.searchStreets('  Lin ');

    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ prefix: 'Lin' });
  });

  it('schickt einen Anfang mit unsichtbarem Zeichen oder Überlänge nicht hinaus', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, ANSWER));
    const api = createNewOrderApi(fetchImpl);

    expect(await api.searchStreets('Lin\n')).toEqual({ status: 'bad_request' });
    expect(await api.searchStreets('Li​n')).toEqual({ status: 'bad_request' });
    expect(await api.searchStreets('x'.repeat(201))).toEqual({ status: 'bad_request' });
    expect(calls).toHaveLength(0);
  });

  it('reicht gültige Vorschläge unverändert durch, auch solche ohne eindeutigen Ort', async () => {
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, ANSWER)).fetchImpl);

    expect(await api.searchStreets(PREFIX)).toEqual({
      status: 'ok',
      suggestions: ANSWER.suggestions,
    });
  });

  it('reicht eine leere Liste als Erfolg durch', async () => {
    const api = createNewOrderApi(
      stubFetch(() => jsonResponse(200, { suggestions: [] })).fetchImpl,
    );

    expect(await api.searchStreets('Zz')).toEqual({ status: 'ok', suggestions: [] });
  });

  it('macht aus einer Antwort, die ihr Schema verletzt, `error`', async () => {
    const wrongType = {
      suggestions: [{ ...ANSWER.suggestions[0], street: 7 }],
    };
    const noPlace = {
      suggestions: [
        { street: 'Linienweg (erfunden)', city: null, district: null, postal_code: '99911' },
      ],
    };
    const wrongTypeApi = createNewOrderApi(stubFetch(() => jsonResponse(200, wrongType)).fetchImpl);
    const noPlaceApi = createNewOrderApi(stubFetch(() => jsonResponse(200, noPlace)).fetchImpl);

    expect(await wrongTypeApi.searchStreets(PREFIX)).toEqual({ status: 'error' });
    expect(await noPlaceApi.searchStreets(PREFIX)).toEqual({ status: 'error' });
  });

  it('überliest ein Feld, das diese Fassung nicht kennt, und reicht es nicht weiter', async () => {
    const extra = {
      suggestions: ANSWER.suggestions.map((suggestion) => ({ ...suggestion, house_number: '7a' })),
    };
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, extra)).fetchImpl);

    expect(await api.searchStreets(PREFIX)).toEqual({
      status: 'ok',
      suggestions: ANSWER.suggestions,
    });
  });

  it('nimmt Vorschläge in der alten Form (mit `place_id`) nicht an und meldet `error`', async () => {
    const old = {
      suggestions: [
        {
          street: 'Linienweg (erfunden)',
          city: null,
          district: null,
          postal_code: '99911',
          place_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
        },
      ],
    };
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, old)).fetchImpl);

    await expect(api.searchStreets('Lin')).resolves.toMatchObject({ status: 'error' });
  });

  it('nimmt nur 200 als Erfolg', async () => {
    const api = createNewOrderApi(stubFetch(() => jsonResponse(201, ANSWER)).fetchImpl);

    expect(await api.searchStreets(PREFIX)).toEqual({ status: 'error' });
  });

  it('meldet 400 als `bad_request`, 401 als abgelaufene Sitzung und 500 als `error`', async () => {
    const bad = createNewOrderApi(stubFetch(() => jsonResponse(400, { error: 'x' })).fetchImpl);
    const expired = createNewOrderApi(stubFetch(() => jsonResponse(401, { error: 'x' })).fetchImpl);
    const broken = createNewOrderApi(stubFetch(() => jsonResponse(500, { error: 'x' })).fetchImpl);

    expect(await bad.searchStreets(PREFIX)).toEqual({ status: 'bad_request' });
    expect(await expired.searchStreets(PREFIX)).toEqual({ status: 'session_expired' });
    expect(await broken.searchStreets(PREFIX)).toEqual({ status: 'error' });
  });

  it('meldet eine fetch-Ablehnung als `network` und das Zeitlimit als `timeout`', async () => {
    expect(await createNewOrderApi(rejectingFetch).searchStreets(PREFIX)).toEqual({
      status: 'network',
    });
    expect(await createNewOrderApi(hangingFetch().fetchImpl, 5).searchStreets(PREFIX)).toEqual({
      status: 'timeout',
    });
  });

  it('meldet 429 als `rate_limited` mit der Wartezeit aus Retry-After', async () => {
    const api = createNewOrderApi(
      stubFetch(() => jsonResponse(429, { error: 'too_many_requests' }, { 'retry-after': '12' }))
        .fetchImpl,
    );

    expect(await api.searchStreets(PREFIX)).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 12,
    });
  });

  it('schreibt nichts in die Konsole, auch nicht bei Fehlern', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    try {
      await createNewOrderApi(rejectingFetch).searchStreets('Lindenh');
      await createNewOrderApi(stubFetch(() => jsonResponse(500, {})).fetchImpl).searchStreets(
        'Lindenh',
      );
      await createNewOrderApi(
        stubFetch(() => jsonResponse(200, { suggestions: 'kaputt' })).fetchImpl,
      ).searchStreets('Lindenh');

      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe('new-order API: Abbruch der Straßensuche durch den Aufrufer', () => {
  it('bricht die laufende Anfrage ab und meldet `aborted`, weder Netz noch Zeitlimit', async () => {
    const hanging = hangingFetch();
    const api = createNewOrderApi(hanging.fetchImpl, 60_000);
    const controller = new AbortController();

    const pending = api.searchStreets(PREFIX, controller.signal);
    // Erst abbrechen, wenn die Anfrage wirklich unterwegs ist.
    await vi.waitFor(() => expect(hanging.signals).toHaveLength(1));
    controller.abort();

    expect(await pending).toEqual({ status: 'aborted' });
    expect(hanging.signals).toHaveLength(1);
    expect(hanging.signals[0]?.aborted).toBe(true);
  });

  it('schickt mit einem schon abgebrochenen Signal nichts hinaus', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, ANSWER));
    const api = createNewOrderApi(fetchImpl);
    const controller = new AbortController();
    controller.abort();

    expect(await api.searchStreets(PREFIX, controller.signal)).toEqual({ status: 'aborted' });
    expect(calls).toHaveLength(0);
  });

  it('meldet nach dem Abbruch keinen Erfolg, auch wenn die Antwort schon da war', async () => {
    const controller = new AbortController();
    const { fetchImpl } = stubFetch(() => {
      controller.abort();
      return jsonResponse(200, ANSWER);
    });
    const api = createNewOrderApi(fetchImpl);

    expect(await api.searchStreets(PREFIX, controller.signal)).toEqual({ status: 'aborted' });
  });
});

describe('new-order API: Sperrfrist der Straßensuche', () => {
  it('fragt während der Frist nicht beim Server und nennt die Restzeit', async () => {
    const time = clock(1_000_000);
    const { fetchImpl, calls } = stubFetch(() =>
      jsonResponse(429, { error: 'too_many_requests' }, { 'retry-after': '30' }),
    );
    const api = createNewOrderApi(fetchImpl, 1_000, time.now);

    await api.searchStreets(PREFIX);
    time.advance(10_500);

    expect(await api.searchStreets('Lind')).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 20,
    });
    expect(calls).toHaveLength(1);
  });

  it('nennt nach einem Rücksprung der Uhr nie eine längere Restzeit als die Frist des Servers', async () => {
    const time = clock(10_000_000);
    const { fetchImpl, calls } = stubFetch(() =>
      jsonResponse(429, { error: 'too_many_requests' }, { 'retry-after': '30' }),
    );
    const api = createNewOrderApi(fetchImpl, 1_000, time.now);
    await api.searchStreets(PREFIX);

    // Die Geräteuhr springt eine Stunde zurück (Zeitabgleich).
    time.advance(-3_600_000);
    const result = await api.searchStreets('Lind');

    expect(result.status).toBe('rate_limited');
    if (result.status !== 'rate_limited') throw new Error('test setup: Frist');
    expect(result.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(result.retryAfterSeconds).toBeLessThanOrEqual(30);
    expect(calls).toHaveLength(1);
  });

  it('fragt nach einem Rücksprung der Uhr wieder beim Server, sobald die Frist des Servers von dort an verstrichen ist', async () => {
    const time = clock(10_000_000);
    let answer: Response = jsonResponse(429, { error: 'x' }, { 'retry-after': '30' });
    const { fetchImpl, calls } = stubFetch(() => answer);
    const api = createNewOrderApi(fetchImpl, 1_000, time.now);
    await api.searchStreets(PREFIX);

    // Die Geräteuhr springt eine Stunde zurück (Zeitabgleich); der Aufruf in der Frist kürzt sie auf
    // höchstens die Frist des Servers ab jetzt.
    time.advance(-3_600_000);
    expect((await api.searchStreets('Lind')).status).toBe('rate_limited');

    time.advance(30_000);
    answer = jsonResponse(200, ANSWER);

    expect(await api.searchStreets(PREFIX)).toEqual({
      status: 'ok',
      suggestions: ANSWER.suggestions,
    });
    expect(calls).toHaveLength(2);
  });

  it('fragt nach Ablauf der Frist wieder beim Server', async () => {
    const time = clock(1_000_000);
    let answer: Response = jsonResponse(429, { error: 'x' }, { 'retry-after': '5' });
    const { fetchImpl, calls } = stubFetch(() => answer);
    const api = createNewOrderApi(fetchImpl, 1_000, time.now);
    await api.searchStreets(PREFIX);

    time.advance(5_000);
    answer = jsonResponse(200, ANSWER);

    expect(await api.searchStreets(PREFIX)).toEqual({
      status: 'ok',
      suggestions: ANSWER.suggestions,
    });
    expect(calls).toHaveLength(2);
  });

  it('hält auch bei „Retry-After: 0“ mindestens eine Sekunde Frist', async () => {
    const time = clock(1_000_000);
    let answer: Response = jsonResponse(429, { error: 'x' }, { 'retry-after': '0' });
    const { fetchImpl, calls } = stubFetch(() => answer);
    const api = createNewOrderApi(fetchImpl, 1_000, time.now);

    expect(await api.searchStreets(PREFIX)).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 1,
    });
    time.advance(999);
    answer = jsonResponse(200, ANSWER);
    expect((await api.searchStreets(PREFIX)).status).toBe('rate_limited');
    expect(calls).toHaveLength(1);

    time.advance(1);
    expect((await api.searchStreets(PREFIX)).status).toBe('ok');
    expect(calls).toHaveLength(2);
  });

  it('bremst die Artikelsuche nicht, wenn die Straßensuche gebremst ist, und umgekehrt', async () => {
    const time = clock(1_000_000);
    let limited = '/api/streets/search';
    const { fetchImpl, calls } = stubFetch((url) =>
      url === limited
        ? jsonResponse(429, { error: 'x' }, { 'retry-after': '60' })
        : url === '/api/streets/search'
          ? jsonResponse(200, ANSWER)
          : jsonResponse(200, { suggestions: [] }),
    );
    const api = createNewOrderApi(fetchImpl, 1_000, time.now);
    await api.searchStreets(PREFIX);

    expect(await api.searchMenu('23')).toEqual({ status: 'ok', suggestions: [] });

    const other = createNewOrderApi(fetchImpl, 1_000, time.now);
    limited = '/api/menu/search';
    await other.searchMenu('23');

    expect(await other.searchStreets(PREFIX)).toEqual({
      status: 'ok',
      suggestions: ANSWER.suggestions,
    });
    expect(calls.map((call) => call.url)).toEqual([
      '/api/streets/search',
      '/api/menu/search',
      '/api/menu/search',
      '/api/streets/search',
    ]);
  });
});
