import type { TimerNotice, TimerPassSummary } from '@fluvo/core';
import { fastify, type FastifyBaseLogger } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { loggerOptions } from '../src/logger.js';
import { createTimerLoop, type TimerDelivery, type TimerLoopFailure } from '../src/timer-loop.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Takt eines Moduls im Serverprozess (ADR 0056 Punkt 5, Regel 1): kein eigener Dienst, eine Schleife neben den Routen.
// Der erste Durchlauf kommt nach einem Takt, der naechste wird erst geplant, wenn der vorige fertig ist. Ein werfender
// Durchlauf beendet die Schleife nicht und steht ohne Personendaten im Log. Meldungen, Logzeilen und gescheiterte
// Restaurants der Module gibt der Durchlauf sofort weiter, je Restaurant nach dessen Lauf; sie gehen einzeln an Log und
// Meldeweg (ADR 0060), nur mit Kennungen, Code, HTTP-Status und SQLSTATE. Das Ergebnis des Durchlaufs gibt die Schleife
// nicht noch einmal weiter. Der Durchlauf ist ein Testdoppel, die Datenbank bleibt aussen vor.

const INTERVAL_MS = 30_000;
const FAKE_NAME = 'Erika Beispielfrau (erfunden)';
const TENANT_A = '7e57e57e-0000-4000-8000-0000000005a1';
const TENANT_B = '7e57e57e-0000-4000-8000-0000000005a2';

const QUIET: TimerPassSummary = {
  runs: [{ moduleKey: 'voice', timer: 'voice_sync', tenants: 0, stopped: false }],
  notices: [],
  failures: [],
};

function capturedLog(): { readonly log: FastifyBaseLogger; readonly lines: string[] } {
  const lines: string[] = [];
  const app = fastify({
    logger: loggerOptions({ level: 'info', stream: { write: (line) => void lines.push(line) } }),
  });
  return { log: app.log, lines };
}

function loopWith(
  runPass: (deliver: TimerDelivery) => Promise<TimerPassSummary>,
  extra: {
    readonly log?: FastifyBaseLogger;
    readonly onNotice?: (notice: TimerNotice) => void;
    readonly onFailure?: (failure: TimerLoopFailure) => void;
  } = {},
) {
  const ticks = manualTicker();
  const loop = createTimerLoop({
    intervalMs: INTERVAL_MS,
    runPass,
    log: extra.log ?? capturedLog().log,
    ticker: ticks.ticker,
    ...(extra.onNotice === undefined ? {} : { onNotice: extra.onNotice }),
    ...(extra.onFailure === undefined ? {} : { onFailure: extra.onFailure }),
  });
  return { ticks, loop };
}

