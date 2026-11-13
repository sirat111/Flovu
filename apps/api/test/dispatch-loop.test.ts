import { DispatchPassError, type DispatchPassSummary } from '@fluvo/core';
import { fastify, type FastifyBaseLogger } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDispatchLoop } from '../src/dispatch-loop.js';
import { loggerOptions } from '../src/logger.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Der Takt des Outbox-Verteilers im Server (ADR 0056 Punkt 2): nach jedem Durchlauf wird der naechste
// erst geplant, wenn der vorige fertig ist; `stop` wartet einen laufenden Durchlauf mit Frist ab und
// plant danach nichts mehr und warnt, wenn es die Frist aufgibt; ein werfender Durchlauf beendet die
// Schleife nicht und landet ohne Personendaten im Log; ein Durchlauf mit gescheiterten Zustellungen warnt
// mit Anzahlen und schreibt je Zustellung eine Zeile nur mit IDs, festen Werten und Zahlen (ADR 0056
// Punkt 8), ein fehlerfreier schreibt nichts (kein Rauschen im Sekundentakt). Der Durchlauf
// selbst ist hier ein Testdoppel, die Datenbank bleibt aussen vor.

const INTERVAL_MS = 1_000;
const CLOSE_TIMEOUT_MS = 5_000;

// Erfundene Werte, die nie im Log stehen duerfen: sie stehen fuer Personendaten in einer Fehlermeldung.
const FAKE_NAME = 'Erika Beispielfrau (erfunden)';
const FAKE_PHONE = '+49 30 23125 042';

const QUIET: DispatchPassSummary = { dispatched: 0, errored: 0, failures: [] };

interface Deferred {
  readonly promise: Promise<DispatchPassSummary>;
  resolve(): void;
}

function deferred(): Deferred {
  let resolve: () => void = () => undefined;
  const promise = new Promise<DispatchPassSummary>((done) => {
    resolve = () => done(QUIET);
  });
  return { promise, resolve };
}

function capturedLog(): { readonly log: FastifyBaseLogger; readonly lines: string[] } {
  const lines: string[] = [];
  const app = fastify({
    logger: loggerOptions({ level: 'info', stream: { write: (line) => void lines.push(line) } }),
  });
  return { log: app.log, lines };
}

// Ein Makrotask-Schritt: alle bis dahin faelligen Mikrotasks sind gelaufen. Keine Wartezeit.
function settle(): Promise<void> {
  return new Promise((done) => setImmediate(done));
}

// Die geparsten Logzeilen mit dem angegebenen `event`.
function entriesOf(lines: readonly string[], event: string): Record<string, unknown>[] {
  const entries: Record<string, unknown>[] = [];
  for (const line of lines) {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== 'object' || parsed === null) continue;
    if (Reflect.get(parsed, 'event') !== event) continue;
    entries.push(Object.fromEntries(Object.entries(parsed)));
  }
  return entries;
}

function failureEntries(lines: readonly string[]): Record<string, unknown>[] {
  return entriesOf(lines, 'dispatch_pass_failed');
}

// Felder, die pino und der Logaufruf selbst setzen; alles andere waere Nutzlast.
const FRAME_FIELDS = new Set(['level', 'time', 'msg', 'event']);

// Ausser dem Rahmen nur Zahlen: Anzahlen oder Fristen, nie Text aus einem Ereignis oder Fehler.
function onlyNumbersBesidesFrame(entry: Record<string, unknown>): boolean {
  return Object.entries(entry).every(
    ([key, value]) => FRAME_FIELDS.has(key) || typeof value === 'number',
  );
}

function pgError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

// Ein erfundener Name, der wie ein Fehlercode aussieht; er darf nie im Log stehen.
const FAKE_CODE = 'Erika_Beispielfrau';

type DeliveryFailure = DispatchPassSummary['failures'][number];

// Fuenf Grossbuchstaben, also der Form nach fast ein SQLSTATE, aber ein erfundener Name.
const FAKE_SHORT_CODE = 'MEIER';

const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a1';
const OTHER_TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a2';
const THIRD_TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a3';
const ORDER_ID = '7e57e57e-0000-4000-8000-0000000000b1';
const SECOND_EVENT_ID = '7e57e57e-0000-4000-8000-0000000000c4';

