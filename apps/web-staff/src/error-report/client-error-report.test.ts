// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ClientErrorReportBatchSchema, type ClientErrorReport } from '@fluvo/schemas';
import {
  CLIENT_ERROR_ENDPOINT,
  clientErrorTypeOf,
  clientRouteOf,
  createClientErrorReporter,
  installClientErrorReporter,
  reportClientError,
  type ClientErrorReporter,
  type ClientReportLimits,
  withholdClientErrorReports,
} from './client-error-report';

// Fehler-Meldeweg der Tablet-App (ADR 0060 Abschnitt 4, Q76). Hinaus gehen nur Werte aus festen Listen:
// Fehlerart, Fehlertyp, Routen-Muster, Fassung, eine Bestell-ID als UUID und die Anzahl. Gleiche Fehler
// werden kurz zusammengezählt und gemeinsam geschickt (höchstens fünf je Anfrage), das Gerät begrenzt
// sich selbst hart, ohne Netz wird verworfen und nichts gespeichert, eine Bremse (429) wird abgewartet,
// und ein eigenes Scheitern löst keine neue Meldung aus. Uhr, Zeitgeber und fetch sind gefälscht.

const CONTROL = 'Kontrollwert-Erika-Mustermann-030-23125-999';
const ORDER_ID = '6f1c2a54-0d3b-4c8e-9a71-3b5e2f8d4c10';
const VERSION = '2026.11.16-test';

const ALLOWED_KEYS = ['kind', 'error_type', 'route', 'version', 'order_id', 'count'];

const TEST_LIMITS: ClientReportLimits = {
  aggregateMs: 1_000,
  maxPerWindow: 20,
  windowMs: 60_000,
  timeoutMs: 5_000,
};

interface SentRequest {
  readonly url: string;
  readonly init: RequestInit | undefined;
  readonly rawBody: string;
  // Der Body muss die strenge Eingangsform des Servers erfüllen; sonst wiese der Server ihn ab.
  readonly valid: boolean;
  readonly reports: readonly ClientErrorReport[];
}

interface Harness {
  readonly reporter: ReturnType<typeof createClientErrorReporter>;
  readonly fetchImpl: Mock<typeof fetch>;
  readonly sent: SentRequest[];
  readonly scheduledDelays: number[];
  // Uhr vorstellen und alle fälligen Zeitgeber auslösen, danach laufende Sendungen abwarten.
  settle(advanceMs?: number): Promise<void>;
  advance(ms: number): void;
  setOnline(online: boolean): void;
  respondWith(next: () => Promise<Response>): void;
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function harness(limits: Partial<ClientReportLimits> = TEST_LIMITS): Harness {
  let clock = 1_000_000;
  let online = true;
  const pending: { readonly callback: () => void; readonly dueAt: number }[] = [];
  const scheduledDelays: number[] = [];
  const sent: SentRequest[] = [];
  let respond: () => Promise<Response> = async () => new Response(null, { status: 204 });
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const rawBody = typeof init?.body === 'string' ? init.body : '';
    let raw: unknown;
    try {
      raw = JSON.parse(rawBody);
    } catch {
      raw = undefined;
    }
    const parsed = ClientErrorReportBatchSchema.safeParse(raw);
    sent.push({
      url: urlOf(input),
      init,
      rawBody,
      valid: parsed.success,
      reports: parsed.success ? parsed.data.reports : [],
    });
    return respond();
  });
  const reporter = createClientErrorReporter({
    fetchImpl,
    version: VERSION,
    now: () => clock,
    schedule: (callback, delayMs) => {
      scheduledDelays.push(delayMs);
      pending.push({ callback, dueAt: clock + delayMs });
    },
    isOnline: () => online,
    limits,
  });
  const drainMacrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  return {
    reporter,
    fetchImpl,
    sent,
    scheduledDelays,
    async settle(advanceMs = limits.aggregateMs ?? TEST_LIMITS.aggregateMs) {
      clock += advanceMs;
      // Ein ausgelöster Zeitgeber darf einen weiteren anmelden (etwa für mehr als fünf Meldungen);
      // die Obergrenze verhindert eine endlose Schleife im Test.
      for (let round = 0; round < 20; round += 1) {
        const due = pending.filter((entry) => entry.dueAt <= clock);
        if (due.length === 0) break;
        for (const entry of due) pending.splice(pending.indexOf(entry), 1);
        for (const entry of due) entry.callback();
        await reporter.flush();
        await drainMacrotask();
        clock += advanceMs;
      }
      await reporter.flush();
      await drainMacrotask();
    },
    advance(ms) {
      clock += ms;
    },
    setOnline(next) {
      online = next;
    },
    respondWith(next) {
      respond = next;
    },
  };
}

