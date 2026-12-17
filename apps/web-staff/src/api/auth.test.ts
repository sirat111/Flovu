import { describe, expect, it, vi } from 'vitest';
import type { OperatorSessionInfo, PersonForDevice, SessionInfo } from '@fluvo/schemas';
import { createAuthApi } from './auth';

// ADR 0037: die kleine API-Schicht der Annahme-PWA. `fetch` wird hereingereicht (kein Netz im Test).
// 200-Antworten werden an der Grenze mit den Zod-Schemas aus @fluvo/schemas geparst; je Status gibt es
// ein typisiertes Ergebnis. Nichts wird geworfen: ein unerwarteter Status (5xx/403), ungültiges JSON
// und eine schema-widrige 200-Antwort sind `error`; ein Netz- oder Zeitfehler ist `network`. Das
// Geräte-Token und die PIN stehen nur im Body, nie in der URL (Regel 8). `credentials: 'same-origin'`.

const DEVICE_CODE = 'DEV-CODE-erfunden-abc123';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const PIN = '1357';

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function stubFetch(responder: () => Promise<Response> | Response): {
  readonly fetchImpl: typeof fetch;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), init });
    return responder();
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// Eine 200-Antwort, deren Körper KEIN gültiges JSON ist (res.json() wirft).
function brokenJsonResponse(): Response {
  return new Response('<html>not json</html>', {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const PERSON: PersonForDevice = {
  user_id: USER_ID,
  display_name: 'Aushilfe Alex (erfunden)',
  role: 'annahme',
};

const SESSION: SessionInfo = {
  user: PERSON,
  signed_in_at: '2026-10-06T10:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

// Der Betreiber im Betrieb: ohne Person, Rolle fest `owner`.
const OPERATOR_SESSION: OperatorSessionInfo = {
  access: 'operator',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  role: 'owner',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
  access_started_at: '2026-10-06T10:00:00.000Z',
  access_ends_at: '2026-10-06T11:00:00.000Z',
};

const rejectingFetch = (async () => {
  throw new Error('offline');
}) as typeof fetch;

describe('web-staff API layer: listPeople', () => {
  it('parses a 200 body with the people schema and sends the token in the body, never in the URL', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, { people: [PERSON] }));
    const api = createAuthApi(fetchImpl);

    const result = await api.listPeople(DEVICE_CODE);

    expect(result).toEqual({ status: 'ok', people: [PERSON] });
    const call = calls[0];
    expect(call).toBeDefined();
    expect(call?.url).not.toContain(DEVICE_CODE);
    expect(String(call?.init?.body)).toContain(DEVICE_CODE);
    expect(call?.init?.method).toBe('POST');
    expect(call?.init?.credentials).toBe('same-origin');
  });

  it('maps a 200 body that does not match the schema to error (not a throw)', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(200, { people: [{ wrong: 'shape' }] }));
    const api = createAuthApi(fetchImpl);
    expect(await api.listPeople(DEVICE_CODE)).toEqual({ status: 'error' });
  });

  it('maps a 200 body with invalid JSON to error', async () => {
    const { fetchImpl } = stubFetch(() => brokenJsonResponse());
    const api = createAuthApi(fetchImpl);
    expect(await api.listPeople(DEVICE_CODE)).toEqual({ status: 'error' });
  });

  it('maps an unexpected status (500) to error', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(500, { error: 'boom' }));
    const api = createAuthApi(fetchImpl);
    expect(await api.listPeople(DEVICE_CODE)).toEqual({ status: 'error' });
  });

  it('maps 401 to device_unknown, 429 to throttled, 400 to bad_request', async () => {
    const api401 = createAuthApi(stubFetch(() => jsonResponse(401, {})).fetchImpl);
    const api429 = createAuthApi(stubFetch(() => jsonResponse(429, {})).fetchImpl);
    const api400 = createAuthApi(stubFetch(() => jsonResponse(400, {})).fetchImpl);
    expect(await api401.listPeople(DEVICE_CODE)).toEqual({ status: 'device_unknown' });
    expect(await api429.listPeople(DEVICE_CODE)).toEqual({ status: 'throttled' });
    expect(await api400.listPeople(DEVICE_CODE)).toEqual({ status: 'bad_request' });
  });

  it('maps a rejected fetch to network', async () => {
    const api = createAuthApi(rejectingFetch);
    expect(await api.listPeople(DEVICE_CODE)).toEqual({ status: 'network' });
  });
});