describe('timer loop', () => {
  it('runs first after one interval, then each pass planned after the previous one', async () => {
    const runPass = vi.fn<() => Promise<TimerPassSummary>>().mockResolvedValue(QUIET);
    const { ticks, loop } = loopWith(runPass);

    expect(ticks.scheduled()).toEqual([]);
    loop.start();
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(1);
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await loop.stop();
    expect(ticks.scheduled()).toEqual([]);
  });

  it('a pass that throws is logged without its text, reported, and the loop goes on', async () => {
    const { log, lines } = capturedLog();
    const failures: TimerLoopFailure[] = [];
    const runPass = vi
      .fn<() => Promise<TimerPassSummary>>()
      .mockRejectedValueOnce(Object.assign(new Error(`kaputt bei ${FAKE_NAME}`), { code: '57P01' }))
      .mockResolvedValue(QUIET);
    const { ticks, loop } = loopWith(runPass, {
      log,
      onFailure: (failure) => void failures.push(failure),
    });

    loop.start();
    await ticks.fire();
    expect(failures).toEqual([{ reason: 'pass_failed', sqlstate: '57P01' }]);
    expect(lines.join('')).not.toContain(FAKE_NAME);
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(2);
    await loop.stop();
  });

  it('hands each notice and each failed restaurant on, one by one, with ids and codes only', async () => {
    const { log, lines } = capturedLog();
    const notices: TimerNotice[] = [];
    const failures: TimerLoopFailure[] = [];
    const summary: TimerPassSummary = {
      runs: [{ moduleKey: 'voice', timer: 'voice_sync', tenants: 3, stopped: false }],
      notices: [
        {
          moduleKey: 'voice',
          timer: 'voice_sync',
          tenantId: TENANT_A,
          code: 'server_error',
          httpStatus: 503,
        },
      ],
      failures: [
        {
          reason: 'tenant_failed',
          moduleKey: 'voice',
          timer: 'voice_sync',
          tenantId: TENANT_B,
          errorClass: 'database',
          sqlstate: '40001',
        },
        {
          reason: 'scan_failed',
          moduleKey: 'voice',
          timer: 'voice_sync',
          errorClass: 'other',
        },
      ],
    };
    const { ticks, loop } = loopWith(
      async (deliver) => {
        for (const notice of summary.notices) await deliver.notice(notice);
        for (const failure of summary.failures) deliver.failure(failure);
        return summary;
      },
      {
        log,
        onNotice: (notice) => void notices.push(notice),
        onFailure: (failure) => void failures.push(failure),
      },
    );

    loop.start();
    await ticks.fire();
    await loop.stop();

    expect(notices).toEqual(summary.notices);
    expect(failures).toEqual([
      {
        reason: 'tenant_failed',
        moduleKey: 'voice',
        timer: 'voice_sync',
        tenantId: TENANT_B,
        sqlstate: '40001',
      },
      { reason: 'scan_failed', moduleKey: 'voice', timer: 'voice_sync' },
    ]);
    // Je Meldung und je gescheitertem Restaurant eine Logzeile, nur mit Kennungen und Codes.
    const logged = lines.map((line): unknown => JSON.parse(line));
    expect(logged).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: 'timer_notice',
          module: 'voice',
          timer: 'voice_sync',
          tenant_id: TENANT_A,
          code: 'server_error',
          http_status: 503,
        }),
        expect.objectContaining({
          event: 'timer_tenant_failed',
          module: 'voice',
          timer: 'voice_sync',
          tenant_id: TENANT_B,
          error_class: 'database',
          sqlstate: '40001',
        }),
      ]),
    );
  });

  it('what a restaurant hands on goes to log and report path at once; the summary is not handed on again', async () => {
    const { log, lines } = capturedLog();
    const reached: string[] = [];
    const notice: TimerNotice = {
      moduleKey: 'voice',
      timer: 'voice_sync',
      tenantId: TENANT_A,
      code: 'server_error',
    };
    const failure = {
      reason: 'tenant_failed',
      moduleKey: 'voice',
      timer: 'voice_sync',
      tenantId: TENANT_B,
      errorClass: 'other',
    } as const;
    const { ticks, loop } = loopWith(
      async (deliver) => {
        await deliver.notice(notice);
        deliver.failure(failure);
        reached.push(`lines so far: ${lines.length}`);
        return { runs: [], notices: [notice], failures: [failure] };
      },
      {
        log,
        onNotice: (n) => void reached.push(`notice ${n.tenantId}`),
        onFailure: (f) => void reached.push(`failure ${'tenantId' in f ? f.tenantId : ''}`),
      },
    );

    loop.start();
    await ticks.fire();
    await loop.stop();

    expect(reached).toEqual([`notice ${TENANT_A}`, `failure ${TENANT_B}`, 'lines so far: 2']);
    expect(lines).toHaveLength(2);
  });

  it('writes the log lines of a pass at their level, with ids, code and HTTP status only', async () => {
    const { log, lines } = capturedLog();
    const summary: TimerPassSummary = {
      runs: [],
      notices: [],
      failures: [],
      logs: [
        {
          moduleKey: 'voice',
          timer: 'voice_sync',
          tenantId: TENANT_A,
          level: 'warn',
          code: 'server_error',
          httpStatus: 503,
        },
        {
          moduleKey: 'voice',
          timer: 'voice_sync',
          tenantId: TENANT_B,
          level: 'info',
          code: 'retired',
          count: 3,
        },
      ],
    };
    const { ticks, loop } = loopWith(
      (deliver) => {
        for (const note of summary.logs ?? []) deliver.log(note);
        return Promise.resolve(summary);
      },
      { log },
    );

    loop.start();
    await ticks.fire();
    await loop.stop();

    const logged = lines.map((line): unknown => JSON.parse(line));
    expect(logged).toEqual([
      expect.objectContaining({
        level: 40,
        event: 'timer_tenant_note',
        module: 'voice',
        timer: 'voice_sync',
        tenant_id: TENANT_A,
        code: 'server_error',
        http_status: 503,
      }),
      expect.objectContaining({
        level: 30,
        event: 'timer_tenant_note',
        module: 'voice',
        timer: 'voice_sync',
        tenant_id: TENANT_B,
        code: 'retired',
        count: 3,
      }),
    ]);
  });

  it('a throwing report hook stops neither the other reports nor the next pass', async () => {
    const reached: string[] = [];
    const summary: TimerPassSummary = {
      runs: [],
      notices: [
        { moduleKey: 'voice', timer: 'voice_sync', tenantId: TENANT_A, code: 'lease_lost' },
        { moduleKey: 'voice', timer: 'voice_sync', tenantId: TENANT_B, code: 'lease_lost' },
      ],
      failures: [],
    };
    const { ticks, loop } = loopWith(
      async (deliver) => {
        for (const notice of summary.notices) await deliver.notice(notice);
        return summary;
      },
      {
        onNotice: (notice) => {
          reached.push(notice.tenantId);
          throw new Error('Meldeweg kaputt');
        },
      },
    );

    loop.start();
    await ticks.fire();
    expect(reached).toEqual([TENANT_A, TENANT_B]);
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await loop.stop();
  });

  it('stop waits for a running pass and plans none afterwards', async () => {
    let release: (summary: TimerPassSummary) => void = () => undefined;
    const running = new Promise<TimerPassSummary>((done) => {
      release = done;
    });
    const { ticks, loop } = loopWith(() => running);

    loop.start();
    const firing = ticks.fire();
    let stopped = false;
    const stopping = loop.stop().then(() => {
      stopped = true;
    });
    await new Promise((done) => setImmediate(done));
    expect(stopped).toBe(false);

    release(QUIET);
    await stopping;
    await firing;
    expect(stopped).toBe(true);
    expect(ticks.scheduled()).toEqual([]);
  });
});