function allReports(sent: readonly SentRequest[]): ClientErrorReport[] {
  for (const request of sent) expect(request.valid, request.rawBody).toBe(true);
  return sent.flatMap((request) => [...request.reports]);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('clientErrorTypeOf', () => {
  it('nennt den Namen eingebauter Fehlerklassen aus der festen Liste', () => {
    expect(clientErrorTypeOf(new TypeError(CONTROL))).toBe('TypeError');
    expect(clientErrorTypeOf(new Error(CONTROL))).toBe('Error');
    expect(clientErrorTypeOf(new RangeError(CONTROL))).toBe('RangeError');
    expect(clientErrorTypeOf(new DOMException(CONTROL, 'QuotaExceededError'))).toBe(
      'QuotaExceededError',
    );
    expect(clientErrorTypeOf(new DOMException(CONTROL, 'AbortError'))).toBe('AbortError');
  });

  it('meldet eigene oder fremde Fehlerklassen als `other`, nie ihren Namen', () => {
    class OrderFor0301234567Error extends Error {
      override name = 'OrderFor0301234567Error';
    }
    expect(clientErrorTypeOf(new OrderFor0301234567Error(CONTROL))).toBe('other');
    const renamed = new Error('TypeError');
    renamed.name = CONTROL;
    expect(clientErrorTypeOf(renamed)).toBe('other');
  });

  it('meldet Werte ohne Fehlerklasse als `other`, auch wenn ihr Text wie ein Fehlertyp aussieht', () => {
    expect(clientErrorTypeOf('TypeError')).toBe('other');
    expect(clientErrorTypeOf(undefined)).toBe('other');
    expect(clientErrorTypeOf(null)).toBe('other');
    expect(clientErrorTypeOf(42)).toBe('other');
  });

  it('meldet `other`, wenn schon das Lesen des Namens wirft', () => {
    const throwingGetter = {
      get name(): string {
        throw new Error(CONTROL);
      },
    };
    expect(clientErrorTypeOf(throwingGetter)).toBe('other');
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error(CONTROL);
        },
        getPrototypeOf() {
          throw new Error(CONTROL);
        },
      },
    );
    expect(clientErrorTypeOf(hostile)).toBe('other');
  });
});