describe('web-staff API layer: login', () => {
  it('maps 200 to ok and keeps token and pin out of the URL', async () => {
    const { fetchImpl, calls } = stubFetch(() =>
      jsonResponse(200, { user_id: USER_ID, role: 'annahme' }),
    );
    const api = createAuthApi(fetchImpl);

    expect(await api.login(DEVICE_CODE, USER_ID, PIN)).toEqual({ status: 'ok' });
    const call = calls[0];
    expect(call?.url).not.toContain(DEVICE_CODE);
    expect(call?.url).not.toContain(PIN);
    const body = String(call?.init?.body);
    expect(body).toContain(DEVICE_CODE);
    expect(body).toContain(PIN);
    expect(call?.init?.method).toBe('POST');
    expect(call?.init?.credentials).toBe('same-origin');
  });

  it('maps 401→invalid, 423→locked, 429→throttled, 400→bad_request, 500→error', async () => {
    const make = (status: number) =>
      createAuthApi(stubFetch(() => jsonResponse(status, {})).fetchImpl);
    expect(await make(401).login(DEVICE_CODE, USER_ID, PIN)).toEqual({ status: 'invalid' });
    expect(await make(423).login(DEVICE_CODE, USER_ID, PIN)).toEqual({ status: 'locked' });
    expect(await make(429).login(DEVICE_CODE, USER_ID, PIN)).toEqual({ status: 'throttled' });
    expect(await make(400).login(DEVICE_CODE, USER_ID, PIN)).toEqual({ status: 'bad_request' });
    expect(await make(500).login(DEVICE_CODE, USER_ID, PIN)).toEqual({ status: 'error' });
  });

  it('maps a rejected fetch to network', async () => {
    const api = createAuthApi(rejectingFetch);
    expect(await api.login(DEVICE_CODE, USER_ID, PIN)).toEqual({ status: 'network' });
  });
});

describe('web-staff API layer: getSession', () => {
  it('parses a 200 body with the session schema (GET, same-origin)', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, SESSION));
    const api = createAuthApi(fetchImpl);

    expect(await api.getSession()).toEqual({ status: 'ok', session: SESSION });
    const call = calls[0];
    expect(call?.init?.method ?? 'GET').toBe('GET');
    expect(call?.init?.credentials).toBe('same-origin');
  });

  it('maps a schema-violating 200 body and invalid JSON to error', async () => {
    const apiBadShape = createAuthApi(
      stubFetch(() => jsonResponse(200, { user: { nope: true } })).fetchImpl,
    );
    const apiBadJson = createAuthApi(stubFetch(() => brokenJsonResponse()).fetchImpl);
    expect(await apiBadShape.getSession()).toEqual({ status: 'error' });
    expect(await apiBadJson.getSession()).toEqual({ status: 'error' });
  });

  it('maps 401 to unauthenticated and 500 to error', async () => {
    const api401 = createAuthApi(stubFetch(() => jsonResponse(401, {})).fetchImpl);
    const api500 = createAuthApi(stubFetch(() => jsonResponse(500, {})).fetchImpl);
    expect(await api401.getSession()).toEqual({ status: 'unauthenticated' });
    expect(await api500.getSession()).toEqual({ status: 'error' });
  });

  it('maps a rejected fetch to network', async () => {
    const api = createAuthApi(rejectingFetch);
    expect(await api.getSession()).toEqual({ status: 'network' });
  });

  it('parses the operator form of the session (ADR 0075)', async () => {
    const api = createAuthApi(stubFetch(() => jsonResponse(200, OPERATOR_SESSION)).fetchImpl);

    expect(await api.getSession()).toEqual({ status: 'ok', session: OPERATOR_SESSION });
  });

  it('maps an operator session with a foreign field to error', async () => {
    const api = createAuthApi(
      stubFetch(() =>
        jsonResponse(200, {
          ...OPERATOR_SESSION,
          user: PERSON,
          signed_in_at: SESSION.signed_in_at,
        }),
      ).fetchImpl,
    );

    expect(await api.getSession()).toEqual({ status: 'error' });
  });
});