const RETRYING: DeliveryFailure = {
  tenantId: TENANT_ID,
  eventId: '7e57e57e-0000-4000-8000-0000000000c1',
  orderId: ORDER_ID,
  eventType: 'order.created',
  moduleKey: 'printing',
  reason: 'handler_failed',
  errorClass: 'other',
  attempts: 2,
  final: false,
  retryAt: new Date('2026-10-06T10:00:20.000Z'),
  booked: true,
};

const FINAL_WITH_SQLSTATE: DeliveryFailure = {
  tenantId: TENANT_ID,
  eventId: '7e57e57e-0000-4000-8000-0000000000c2',
  orderId: null,
  eventType: 'consent.recorded',
  moduleKey: 'printing',
  reason: 'handler_failed',
  errorClass: 'database',
  sqlstate: '23505',
  attempts: 5,
  final: true,
  retryAt: null,
  booked: true,
};

const BLOCKED: DeliveryFailure = {
  tenantId: TENANT_ID,
  eventId: '7e57e57e-0000-4000-8000-0000000000c3',
  orderId: ORDER_ID,
  eventType: 'order.amended',
  moduleKey: null,
  reason: 'blocked_by_failed',
  errorClass: null,
  attempts: 0,
  final: true,
  retryAt: null,
  booked: true,
};

// Alles, was eine Zustell-Zeile ausser dem Rahmen tragen darf: IDs, feste Werte, Zahlen, Zeitpunkt.
const DELIVERY_FIELDS = new Set([
  'tenant_id',
  'event_id',
  'order_id',
  'type',
  'module',
  'reason',
  'error_class',
  'sqlstate',
  'attempts',
  'final',
  'retry_at',
  'booked',
]);

