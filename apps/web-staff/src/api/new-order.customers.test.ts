import { describe, expect, it, vi } from 'vitest';
import { CustomerSearchResponseSchema, type CustomerSearchResponse } from '@fluvo/schemas';
import { createNewOrderApi } from './new-order';

// Gemerkter Kunde zur Rufnummer (`POST /api/customers/search`, ADR 0066 Abschnitt 3a, ADR 0038): die ganze
// Rufnummer steht nur im JSON-Body `{ phone }`, nie in Adresse oder Query; same-origin, keiner Umleitung folgen,
// mit Zeitlimit. Die Nummer wird vor dem Senden mit dem Schema der Route geprüft. Die 200-Antwort wird an der
// Grenze mit `CustomerSearchResponseSchema` geprüft. Bremst der Server (429), hält das API-Objekt eine eigene
// Frist. Nichts wird geworfen, nichts geht in die Konsole. Erfundene Testdaten.

const PHONE = '+49 30 23125 501';

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function stubFetch(responder: () => Promise<Response> | Response): {
  readonly fetchImpl: typeof fetch;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    calls.push({ url: String(input), init });
    return responder();
  });
  return { fetchImpl, calls };
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const FOUND: CustomerSearchResponse = CustomerSearchResponseSchema.parse({
  customer: {
    id: '0c5c0c5c-0c5c-4c5c-8c5c-000000000001',
    name: 'Testkundin Gemerkt (erfunden)',
    phone_display: PHONE,
    street: 'Linienweg (erfunden)',
    house_number: '7a',
    postal_code: '99911',
    city_district: 'Altdorf (erfunden)',
    floor: null,
  },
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

function searchOf(api: ReturnType<typeof createNewOrderApi>) {
  const search = api.searchRememberedCustomer;
  if (search === undefined) throw new Error('searchRememberedCustomer fehlt');
  return search;
}

describe('new-order API: searchRememberedCustomer', () => {
  it('schickt nur die Rufnummer als JSON-Body per POST an /api/customers/search, ohne Umleitung zu folgen', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, FOUND));
    const search = searchOf(createNewOrderApi(fetchImpl));

    const result = await search(PHONE);

    expect(result).toEqual({ status: 'ok', customer: FOUND.customer });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/customers/search');
    expect(calls[0]?.url).not.toContain('23125');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(calls[0]?.init?.redirect).toBe('error');
    expect(new Headers(calls[0]?.init?.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ phone: PHONE });
  });

  it('meldet „kein gemerkter Kunde“ als Erfolg ohne Kunde', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(200, { customer: null }));
    const result = await searchOf(createNewOrderApi(fetchImpl))(PHONE);

    expect(result).toEqual({ status: 'ok', customer: null });
  });

  it('schickt eine Nummer, die das Schema der Route ablehnt, nicht hinaus', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, FOUND));
    const result = await searchOf(createNewOrderApi(fetchImpl))('');

    expect(result).toEqual({ status: 'bad_request' });
    expect(calls).toHaveLength(0);
  });

  it('nimmt eine Antwort, die nicht dem Schema entspricht, nicht als Treffer', async () => {
    const { fetchImpl } = stubFetch(() =>
      jsonResponse(200, { customer: { ...FOUND.customer, name: 7, extra: 'x' } }),
    );
    const result = await searchOf(createNewOrderApi(fetchImpl))(PHONE);

    expect(result).toEqual({ status: 'error' });
  });

  it('überliest ein Feld, das diese Fassung nicht kennt, und reicht es nicht weiter', async () => {
    const { fetchImpl } = stubFetch(() =>
      jsonResponse(200, { customer: { ...FOUND.customer, extra: 'x' } }),
    );
    const result = await searchOf(createNewOrderApi(fetchImpl))(PHONE);

    expect(result).toEqual({ status: 'ok', customer: FOUND.customer });
  });

  it('nennt 401 als abgelaufene Sitzung und andere Stati als Fehler', async () => {
    const expired = await searchOf(
      createNewOrderApi(stubFetch(() => jsonResponse(401, {})).fetchImpl),
    )(PHONE);
    const failed = await searchOf(
      createNewOrderApi(stubFetch(() => jsonResponse(500, {})).fetchImpl),
    )(PHONE);

    expect(expired).toEqual({ status: 'session_expired' });
    expect(failed).toEqual({ status: 'error' });
  });

  it('wirft offline nicht und schreibt nichts in die Konsole', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError('offline');
    });
    const result = await searchOf(createNewOrderApi(fetchImpl))(PHONE);

    expect(result.status).toBe('network');
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('hält nach 429 die Frist aus Retry-After ein und fragt danach wieder', async () => {
    const time = clock(1_000_000);
    let status = 429;
    const { fetchImpl, calls } = stubFetch(() =>
      status === 429 ? jsonResponse(429, {}, { 'retry-after': '7' }) : jsonResponse(200, FOUND),
    );
    const search = searchOf(createNewOrderApi(fetchImpl, undefined, time.now));

    expect(await search(PHONE)).toEqual({ status: 'rate_limited', retryAfterSeconds: 7 });
    time.advance(3_000);
    expect(await search(PHONE)).toEqual({ status: 'rate_limited', retryAfterSeconds: 4 });
    expect(calls).toHaveLength(1);

    status = 200;
    time.advance(4_000);
    expect(await search(PHONE)).toEqual({ status: 'ok', customer: FOUND.customer });
    expect(calls).toHaveLength(2);
  });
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

describe('new-order API: Abbruch der Kundensuche durch den Aufrufer', () => {
  it('bricht die laufende Anfrage ab und meldet `aborted`, weder Netz noch Zeitlimit', async () => {
    const hanging = hangingFetch();
    const search = searchOf(createNewOrderApi(hanging.fetchImpl, 60_000));
    const controller = new AbortController();

    const pending = search(PHONE, controller.signal);
    // Erst abbrechen, wenn die Anfrage wirklich unterwegs ist.
    await vi.waitFor(() => expect(hanging.signals).toHaveLength(1));
    controller.abort();

    expect(await pending).toEqual({ status: 'aborted' });
    expect(hanging.signals[0]?.aborted).toBe(true);
  });

  it('schickt mit einem schon abgebrochenen Signal nichts hinaus', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, FOUND));
    const search = searchOf(createNewOrderApi(fetchImpl));
    const controller = new AbortController();
    controller.abort();

    expect(await search(PHONE, controller.signal)).toEqual({ status: 'aborted' });
    expect(calls).toHaveLength(0);
  });

  it('meldet nach dem Abbruch keinen Treffer, auch wenn die Antwort schon da war', async () => {
    const controller = new AbortController();
    const { fetchImpl } = stubFetch(() => {
      controller.abort();
      return jsonResponse(200, FOUND);
    });
    const search = searchOf(createNewOrderApi(fetchImpl));

    expect(await search(PHONE, controller.signal)).toEqual({ status: 'aborted' });
  });
});