describe('clientRouteOf', () => {
  it('findet feste Wege unverändert', () => {
    expect(clientRouteOf('/api/orders')).toBe('/api/orders');
    expect(clientRouteOf('/api/menu/search')).toBe('/api/menu/search');
    expect(clientRouteOf('/api/session')).toBe('/api/session');
  });

  it('kennt die Suche nach einem gemerkten Kunden', () => {
    expect(clientRouteOf('/api/customers/search')).toBe('/api/customers/search');
  });

  it('setzt für eine Kennung im Pfad das Muster ein', () => {
    expect(clientRouteOf(`/api/orders/${ORDER_ID}`)).toBe('/api/orders/:id');
    expect(clientRouteOf(`/api/orders/${ORDER_ID}/advance`)).toBe('/api/orders/:id/advance');
    expect(clientRouteOf(`/api/owner-log/orders/${ORDER_ID}`)).toBe('/api/owner-log/orders/:id');
    expect(clientRouteOf(`/api/menu/items/${ORDER_ID}/single-price/size`)).toBe(
      '/api/menu/items/:id/single-price/size',
    );
    expect(clientRouteOf('/api/opening-hours/3')).toBe('/api/opening-hours/:weekday');
  });

  it('gibt festen Segmenten Vorrang vor einem Platzhalter', () => {
    expect(clientRouteOf('/api/orders/preview')).toBe('/api/orders/preview');
    expect(clientRouteOf('/api/orders/search')).toBe('/api/orders/search');
    expect(clientRouteOf('/api/orders/outage-snapshot')).toBe('/api/orders/outage-snapshot');
    expect(clientRouteOf(`/api/menu/items/${ORDER_ID}/choice-groups/copy`)).toBe(
      '/api/menu/items/:id/choice-groups/copy',
    );
  });

  it('lässt Abfrage und Fragment weg, auch bei einer absoluten Adresse', () => {
    expect(clientRouteOf(`/api/orders/search?q=${CONTROL}`)).toBe('/api/orders/search');
    expect(clientRouteOf(`/api/streets/search?q=${CONTROL}#${CONTROL}`)).toBe(
      '/api/streets/search',
    );
    expect(clientRouteOf(`https://fluvo.example/api/orders/${ORDER_ID}/history?x=${CONTROL}`)).toBe(
      '/api/orders/:id/history',
    );
    expect(clientRouteOf('http://localhost:5173/api/menu')).toBe('/api/menu');
  });

  it('meldet unbekannte Wege, leere Segmente und leere Eingaben als `unmatched`', () => {
    expect(clientRouteOf('')).toBe('unmatched');
    expect(clientRouteOf(`/api/${CONTROL}`)).toBe('unmatched');
    expect(clientRouteOf(`/api/orders/${ORDER_ID}/${CONTROL}`)).toBe('unmatched');
    expect(clientRouteOf('/api/orders//advance')).toBe('unmatched');
    expect(clientRouteOf('/api/client-errors')).toBe('unmatched');
    expect(clientRouteOf(CONTROL)).toBe('unmatched');
  });
});