describe('web-staff API layer: logout', () => {
  it('maps 204 to ok (POST, same-origin)', async () => {
    const { fetchImpl, calls } = stubFetch(() => new Response(null, { status: 204 }));
    const api = createAuthApi(fetchImpl);

    expect(await api.logout()).toEqual({ status: 'ok' });
    const call = calls[0];
    expect(call?.init?.method).toBe('POST');
    expect(call?.init?.credentials).toBe('same-origin');
  });

  it('maps 401 to unauthenticated and 500 to error', async () => {
    const api401 = createAuthApi(stubFetch(() => jsonResponse(401, {})).fetchImpl);
    const api500 = createAuthApi(stubFetch(() => jsonResponse(500, {})).fetchImpl);
    expect(await api401.logout()).toEqual({ status: 'unauthenticated' });
    expect(await api500.logout()).toEqual({ status: 'error' });
  });

  it('maps a rejected fetch to network', async () => {
    const api = createAuthApi(rejectingFetch);
    expect(await api.logout()).toEqual({ status: 'network' });
  });
});

describe('web-staff API layer: request timeout', () => {
  // Eigenes Zeitlimit (AbortController) ist NICHT dasselbe wie offline: es endet als `timeout`, nicht
  // `network`. Mit gefälschter Uhr, damit ohne echte Wartezeit geprüft wird; die Dauer wird hereingereicht.
  function hangingFetch(): typeof fetch {
    return ((_input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      })) as typeof fetch;
  }

  it('maps our own timeout-abort to timeout (not network) for getSession', async () => {
    vi.useFakeTimers();
    try {
      const api = createAuthApi(hangingFetch(), 1000);
      const pending = api.getSession();
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toEqual({ status: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('maps the login timeout to timeout', async () => {
    vi.useFakeTimers();
    try {
      const api = createAuthApi(hangingFetch(), 1000);
      const pending = api.login(DEVICE_CODE, USER_ID, PIN);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toEqual({ status: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a real fetch rejection (no abort) as network', async () => {
    const api = createAuthApi(rejectingFetch, 1000);
    expect(await api.getSession()).toEqual({ status: 'network' });
  });
});

describe('web-staff API layer: request timeout covers the response body', () => {
  // Der Kopf kommt, der Körper hängt: das Zeitlimit muss bis zum gelesenen Körper gelten. Das Double
  // verhält sich wie ein echtes fetch — bricht unser AbortController ab, bricht auch das Lesen ab.
  function bodyFetch(body: unknown, deliverAfterMs: number | null): typeof fetch {
    // Testdouble für die globale fetch-Signatur; die Überladungen lassen sich ohne Cast nicht nachbilden.
    return ((_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      let done = false;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener('abort', () => {
            if (done) return;
            done = true;
            controller.error(new DOMException('aborted', 'AbortError'));
          });
          if (deliverAfterMs === null) return;
          setTimeout(() => {
            if (done) return;
            done = true;
            controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
            controller.close();
          }, deliverAfterMs);
        },
      });
      return Promise.resolve(
        new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    }) as typeof fetch;
  }

  function track<T>(promise: Promise<T>): { readonly value: () => T | undefined } {
    let value: T | undefined;
    void promise.then((v) => {
      value = v;
    });
    return { value: () => value };
  }

  it('maps a getSession body that never arrives to timeout within the limit', async () => {
    vi.useFakeTimers();
    try {
      const api = createAuthApi(bodyFetch(SESSION, null), 1000);
      const result = track(api.getSession());
      await vi.advanceTimersByTimeAsync(1000);
      expect(result.value()).toEqual({ status: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('maps a getSession body that arrives after the limit to timeout, not ok', async () => {
    vi.useFakeTimers();
    try {
      const api = createAuthApi(bodyFetch(SESSION, 1500), 1000);
      const result = track(api.getSession());
      await vi.advanceTimersByTimeAsync(1000);
      expect(result.value()).toEqual({ status: 'timeout' });
      await vi.advanceTimersByTimeAsync(500);
      expect(result.value()).toEqual({ status: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('maps a listPeople body that never arrives to timeout within the limit', async () => {
    vi.useFakeTimers();
    try {
      const api = createAuthApi(bodyFetch({ people: [PERSON] }, null), 1000);
      const result = track(api.listPeople(DEVICE_CODE));
      await vi.advanceTimersByTimeAsync(1000);
      expect(result.value()).toEqual({ status: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a body that completes before the limit as ok', async () => {
    vi.useFakeTimers();
    try {
      const api = createAuthApi(bodyFetch(SESSION, 500), 1000);
      const result = track(api.getSession());
      await vi.advanceTimersByTimeAsync(500);
      expect(result.value()).toEqual({ status: 'ok', session: SESSION });
      await vi.advanceTimersByTimeAsync(1000);
      expect(result.value()).toEqual({ status: 'ok', session: SESSION });
    } finally {
      vi.useRealTimers();
    }
  });
});
