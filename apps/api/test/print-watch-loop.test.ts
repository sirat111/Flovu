import type { OverduePrintJob } from '@fluvo/module-printing';
import { fastify, type FastifyBaseLogger } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { ServerErrorContext } from '../src/error-report/point.js';
import { loggerOptions } from '../src/logger.js';
import { createPrintWatchLoop } from '../src/print-watch-loop.js';
import type { PrintWatchPassResult } from '../src/print-watch-pass.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Waechter-Takt des Drucks im Serverprozess (Regel 1, ADR 0060): Ein Bon, der seit zwei Minuten auf den Drucker wartet,
// geht einmal als `server.print_job_waiting` an den Meldeweg, mit Restaurant, Bestellung und der vermutlichen Ursache;
// der naechste Takt meldet ihn nicht noch einmal. Ein stummer Drucker ohne wartenden Bon ist kein Fall fuer den
// Meldeweg — der Durchlauf liefert dann keinen Auftrag. Ein gescheiterter Durchlauf oder ein gescheitertes Restaurant
// geht als `server.print_watch_failed` hinaus, ohne Text aus dem Fehler, und der Takt laeuft weiter. Der Durchlauf
// ist ein Testdoppel, der Takt wird von Hand weitergeschaltet; keine Datenbank.

const INITIAL_DELAY_MS = 30_000;
const INTERVAL_MS = 30_000;

const FAKE_NAME = 'Erika Beispielfrau (erfunden)';
const FAKE_PHONE = '+49 30 23125 471';
const TENANT_ID = '7e57e57e-0000-4000-8000-0000000004b1';
const OTHER_TENANT_ID = '7e57e57e-0000-4000-8000-0000000004b2';