describe('createClientErrorReporter: Zusammenzählen und Versand', () => {
  it('schickt erst nach der Sammelzeit und zählt gleiche Fehler zu einer Meldung zusammen', async () => {
    const h = harness();
    h.reporter.report('client.unexpected', { error: new TypeError(CONTROL), route: '/api/orders' });
    h.reporter.report('client.unexpected', { error: new TypeError(CONTROL), route: '/api/orders' });
    h.reporter.report('client.unexpected', { error: new TypeError(CONTROL), route: '/api/orders' });

    expect(h.fetchImpl).not.toHaveBeenCalled();
    expect(h.scheduledDelays).toContain(TEST_LIMITS.aggregateMs);

    await h.settle();

    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.reports).toEqual([
      {
        kind: 'client.unexpected',
        error_type: 'TypeError',
        route: '/api/orders',
        version: VERSION,
        count: 3,
      },
    ]);
  });

  it('schickt an den festen Endpunkt per POST als JSON', async () => {
    const h = harness();
    h.reporter.report('client.schema_mismatch', { route: '/api/menu' });
    await h.settle();

    expect(h.sent).toHaveLength(1);
    const request = h.sent[0];
    expect(request?.url).toBe(CLIENT_ERROR_ENDPOINT);
    expect(request?.init?.method).toBe('POST');
    expect(new Headers(request?.init?.headers).get('content-type')).toMatch(/^application\/json/);
  });

  // Die letzte Meldung geht beim Verlassen der Seite hinaus; ohne `keepalive` bräche der Browser sie mit der Seite ab.
  it('überlebt das Neuladen der Seite', async () => {
    const h = harness();
    h.reporter.report('client.unexpected', { error: new TypeError('weg') });
    await h.reporter.flush();
    expect(h.sent[0]?.init?.keepalive).toBe(true);
  });

  it('hält Fehler mit anderer Art, anderem Typ oder anderer Route auseinander', async () => {
    const h = harness();
    h.reporter.report('client.unexpected', { error: new TypeError(CONTROL), route: '/api/orders' });
    h.reporter.report('client.unexpected', {
      error: new RangeError(CONTROL),
      route: '/api/orders',
    });
    h.reporter.report('client.unexpected', { error: new TypeError(CONTROL), route: '/api/menu' });
    h.reporter.report('client.schema_mismatch', {
      error: new TypeError(CONTROL),
      route: '/api/orders',
    });
    await h.settle();

    const reports = allReports(h.sent);
    expect(reports).toHaveLength(4);
    expect(reports.every((report) => report.count === 1)).toBe(true);
  });

  it('schickt höchstens fünf Meldungen je Anfrage und verliert dabei keine', async () => {
    const h = harness();
    const routes = [
      '/api/orders',
      '/api/menu',
      '/api/session',
      '/api/devices',
      '/api/users',
      '/api/closures',
      '/api/opening-hours',
    ] as const;
    for (const route of routes) h.reporter.report('client.unexpected', { route });
    await h.settle();

    expect(h.sent.length).toBeGreaterThanOrEqual(2);
    for (const request of h.sent) expect(request.reports.length).toBeLessThanOrEqual(5);
    expect(
      allReports(h.sent)
        .map((report) => report.route)
        .sort(),
    ).toEqual([...routes].sort());
  });

  it('setzt ohne Route `app` ein', async () => {
    const h = harness();
    h.reporter.report('client.unexpected', { error: new Error(CONTROL) });
    await h.settle();

    expect(allReports(h.sent)).toEqual([
      { kind: 'client.unexpected', error_type: 'Error', route: 'app', version: VERSION, count: 1 },
    ]);
  });

  it('nennt die Anzahl nie über der Obergrenze der Eingangsform', async () => {
    const h = harness({ ...TEST_LIMITS, maxPerWindow: 10_000 });
    for (let i = 0; i < 1_500; i += 1) h.reporter.report('client.unexpected', { route: 'app' });
    await h.settle();

    expect(h.sent.length).toBeGreaterThanOrEqual(1);
    for (const report of allReports(h.sent)) expect(report.count).toBeLessThanOrEqual(1_000);
  });
});

describe('createClientErrorReporter: nur erlaubte Felder', () => {
  it('schickt weder Meldung, Stack noch eigene Felder des Fehlers', async () => {
    const h = harness();
    const error = new TypeError(CONTROL);
    error.stack = `TypeError: ${CONTROL}\n    at submit (${CONTROL}.ts:1:1)`;
    Object.assign(error, { phone: CONTROL, detail: { address: CONTROL } });
    h.reporter.report('client.unexpected', { error, route: '/api/orders', orderId: ORDER_ID });
    await h.settle();

    expect(h.sent).toHaveLength(1);
    const request = h.sent[0];
    expect(request?.rawBody).not.toContain(CONTROL);
    expect(request?.url).not.toContain(CONTROL);
    expect(JSON.stringify([...new Headers(request?.init?.headers)])).not.toContain(CONTROL);
    for (const report of request?.reports ?? []) {
      for (const key of Object.keys(report)) expect(ALLOWED_KEYS).toContain(key);
    }
    expect(request?.reports).toEqual([
      {
        kind: 'client.unexpected',
        error_type: 'TypeError',
        route: '/api/orders',
        version: VERSION,
        order_id: ORDER_ID,
        count: 1,
      },
    ]);
  });

  it('lässt eine Bestell-ID weg, die keine UUID ist', async () => {
    const h = harness();
    h.reporter.report('client.outage_snapshot', { orderId: CONTROL });
    h.reporter.report('client.outage_snapshot', { orderId: '4711' });
    await h.settle();

    const reports = allReports(h.sent);
    expect(reports.length).toBeGreaterThanOrEqual(1);
    expect(reports.every((report) => report.order_id === undefined)).toBe(true);
    expect(h.sent.map((request) => request.rawBody).join('')).not.toContain(CONTROL);
  });

  it('wirft nie, auch nicht bei einem Fehler, dessen jeder Zugriff wirft', async () => {
    const h = harness();
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error(CONTROL);
        },
        getPrototypeOf() {
          throw new Error(CONTROL);
        },
        ownKeys() {
          throw new Error(CONTROL);
        },
      },
    );
    expect(() => h.reporter.report('client.unexpected', { error: hostile })).not.toThrow();
    await h.settle();

    expect(allReports(h.sent)).toEqual([
      { kind: 'client.unexpected', error_type: 'other', route: 'app', version: VERSION, count: 1 },
    ]);
  });
});