describe('dispatch loop', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('plans the first pass one interval after start and runs nothing before', async () => {
    const ticks = manualTicker();
    const runPass = vi.fn(() => Promise.resolve(QUIET));
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log: capturedLog().log,
      ticker: ticks.ticker,
    });

    expect(ticks.scheduled()).toEqual([]);
    loop.start();
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    expect(runPass).not.toHaveBeenCalled();

    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(1);
    // Nach dem Durchlauf ist genau der naechste geplant.
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);

    await loop.stop();
  });

  it('plans the next pass only after the running one has finished', async () => {
    const ticks = manualTicker();
    const slow = deferred();
    const runPass = vi.fn(() => slow.promise);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log: capturedLog().log,
      ticker: ticks.ticker,
    });

    loop.start();
    const firing = ticks.fire();
    await settle();
    expect(runPass).toHaveBeenCalledTimes(1);
    // Waehrend der Durchlauf laeuft, ist kein weiterer geplant.
    expect(ticks.scheduled()).toEqual([]);

    slow.resolve();
    await firing;
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);

    await loop.stop();
  });

  it('with the real timer: a pass longer than the interval is not overlapped by the next', async () => {
    vi.useFakeTimers();
    const slow = deferred();
    const runPass = vi.fn(() => slow.promise);
    const loop = createDispatchLoop({ intervalMs: INTERVAL_MS, runPass, log: capturedLog().log });

    loop.start();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(runPass).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 5);
    expect(runPass).toHaveBeenCalledTimes(1);

    slow.resolve();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(runPass).toHaveBeenCalledTimes(2);

    const stopping = loop.stop();
    slow.resolve();
    await stopping;
  });

  it('stop cancels the planned pass when none is running', async () => {
    const ticks = manualTicker();
    const runPass = vi.fn(() => Promise.resolve(QUIET));
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log: capturedLog().log,
      ticker: ticks.ticker,
    });

    loop.start();
    await loop.stop();

    expect(ticks.scheduled()).toEqual([]);
    expect(runPass).not.toHaveBeenCalled();
  });

  it('stop waits for the running pass and plans nothing afterwards', async () => {
    const ticks = manualTicker();
    const slow = deferred();
    const runPass = vi.fn(() => slow.promise);
    const { log, lines } = capturedLog();
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
      closeTimeoutMs: CLOSE_TIMEOUT_MS,
    });

    loop.start();
    const firing = ticks.fire();
    await settle();

    let stopped = false;
    const stopping = loop.stop().then(() => {
      stopped = true;
    });
    await settle();
    expect(stopped).toBe(false);

    slow.resolve();
    await stopping;
    await firing;
    expect(stopped).toBe(true);
    expect(ticks.scheduled()).toEqual([]);
    expect(runPass).toHaveBeenCalledTimes(1);
    // Rechtzeitig beendet: keine Warnung.
    expect(entriesOf(lines, 'dispatch_stop_timed_out')).toEqual([]);
  });

  it('stop gives up waiting after the close timeout, and a late-finishing pass plans nothing', async () => {
    vi.useFakeTimers();
    const hanging = deferred();
    const runPass = vi.fn(() => hanging.promise);
    const { log, lines } = capturedLog();
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      closeTimeoutMs: CLOSE_TIMEOUT_MS,
    });

    loop.start();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(runPass).toHaveBeenCalledTimes(1);

    let stopped = false;
    const stopping = loop.stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(CLOSE_TIMEOUT_MS - 1);
    expect(stopped).toBe(false);
    expect(entriesOf(lines, 'dispatch_stop_timed_out')).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await stopping;
    expect(stopped).toBe(true);

    // Das Aufgeben ist sichtbar: eine Warnung, ohne Nutzlast.
    const warnings = entriesOf(lines, 'dispatch_stop_timed_out');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ level: 40 });
    expect(warnings.every(onlyNumbersBesidesFrame)).toBe(true);

    // Der haengende Durchlauf endet doch noch: danach startet keiner mehr.
    hanging.resolve();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 10);
    expect(runPass).toHaveBeenCalledTimes(1);
  });

  it('start after stop does not revive the loop', async () => {
    const ticks = manualTicker();
    const runPass = vi.fn(() => Promise.resolve(QUIET));
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log: capturedLog().log,
      ticker: ticks.ticker,
    });

    loop.start();
    await loop.stop();
    loop.start();

    expect(ticks.scheduled()).toEqual([]);
  });

  it('a pass that throws an AggregateError keeps the loop alive and is logged with counts and codes only', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockRejectedValueOnce(
        new AggregateError(
          [
            pgError(`duplicate key for ${FAKE_NAME}`, '23505'),
            new Error(`timeout calling ${FAKE_PHONE}`),
          ],
          `runDispatchPass: tenant pass failed for ${FAKE_NAME}`,
        ),
      )
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();

    // Die Schleife lebt weiter: der naechste Durchlauf ist geplant und laeuft.
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(2);

    const failures = failureEntries(lines);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ level: 50, failed_tenants: 2, codes: ['23505'] });

    const all = lines.join('');
    expect(all).not.toContain(FAKE_NAME);
    expect(all).not.toContain(FAKE_PHONE);
    expect(all).not.toContain('duplicate key');
    expect(all).not.toContain('timeout calling');

    await loop.stop();
  });

  it('a pass that throws a plain error keeps the loop alive and logs no message', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockRejectedValueOnce(new Error(`scan failed near ${FAKE_NAME}`))
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();
    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(2);

    const failures = failureEntries(lines);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ level: 50 });
    expect(lines.join('')).not.toContain(FAKE_NAME);

    await loop.stop();
  });

  it('a pass with failed deliveries warns with counts only', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockResolvedValueOnce({ dispatched: 3, errored: 2, failures: [] })
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();
    await ticks.fire();

    const warnings = entriesOf(lines, 'dispatch_pass_errored');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ level: 40, dispatched: 3, errored: 2 });
    expect(warnings.every(onlyNumbersBesidesFrame)).toBe(true);
    expect(failureEntries(lines)).toEqual([]);

    await loop.stop();
  });

  it('passes without failed deliveries write nothing to the log', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockResolvedValueOnce(QUIET)
      .mockResolvedValue({ dispatched: 4, errored: 0, failures: [] });
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    expect(runPass).toHaveBeenCalledTimes(2);
    expect(lines).toEqual([]);
  });

  it('writes one line per failed delivery with exactly the allowed fields', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockResolvedValueOnce({
        dispatched: 1,
        errored: 3,
        failures: [RETRYING, FINAL_WITH_SQLSTATE, BLOCKED],
      })
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    const entries = entriesOf(lines, 'dispatch_delivery_failed');
    expect(entries).toHaveLength(3);
    for (const entry of entries) {
      for (const key of Object.keys(entry)) {
        expect(FRAME_FIELDS.has(key) || DELIVERY_FIELDS.has(key)).toBe(true);
      }
    }
    const byEvent = (eventId: string): Record<string, unknown> | undefined =>
      entries.find((e) => e['event_id'] === eventId);

    expect(byEvent(RETRYING.eventId)).toEqual({
      level: 40,
      time: expect.any(Number),
      msg: expect.any(String),
      event: 'dispatch_delivery_failed',
      tenant_id: RETRYING.tenantId,
      event_id: RETRYING.eventId,
      order_id: RETRYING.orderId,
      type: 'order.created',
      module: 'printing',
      reason: 'handler_failed',
      error_class: 'other',
      attempts: 2,
      final: false,
      retry_at: '2026-10-06T10:00:20.000Z',
      booked: true,
    });
    expect(byEvent(FINAL_WITH_SQLSTATE.eventId)).toEqual({
      level: 50,
      time: expect.any(Number),
      msg: expect.any(String),
      event: 'dispatch_delivery_failed',
      tenant_id: FINAL_WITH_SQLSTATE.tenantId,
      event_id: FINAL_WITH_SQLSTATE.eventId,
      order_id: null,
      type: 'consent.recorded',
      module: 'printing',
      reason: 'handler_failed',
      error_class: 'database',
      sqlstate: '23505',
      attempts: 5,
      final: true,
      retry_at: null,
      booked: true,
    });
    expect(byEvent(BLOCKED.eventId)).toMatchObject({
      level: 50,
      module: null,
      reason: 'blocked_by_failed',
      error_class: null,
      attempts: 0,
      final: true,
      retry_at: null,
    });
    expect(byEvent(BLOCKED.eventId)).not.toHaveProperty('sqlstate');

    // Die Sammelzeile bleibt daneben bestehen.
    expect(entriesOf(lines, 'dispatch_pass_errored')).toHaveLength(1);
  });

  it('a handler failure whose booking failed is logged as unbooked, as a warning', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const unbooked: DeliveryFailure = {
      ...RETRYING,
      attempts: 0,
      retryAt: null,
      booked: false,
    };
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockRejectedValueOnce(
        new DispatchPassError(
          [pgError(`lock timeout near ${FAKE_NAME}`, '55P03')],
          { dispatched: 0, errored: 1, failures: [unbooked] },
          [{ tenantId: TENANT_ID, errorClass: 'database', sqlstate: '55P03' }],
        ),
      )
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();
    await loop.stop();

    expect(entriesOf(lines, 'dispatch_delivery_failed')).toEqual([
      {
        level: 40,
        time: expect.any(Number),
        msg: expect.any(String),
        event: 'dispatch_delivery_failed',
        tenant_id: TENANT_ID,
        event_id: RETRYING.eventId,
        order_id: ORDER_ID,
        type: 'order.created',
        module: 'printing',
        reason: 'handler_failed',
        error_class: 'other',
        attempts: 0,
        final: false,
        retry_at: null,
        booked: false,
      },
    ]);
    expect(entriesOf(lines, 'dispatch_tenant_failed')).toMatchObject([
      { tenant_id: TENANT_ID, error_class: 'database', sqlstate: '55P03' },
    ]);
    expect(lines.join('')).not.toContain(FAKE_NAME);
  });

  it('a pass that throws with a code that is no SQLSTATE does not write that code', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockRejectedValueOnce(Object.assign(new Error('scan failed'), { code: FAKE_CODE }))
      .mockRejectedValueOnce(
        new AggregateError(
          [pgError('duplicate key', '23505'), Object.assign(new Error('x'), { code: FAKE_CODE })],
          'runDispatchPass: tenant pass failed',
        ),
      )
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    const failures = failureEntries(lines);
    expect(failures).toHaveLength(2);
    expect(failures[0]).toMatchObject({ level: 50, codes: [] });
    expect(failures[1]).toMatchObject({ level: 50, failed_tenants: 2, codes: ['23505'] });
    const all = lines.join('');
    expect(all).not.toContain(FAKE_CODE);
    expect(all).not.toContain('Erika');
  });

  it('a pass that fails for one tenant still logs the failed deliveries of the others and each failed tenant', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockRejectedValueOnce(
        new DispatchPassError(
          [
            pgError(`terminating connection near ${FAKE_NAME}`, '57P01'),
            new Error(`entitlement lookup for ${FAKE_PHONE}`),
          ],
          { dispatched: 1, errored: 1, failures: [RETRYING] },
          [
            { tenantId: OTHER_TENANT_ID, errorClass: 'database', sqlstate: '57P01' },
            { tenantId: THIRD_TENANT_ID, errorClass: 'other' },
          ],
        ),
      )
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await loop.stop();

    // Der gebuchte Fehlschlag des anderen Tenants geht nicht verloren.
    const deliveries = entriesOf(lines, 'dispatch_delivery_failed');
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({
      level: 40,
      tenant_id: TENANT_ID,
      event_id: RETRYING.eventId,
      reason: 'handler_failed',
    });

    // Je gescheitertem Tenant eine Zeile mit genau ID, Klasse und hoechstens dem SQLSTATE.
    const tenants = entriesOf(lines, 'dispatch_tenant_failed');
    expect(tenants).toEqual([
      {
        level: 50,
        time: expect.any(Number),
        msg: expect.any(String),
        event: 'dispatch_tenant_failed',
        tenant_id: OTHER_TENANT_ID,
        error_class: 'database',
        sqlstate: '57P01',
      },
      {
        level: 50,
        time: expect.any(Number),
        msg: expect.any(String),
        event: 'dispatch_tenant_failed',
        tenant_id: THIRD_TENANT_ID,
        error_class: 'other',
      },
    ]);

    // Die Sammelzeile bleibt.
    const failures = failureEntries(lines);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ level: 50, failed_tenants: 2, codes: ['57P01'] });

    const all = lines.join('');
    for (const fragment of [
      FAKE_NAME,
      FAKE_PHONE,
      'terminating connection',
      'entitlement lookup',
    ]) {
      expect(all).not.toContain(fragment);
    }
  });

  it('keeps the fixed network codes visible in the pass failure line, and no other non-SQLSTATE code', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockRejectedValueOnce(Object.assign(new Error('connect failed'), { code: 'ECONNREFUSED' }))
      .mockRejectedValueOnce(Object.assign(new Error('write failed'), { code: 'EPIPE' }))
      .mockRejectedValueOnce(Object.assign(new Error('lookup failed'), { code: FAKE_SHORT_CODE }))
      .mockRejectedValueOnce(
        new AggregateError(
          [
            Object.assign(new Error('a'), { code: 'ECONNREFUSED' }),
            Object.assign(new Error('b'), { code: 'ECONNRESET' }),
            Object.assign(new Error('c'), { code: 'ETIMEDOUT' }),
            Object.assign(new Error('d'), { code: 'ENOTFOUND' }),
            Object.assign(new Error('e'), { code: 'EHOSTUNREACH' }),
            pgError('duplicate key', '23505'),
            Object.assign(new Error('f'), { code: 'EPIPE' }),
            Object.assign(new Error('g'), { code: FAKE_SHORT_CODE }),
            Object.assign(new Error('h'), { code: FAKE_CODE }),
          ],
          'runDispatchPass: tenant pass failed',
        ),
      )
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    for (let pass = 0; pass < 4; pass += 1) await ticks.fire();
    await loop.stop();

    const failures = failureEntries(lines);
    expect(failures).toHaveLength(4);
    expect(failures[0]).toMatchObject({ codes: ['ECONNREFUSED'] });
    expect(failures[1]).toMatchObject({ codes: [] });
    expect(failures[2]).toMatchObject({ codes: [] });
    expect(failures[3]).toMatchObject({
      failed_tenants: 9,
      codes: ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', '23505'],
    });
    const all = lines.join('');
    expect(all).not.toContain('EPIPE');
    expect(all).not.toContain(FAKE_SHORT_CODE);
    expect(all).not.toContain(FAKE_CODE);
  });

  it('a log line that cannot be written does not stop the other lines or the next pass', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    // Das Loggen der ersten Zustell-Zeile scheitert; alles andere schreibt normal.
    const realWarn = log.warn.bind(log);
    let broken = false;
    vi.spyOn(log, 'warn').mockImplementation((...args: unknown[]) => {
      const [fields] = args;
      if (
        !broken &&
        typeof fields === 'object' &&
        fields !== null &&
        Reflect.get(fields, 'event') === 'dispatch_delivery_failed'
      ) {
        broken = true;
        throw new Error('log stream closed');
      }
      Reflect.apply(realWarn, log, args);
    });
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockResolvedValueOnce({
        dispatched: 0,
        errored: 3,
        failures: [RETRYING, { ...RETRYING, eventId: SECOND_EVENT_ID }, FINAL_WITH_SQLSTATE],
      })
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();

    expect(broken).toBe(true);
    const written = entriesOf(lines, 'dispatch_delivery_failed').map((e) => e['event_id']);
    expect(written).toEqual([SECOND_EVENT_ID, FINAL_WITH_SQLSTATE.eventId]);
    // Der naechste Durchlauf ist geplant und laeuft.
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(2);

    await loop.stop();
  });
});