function testId(n: number): string {
  return `7e57e57e-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

function overdue(
  n: number,
  errorType: OverduePrintJob['errorType'] = 'printer_silent',
  tenantId = TENANT_ID,
): OverduePrintJob {
  return { jobId: testId(0x1000 + n), tenantId, orderId: testId(0x2000 + n), errorType };
}

function passOf(
  overdueJobs: readonly OverduePrintJob[],
  failedTenants: PrintWatchPassResult['failedTenants'] = [],
  tenantCount = 2,
): PrintWatchPassResult {
  return { overdue: overdueJobs, failedTenants, tenantCount };
}

const QUIET = passOf([]);

type ServerCall = [kind: string, error: unknown, context: ServerErrorContext | undefined];

function capturedLog(): { readonly log: FastifyBaseLogger; readonly lines: string[] } {
  const lines: string[] = [];
  const app = fastify({
    logger: loggerOptions({ level: 'info', stream: { write: (line) => void lines.push(line) } }),
  });
  return { log: app.log, lines };
}

const LogLineSchema = z.record(z.string(), z.unknown());

function eventLines(lines: readonly string[], event: string): Array<Record<string, unknown>> {
  return lines
    .map((line) => LogLineSchema.parse(JSON.parse(line)))
    .filter((line) => line['event'] === event);
}

function pgError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

function loopWith(
  runPass: () => Promise<PrintWatchPassResult>,
  log: FastifyBaseLogger = capturedLog().log,
) {
  const ticks = manualTicker();
  const calls: ServerCall[] = [];
  const loop = createPrintWatchLoop({
    initialDelayMs: INITIAL_DELAY_MS,
    intervalMs: INTERVAL_MS,
    runPass,
    log,
    ticker: ticks.ticker,
    report: {
      server: (kind, error, context) => void calls.push([kind, error, context]),
    },
  });
  return { ticks, loop, calls };
}

function waitingReport(job: OverduePrintJob): ServerCall {
  return [
    'server.print_job_waiting',
    null,
    {
      route: 'none',
      tenantId: job.tenantId,
      orderId: job.orderId,
      module: 'printing',
      errorType: job.errorType,
    },
  ];
}

describe('print watch loop', () => {
  it('runs first after the delay, then in its interval, each planned after the previous pass', async () => {
    const runPass = vi.fn<() => Promise<PrintWatchPassResult>>().mockResolvedValue(QUIET);
    const { ticks, loop } = loopWith(runPass);

    expect(ticks.scheduled()).toEqual([]);
    loop.start();
    expect(ticks.scheduled()).toEqual([INITIAL_DELAY_MS]);
    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(1);
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(2);

    await loop.stop();
    expect(ticks.scheduled()).toEqual([]);
  });

  it('reports a job waiting for a silent printer exactly once, with restaurant and order', async () => {
    const job = overdue(1, 'printer_silent');
    const runPass = vi.fn<() => Promise<PrintWatchPassResult>>().mockResolvedValue(passOf([job]));
    const { ticks, loop, calls } = loopWith(runPass);

    loop.start();
    await ticks.fire();
    expect(calls).toEqual([waitingReport(job)]);

    await ticks.fire();
    await ticks.fire();
    await loop.stop();
    expect(calls).toEqual([waitingReport(job)]);
  });

  it('reports nothing while no job is overdue', async () => {
    const runPass = vi.fn<() => Promise<PrintWatchPassResult>>().mockResolvedValue(QUIET);
    const { ticks, loop, calls } = loopWith(runPass);

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    expect(runPass).toHaveBeenCalledTimes(2);
    expect(calls).toEqual([]);
  });

  it.each(['job_waiting', 'paper_out', 'cover_open', 'printer_fault', 'printer_revoked'] as const)(
    'passes the cause %s on with the report',
    async (errorType) => {
      const job = overdue(2, errorType);
      const { ticks, loop, calls } = loopWith(() => Promise.resolve(passOf([job])));

      loop.start();
      await ticks.fire();
      await loop.stop();

      expect(calls).toEqual([waitingReport(job)]);
    },
  );

  it('reports every job of every restaurant once, and a newly overdue one in a later pass', async () => {
    const first = overdue(3, 'paper_out');
    const other = overdue(4, 'job_waiting', OTHER_TENANT_ID);
    const later = overdue(5, 'paper_out');
    const runPass = vi
      .fn<() => Promise<PrintWatchPassResult>>()
      .mockResolvedValueOnce(passOf([first, other]))
      .mockResolvedValue(passOf([first, other, later]));
    const { ticks, loop, calls } = loopWith(runPass);

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    expect(calls).toEqual([waitingReport(first), waitingReport(other), waitingReport(later)]);
  });

  it('forgets a job once it no longer waits, and reports it again should it wait again', async () => {
    const job = overdue(6, 'cover_open');
    const runPass = vi
      .fn<() => Promise<PrintWatchPassResult>>()
      .mockResolvedValueOnce(passOf([job]))
      .mockResolvedValueOnce(QUIET)
      .mockResolvedValue(passOf([job]));
    const { ticks, loop, calls } = loopWith(runPass);

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    expect(calls).toEqual([waitingReport(job), waitingReport(job)]);
  });

  it('remembers at most a thousand reported jobs, and still reports each overdue job once', async () => {
    const jobs = Array.from({ length: 1_001 }, (_unused, n) => overdue(n, 'job_waiting'));
    const runPass = vi.fn<() => Promise<PrintWatchPassResult>>().mockResolvedValue(passOf(jobs));
    const { ticks, loop, calls } = loopWith(runPass);

    loop.start();
    await ticks.fire();
    expect(calls).toHaveLength(1_001);
    expect(new Set(calls.map((call) => call[2]?.orderId)).size).toBe(1_001);

    await ticks.fire();
    await loop.stop();
    // Ueber dem Deckel darf hoechstens ein Auftrag ein zweites Mal gemeldet werden.
    expect(calls.length).toBeLessThanOrEqual(1_002);
  });

  it('a restaurant that fails for a pass keeps its reported jobs and does not report them again', async () => {
    const atFailing = overdue(9, 'paper_out', TENANT_ID);
    const atOther = overdue(10, 'job_waiting', OTHER_TENANT_ID);
    const runPass = vi
      .fn<() => Promise<PrintWatchPassResult>>()
      .mockResolvedValueOnce(passOf([atFailing, atOther]))
      .mockResolvedValueOnce(
        passOf([atOther], [{ tenantId: TENANT_ID, error: pgError('deadlock', '40P01') }]),
      )
      .mockResolvedValue(passOf([atFailing, atOther]));
    const { ticks, loop, calls } = loopWith(runPass);

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    expect(calls.filter((call) => call[0] === 'server.print_job_waiting')).toEqual([
      waitingReport(atFailing),
      waitingReport(atOther),
    ]);
  });

  it('remembers up to a thousand jobs per restaurant: a flood at one does not repeat the reports of another', async () => {
    const flood = Array.from({ length: 1_001 }, (_unused, n) => overdue(n, 'job_waiting'));
    const other = overdue(5_000, 'cover_open', OTHER_TENANT_ID);
    const runPass = vi
      .fn<() => Promise<PrintWatchPassResult>>()
      .mockResolvedValue(passOf([...flood, other]));
    const { ticks, loop, calls } = loopWith(runPass);

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    expect(calls.filter((call) => call[2]?.tenantId === OTHER_TENANT_ID)).toEqual([
      waitingReport(other),
    ]);
  });

  it('a pass that finds no restaurant at all is reported as no_tenants', async () => {
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<PrintWatchPassResult>>()
      .mockResolvedValue(passOf([], [], 0));
    const { ticks, loop, calls } = loopWith(runPass, log);

    loop.start();
    await ticks.fire();
    await loop.stop();

    expect(calls).toEqual([
      ['server.print_watch_failed', null, { route: 'none', errorType: 'no_tenants' }],
    ]);
    expect(lines.some((line) => line.includes('print_watch_no_tenants'))).toBe(true);
  });

  it('a throwing pass is reported without text from the error, and the loop goes on', async () => {
    const { log, lines } = capturedLog();
    const job = overdue(7, 'printer_silent');
    const runPass = vi
      .fn<() => Promise<PrintWatchPassResult>>()
      .mockRejectedValueOnce(
        pgError(`connection lost near ${FAKE_PHONE} for ${FAKE_NAME}`, '57P01'),
      )
      .mockRejectedValueOnce(new Error(FAKE_NAME))
      .mockResolvedValue(passOf([job]));
    const { ticks, loop, calls } = loopWith(runPass, log);

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    expect(runPass).toHaveBeenCalledTimes(3);
    expect(calls).toEqual([
      [
        'server.print_watch_failed',
        expect.any(Error),
        expect.objectContaining({ route: 'none', errorType: 'pass_failed', errorCode: '57P01' }),
      ],
      [
        'server.print_watch_failed',
        expect.any(Error),
        expect.objectContaining({ route: 'none', errorType: 'pass_failed' }),
      ],
      waitingReport(job),
    ]);
    expect(calls[1]?.[2]).not.toHaveProperty('errorCode');
    const logged = lines.join('\n');
    expect(logged).not.toContain(FAKE_NAME);
    expect(logged).not.toContain(FAKE_PHONE);
    expect(eventLines(lines, 'print_watch_pass_failed').map((line) => line['err'])).toEqual([
      expect.objectContaining({ type: 'Error', code: '57P01', message: '[redacted]' }),
      expect.objectContaining({ type: 'Error', message: '[redacted]' }),
    ]);
  });

  it('reports each failed restaurant with its id, and still the jobs of the others', async () => {
    const job = overdue(8, 'paper_out', OTHER_TENANT_ID);
    const runPass = vi
      .fn<() => Promise<PrintWatchPassResult>>()
      .mockResolvedValue(
        passOf([job], [{ tenantId: TENANT_ID, sqlstate: '40001', error: pgError('x', '40001') }]),
      );
    const { ticks, loop, calls } = loopWith(runPass);

    loop.start();
    await ticks.fire();
    await loop.stop();

    expect(calls).toEqual(
      expect.arrayContaining([
        waitingReport(job),
        [
          'server.print_watch_failed',
          expect.any(Error),
          expect.objectContaining({
            route: 'none',
            errorType: 'tenant_failed',
            tenantId: TENANT_ID,
            errorCode: '40001',
          }),
        ],
      ]),
    );
    expect(calls).toHaveLength(2);
  });

  it('a failed restaurant is traceable: its log line carries the type of the error, the report the error itself', async () => {
    class SerializationFailure extends Error {}
    const failure = Object.assign(
      new SerializationFailure(`could not serialize for ${FAKE_NAME} ${FAKE_PHONE}`),
      { code: '40001' },
    );
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<PrintWatchPassResult>>()
      .mockResolvedValue(passOf([], [{ tenantId: TENANT_ID, sqlstate: '40001', error: failure }]));
    const { ticks, loop, calls } = loopWith(runPass, log);

    loop.start();
    await ticks.fire();
    await loop.stop();

    expect(calls).toEqual([
      [
        'server.print_watch_failed',
        failure,
        { route: 'none', errorType: 'tenant_failed', tenantId: TENANT_ID, errorCode: '40001' },
      ],
    ]);
    expect(eventLines(lines, 'print_watch_tenant_failed')).toEqual([
      expect.objectContaining({
        tenant_id: TENANT_ID,
        sqlstate: '40001',
        err: expect.objectContaining({
          type: 'SerializationFailure',
          code: '40001',
          message: '[redacted]',
        }),
      }),
    ]);
    const logged = lines.join('\n');
    expect(logged).not.toContain(FAKE_NAME);
    expect(logged).not.toContain(FAKE_PHONE);
  });

  it('reports a waiting job again when its cause changes, but not while the cause stays', async () => {
    const paperOut = overdue(11, 'paper_out');
    const coverOpen = { ...paperOut, errorType: 'cover_open' } as const;
    const runPass = vi
      .fn<() => Promise<PrintWatchPassResult>>()
      .mockResolvedValueOnce(passOf([paperOut]))
      .mockResolvedValueOnce(passOf([paperOut]))
      .mockResolvedValueOnce(passOf([coverOpen]))
      .mockResolvedValue(passOf([coverOpen]));
    const { ticks, loop, calls } = loopWith(runPass);

    loop.start();
    for (let pass = 0; pass < 4; pass += 1) await ticks.fire();
    await loop.stop();

    expect(calls).toEqual([waitingReport(paperOut), waitingReport(coverOpen)]);
  });

  it('reports no_tenants once while no restaurant is found, and again after restaurants were found', async () => {
    const { log, lines } = capturedLog();
    const none = passOf([], [], 0);
    const runPass = vi
      .fn<() => Promise<PrintWatchPassResult>>()
      .mockResolvedValueOnce(none)
      .mockResolvedValueOnce(none)
      .mockResolvedValueOnce(none)
      .mockResolvedValueOnce(QUIET)
      .mockResolvedValue(none);
    const { ticks, loop, calls } = loopWith(runPass, log);
    const noTenants: ServerCall = [
      'server.print_watch_failed',
      null,
      { route: 'none', errorType: 'no_tenants' },
    ];

    loop.start();
    for (let pass = 0; pass < 3; pass += 1) await ticks.fire();
    expect(calls).toEqual([noTenants]);
    expect(eventLines(lines, 'print_watch_no_tenants')).toHaveLength(1);

    for (let pass = 0; pass < 3; pass += 1) await ticks.fire();
    await loop.stop();

    expect(calls).toEqual([noTenants, noTenants]);
    expect(eventLines(lines, 'print_watch_no_tenants')).toHaveLength(2);
  });

  it('stop waits for a running pass and plans nothing afterwards', async () => {
    let release: () => void = () => undefined;
    const running = new Promise<PrintWatchPassResult>((done) => {
      release = () => done(QUIET);
    });
    const runPass = vi.fn<() => Promise<PrintWatchPassResult>>().mockReturnValue(running);
    const { ticks, loop } = loopWith(runPass);

    loop.start();
    const firing = ticks.fire();
    let stopped = false;
    const stopping = loop.stop().then(() => {
      stopped = true;
    });
    await new Promise((done) => setImmediate(done));
    expect(stopped).toBe(false);
    release();
    await stopping;
    await firing;
    expect(stopped).toBe(true);
    expect(ticks.scheduled()).toEqual([]);
  });

  it('stop before the first pass ends the loop without running it', async () => {
    const runPass = vi.fn<() => Promise<PrintWatchPassResult>>().mockResolvedValue(QUIET);
    const { ticks, loop } = loopWith(runPass);

    loop.start();
    await loop.stop();

    expect(ticks.scheduled()).toEqual([]);
    expect(runPass).not.toHaveBeenCalled();
  });
});