describe('createClientErrorReporter: harte Grenze', () => {
  it('lässt je Fenster höchstens die erlaubte Zahl an Meldungen hinaus und danach wieder welche', async () => {
    const h = harness({ ...TEST_LIMITS, maxPerWindow: 3 });
    const routes = [
      '/api/orders',
      '/api/menu',
      '/api/session',
      '/api/devices',
      '/api/users',
    ] as const;
    for (const route of routes) h.reporter.report('client.unexpected', { route });
    await h.settle();

    expect(allReports(h.sent)).toHaveLength(3);

    h.advance(TEST_LIMITS.windowMs);
    h.reporter.report('client.schema_mismatch', { route: '/api/closures' });
    await h.settle();

    const afterWindow = allReports(h.sent).slice(3);
    expect(afterWindow).toEqual([
      expect.objectContaining({ kind: 'client.schema_mismatch', route: '/api/closures' }),
    ]);
  });
});

describe('createClientErrorReporter: ohne Netz', () => {
  it('verwirft ohne Netz, schickt nichts und legt nichts ab — auch nicht, wenn das Netz zurückkommt', async () => {
    localStorage.clear();
    sessionStorage.clear();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const openDatabase = vi.fn();
    vi.stubGlobal('indexedDB', { open: openDatabase, deleteDatabase: vi.fn() });
    const h = harness();
    h.setOnline(false);
    h.reporter.report('client.unexpected', { error: new TypeError(CONTROL), route: '/api/orders' });
    h.reporter.report('client.outage_snapshot', { orderId: ORDER_ID });
    await h.settle();

    expect(h.fetchImpl).not.toHaveBeenCalled();

    h.setOnline(true);
    await h.settle();
    await h.settle(TEST_LIMITS.windowMs);

    expect(h.fetchImpl).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(openDatabase).not.toHaveBeenCalled();
  });
});

describe('createClientErrorReporter: Bremse und Scheitern', () => {
  it('schickt nach 429 bis zum Ablauf von Retry-After nichts und verwirft in dieser Zeit', async () => {
    const h = harness();
    h.respondWith(
      async () => new Response(null, { status: 429, headers: { 'retry-after': '30' } }),
    );
    h.reporter.report('client.unexpected', { route: '/api/orders' });
    await h.settle();
    expect(h.fetchImpl).toHaveBeenCalledTimes(1);

    h.respondWith(async () => new Response(null, { status: 204 }));
    h.reporter.report('client.unexpected', { route: '/api/menu' });
    await h.settle();
    expect(h.fetchImpl).toHaveBeenCalledTimes(1);

    h.advance(30_000);
    h.reporter.report('client.unexpected', { route: '/api/session' });
    await h.settle();

    expect(h.fetchImpl).toHaveBeenCalledTimes(2);
    expect(h.sent[1]?.reports.map((report) => report.route)).toEqual(['/api/session']);
  });

  it('verwirft still, wenn fetch ablehnt, und meldet das eigene Scheitern nicht', async () => {
    const h = harness();
    installClientErrorReporter(h.reporter);
    try {
      h.fetchImpl.mockImplementation(async () => {
        throw new TypeError(CONTROL);
      });
      // Eine unbehandelte Ablehnung liesse Vitest den Lauf scheitern.
      h.reporter.report('client.unexpected', { route: '/api/orders' });
      await h.settle();
      await h.settle(TEST_LIMITS.windowMs);

      expect(h.fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      installClientErrorReporter(null);
    }
  });

  it('verwirft still bei einer Fehlerantwort des Servers und wiederholt nicht', async () => {
    const h = harness();
    installClientErrorReporter(h.reporter);
    try {
      h.respondWith(async () => new Response(null, { status: 500 }));
      h.reporter.report('client.unexpected', { route: '/api/orders' });
      await h.settle();
      await h.settle(TEST_LIMITS.windowMs);

      expect(h.fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      installClientErrorReporter(null);
    }
  });
});

describe('reportClientError', () => {
  it('tut ohne Einhängen nichts und wirft nicht', async () => {
    vi.resetModules();
    const fresh = await import('./client-error-report');
    expect(() =>
      fresh.reportClientError('client.unexpected', { error: new Error(CONTROL) }),
    ).not.toThrow();
  });

  it('tut nach dem Aushängen nichts und wirft nicht', () => {
    installClientErrorReporter(null);
    expect(() => reportClientError('client.unexpected')).not.toThrow();
  });

  it('reicht an den eingehängten Melder weiter', () => {
    const report = vi.fn<ClientErrorReporter['report']>();
    installClientErrorReporter({ report });
    try {
      reportClientError('client.outage_snapshot', { orderId: ORDER_ID, route: '/api/orders' });
      expect(report).toHaveBeenCalledWith('client.outage_snapshot', {
        orderId: ORDER_ID,
        route: '/api/orders',
      });
    } finally {
      installClientErrorReporter(null);
    }
  });

  it('wirft nicht, wenn der eingehängte Melder wirft', () => {
    installClientErrorReporter({
      report() {
        throw new Error(CONTROL);
      },
    });
    try {
      expect(() => reportClientError('client.unexpected')).not.toThrow();
    } finally {
      installClientErrorReporter(null);
    }
  });
});

// Im Betreiber-Zugriff (ADR 0075) weist der Server jede Meldung ab (403). Ist die Sitzung eine des Betreibers, auch
// ohne Merker-Cookie beim Start, hält die App den Meldeweg an: nichts geht hinaus, auch nichts schon Gesammeltes.
describe('zurückgehaltene Meldungen', () => {
  afterEach(() => {
    withholdClientErrorReports(false);
    installClientErrorReporter(null);
  });

  it('reicht nichts an den eingehängten Melder weiter, solange zurückgehalten wird', () => {
    const report = vi.fn<ClientErrorReporter['report']>();
    installClientErrorReporter({ report });

    withholdClientErrorReports(true);
    reportClientError('client.unexpected');
    expect(report).not.toHaveBeenCalled();

    withholdClientErrorReports(false);
    reportClientError('client.unexpected');
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('schickt schon Gesammeltes nicht mehr, sobald zurückgehalten wird', async () => {
    const h = harness();
    h.reporter.report('client.unexpected', { error: new Error(CONTROL) });

    withholdClientErrorReports(true);
    await h.settle();

    expect(h.fetchImpl).not.toHaveBeenCalled();
  });

  it('nimmt während des Zurückhaltens nichts an, auch nicht für später', async () => {
    const h = harness();
    withholdClientErrorReports(true);
    h.reporter.report('client.unexpected', { error: new Error(CONTROL) });

    withholdClientErrorReports(false);
    await h.settle();

    expect(h.fetchImpl).not.toHaveBeenCalled();
  });
});
