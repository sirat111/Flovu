import { randomUUID } from 'node:crypto';
import { createEventRegistry, type ModuleTimer } from '@fluvo/core';
import { createFakeAgentAdmin } from '@fluvo/module-voice/testing';
import type { ErrorReport } from '@fluvo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { createModuleRegistry } from '../src/modules.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Verdrahtung der Takte der Module in `buildApp` (ADR 0056 Punkt 5): eingeschaltet startet jeder Takt mit `ready` in
// seinem eigenen Abstand und endet mit `close`; ohne Angabe laeuft keiner, damit inject()-Tests keine
// Hintergrund-Schleife mitziehen. Der Druck-Takt laeuft immer mit, der Abgleich-Takt der Telefon-KI kommt nur mit
// Einstellungen fuer den Abgleich. Was der Druck-Takt meldet, geht als `server.print_unacknowledged_skipped`, was
// der Takt des Moduls `voice` meldet, geht als `server.voice_sync_failed` an den Meldeweg (ADR 0060), nur mit
// Restaurant, Code und Modul, nie mit Text aus einem Fehler. Kein Takt erreicht hier die Datenbank: Die Takte sind
// Testdoppel.

const FAKE_NAME = 'Erika Beispielfrau (erfunden)';
const TENANT_A = '7e57e57e-0000-4000-8000-0000000006a1';
const TENANT_B = '7e57e57e-0000-4000-8000-0000000006a2';

function voiceRegistry(timer: Partial<ModuleTimer>) {
  const registry = createEventRegistry();
  registry.module('voice', (ctx) => {
    ctx.timers.every({
      name: 'voice_sync',
      intervalMs: 30_000,
      listTenants: () => Promise.resolve([]),
      runTenant: () => Promise.resolve({}),
      ...timer,
    });
  });
  return registry;
}

const VOICE_SYNC = {
  deps: {
    admin: createFakeAgentAdmin(),
    serverBaseUrl: 'https://fluvo-test.invalid',
    autoPublish: 'off',
    now: () => new Date('2026-12-04T09:00:00.000Z'),
    newLeaseToken: () => randomUUID(),
  },
  listDueTenants: () => Promise.resolve([]),
} as const;

describe('buildApp timers option', () => {
  it('runs no timer loop without the option, even with sync settings', async () => {
    const ticks = manualTicker();
    const app = buildApp({
      dispatch: {
        intervalMs: 1_000,
        ticker: ticks.ticker,
      },
      registry: createModuleRegistry({ voice: { sync: VOICE_SYNC } }),
    });
    try {
      await app.ready();
      expect(ticks.scheduled()).toEqual([1_000]);
    } finally {
      await app.close();
    }
  });

  it('without sync settings the server runs the print timer alone, every five seconds', async () => {
    const ticks = manualTicker();
    const app = buildApp({ timers: { ticker: ticks.ticker } });
    try {
      await app.ready();
      expect(ticks.scheduled()).toEqual([5_000]);
    } finally {
      await app.close();
    }
  });

  it('with sync settings the voice sync starts beside it on ready, every 30 seconds, and both stop on close', async () => {
    const ticks = manualTicker();
    const app = buildApp({
      timers: {
        ticker: ticks.ticker,
      },
      registry: createModuleRegistry({ voice: { sync: VOICE_SYNC } }),
    });
    expect(ticks.scheduled()).toEqual([]);
    await app.ready();
    expect([...ticks.scheduled()].sort((x, y) => x - y)).toEqual([5_000, 30_000]);
    await app.close();
    expect(ticks.scheduled()).toEqual([]);
  });

  it('each timer of the registry gets its own interval', async () => {
    const ticks = manualTicker();
    const registry = voiceRegistry({});
    registry.module('alpha', (ctx) => {
      ctx.timers.every({
        name: 'alpha_watch',
        intervalMs: 60_000,
        listTenants: () => Promise.resolve([]),
        runTenant: () => Promise.resolve({}),
      });
    });
    const app = buildApp({ timers: { ticker: ticks.ticker }, registry });
    try {
      await app.ready();
      expect([...ticks.scheduled()].sort((x, y) => x - y)).toEqual([30_000, 60_000]);
    } finally {
      await app.close();
    }
  });

  it('a restaurant that throws in the voice sync goes to the report path as server.voice_sync_failed, without text', async () => {
    const ticks = manualTicker();
    const reports: ErrorReport[] = [];
    const lines: string[] = [];
    const runTenant = vi.fn((scope: { readonly tenantId: string }) =>
      scope.tenantId === TENANT_A
        ? Promise.reject(
            Object.assign(new Error(`duplicate key (name)=(${FAKE_NAME})`), { code: '23505' }),
          )
        : Promise.resolve({}),
    );
    const app = buildApp({
      log: { level: 'info', stream: { write: (line) => void lines.push(line) } },
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
      timers: {
        ticker: ticks.ticker,
      },
      registry: voiceRegistry({
        listTenants: () => Promise.resolve([TENANT_A, TENANT_B]),
        runTenant,
      }),
    });
    try {
      await app.ready();
      await ticks.fire();
      expect(runTenant).toHaveBeenCalledTimes(2);
      expect(reports).toEqual([
        expect.objectContaining({
          source: 'server',
          kind: 'server.voice_sync_failed',
          error_type: 'tenant_failed',
          error_code: '23505',
          route: 'none',
          tenant_id: TENANT_A,
          module: 'voice',
        }),
      ]);
      expect(JSON.stringify(reports)).not.toContain(FAKE_NAME);
      expect(lines.join('')).not.toContain(FAKE_NAME);
      expect(ticks.scheduled()).toEqual([30_000]);
    } finally {
      await app.close();
    }
  });

  it('a notice of the voice sync goes to the report path with restaurant and code', async () => {
    const ticks = manualTicker();
    const reports: ErrorReport[] = [];
    const app = buildApp({
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
      timers: {
        ticker: ticks.ticker,
      },
      registry: voiceRegistry({
        listTenants: () => Promise.resolve([TENANT_A]),
        runTenant: () => Promise.resolve({ notices: [{ code: 'server_error', httpStatus: 503 }] }),
      }),
    });
    try {
      await app.ready();
      await ticks.fire();
      expect(reports).toEqual([
        expect.objectContaining({
          source: 'server',
          kind: 'server.voice_sync_failed',
          error_type: 'server_error',
          route: 'none',
          tenant_id: TENANT_A,
          module: 'voice',
        }),
      ]);
      expect(reports[0]).not.toHaveProperty('error_code');
    } finally {
      await app.close();
    }
  });

  it('a notice of a pass still running at shutdown reaches the report path before its last flush', async () => {
    const ticks = manualTicker();
    const outlet: string[] = [];
    let release: () => void = () => undefined;
    const blocked = new Promise<void>((done) => {
      release = done;
    });
    const app = buildApp({
      errorReporter: () => ({
        report: (report) => void outlet.push(`report ${report.error_type ?? ''}`),
        flush: () => void outlet.push('flush'),
      }),
      timers: {
        ticker: ticks.ticker,
      },
      registry: voiceRegistry({
        listTenants: () => Promise.resolve([TENANT_A]),
        runTenant: async () => {
          await blocked;
          return { notices: [{ code: 'server_error' }] };
        },
      }),
    });
    await app.ready();
    const firing = ticks.fire();
    await new Promise((done) => setImmediate(done));
    const closing = app.close();
    await new Promise((done) => setImmediate(done));
    release();
    await closing;
    await firing;

    expect(outlet).toEqual(['report server_error', 'flush']);
  });

  it('a failing scan of the voice sync is reported without restaurant', async () => {
    const ticks = manualTicker();
    const reports: ErrorReport[] = [];
    const app = buildApp({
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
      timers: {
        ticker: ticks.ticker,
      },
      registry: voiceRegistry({
        listTenants: () =>
          Promise.reject(Object.assign(new Error(`scan near ${FAKE_NAME}`), { code: '57P01' })),
      }),
    });
    try {
      await app.ready();
      await ticks.fire();
      expect(reports).toEqual([
        expect.objectContaining({
          kind: 'server.voice_sync_failed',
          error_type: 'scan_failed',
          error_code: '57P01',
          module: 'voice',
        }),
      ]);
      expect(reports[0]).not.toHaveProperty('tenant_id');
      expect(JSON.stringify(reports)).not.toContain(FAKE_NAME);
    } finally {
      await app.close();
    }
  });
});

describe('buildApp reports the print timer as a first bon that did not print', () => {
  // Der Takt des Druck-Moduls als Testdoppel: gemeldet wird nach seinem Namen.
  async function reportsOf(timer: Partial<ModuleTimer>): Promise<readonly ErrorReport[]> {
    const ticks = manualTicker();
    const reports: ErrorReport[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.timers.every({
        name: 'print_timeout',
        intervalMs: 5_000,
        listTenants: () => Promise.resolve([TENANT_A]),
        runTenant: () => Promise.resolve({}),
        ...timer,
      });
    });
    const app = buildApp({
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
      timers: { ticker: ticks.ticker },
      registry,
    });
    try {
      await app.ready();
      await ticks.fire();
    } finally {
      await app.close();
    }
    return reports;
  }

  const failure = () => Promise.reject(Object.assign(new Error(FAKE_NAME), { code: '23505' }));

  it.each([
    [
      'a missing printer',
      { runTenant: () => Promise.resolve({ notices: [{ code: 'no_printer' }] }) },
      { error_type: 'no_printer', tenant_id: TENANT_A },
    ],
    [
      'a failing restaurant',
      { runTenant: failure },
      { error_type: 'tenant_failed', error_code: '23505', tenant_id: TENANT_A },
    ],
    [
      'a failing scan',
      { listTenants: failure },
      { error_type: 'scan_failed', error_code: '23505' },
    ],
  ] as const)('%s', async (_label, timer, expected) => {
    const reports = await reportsOf(timer);

    expect(reports).toEqual([
      expect.objectContaining({
        source: 'server',
        kind: 'server.print_unacknowledged_skipped',
        route: 'none',
        module: 'printing',
        ...expected,
      }),
    ]);
    expect(JSON.stringify(reports)).not.toContain(FAKE_NAME);
  });
});

describe('buildApp timers report under the kind of their own timer', () => {
  // Die Takte desselben Moduls `voice`; jeder meldet unter der Art seines Takts, ein Takt ohne Art nur im Log.
  const VOICE_TIMERS = [
    'voice_sync',
    'voice_fallback_sync',
    'voice_call_audit',
    'voice_drift',
    'voice_fallback_drift',
    'voice_unmapped',
  ];

  function voiceTimers(failing: string) {
    const registry = createEventRegistry();
    registry.module('voice', (ctx) => {
      for (const name of VOICE_TIMERS) {
        ctx.timers.every({
          name,
          intervalMs: 30_000,
          listTenants: () => Promise.resolve([TENANT_A]),
          runTenant: () =>
            name === failing
              ? Promise.reject(Object.assign(new Error(FAKE_NAME), { code: '23505' }))
              : Promise.resolve({ notices: [{ code: `${name}_notice` }] }),
        });
      }
    });
    return registry;
  }

  async function reportsOfOnePass(failing: string): Promise<readonly ErrorReport[]> {
    const ticks = manualTicker();
    const reports: ErrorReport[] = [];
    const app = buildApp({
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
      timers: { ticker: ticks.ticker },
      registry: voiceTimers(failing),
    });
    try {
      await app.ready();
      for (const _timer of VOICE_TIMERS) await ticks.fire();
    } finally {
      await app.close();
    }
    return reports;
  }

  it('both voice syncs and both drift checks report the kind they share, the call audit its own', async () => {
    const reports = await reportsOfOnePass('none');
    expect(reports.map((r) => [r.kind, r.error_type]).sort()).toEqual(
      [
        ['server.voice_config_drift', 'voice_drift_notice'],
        ['server.voice_config_drift', 'voice_fallback_drift_notice'],
        ['server.voice_metering_gap', 'voice_call_audit_notice'],
        ['server.voice_sync_failed', 'voice_fallback_sync_notice'],
        ['server.voice_sync_failed', 'voice_sync_notice'],
      ].sort(),
    );
    for (const report of reports)
      expect(report).toMatchObject({ module: 'voice', tenant_id: TENANT_A });
  });

  it('a failing restaurant of another voice timer is reported under its own kind, not as voice sync', async () => {
    const reports = await reportsOfOnePass('voice_call_audit');
    expect(reports.filter((r) => r.error_type === 'tenant_failed')).toEqual([
      expect.objectContaining({
        kind: 'server.voice_metering_gap',
        error_code: '23505',
        tenant_id: TENANT_A,
        module: 'voice',
      }),
    ]);
    expect(JSON.stringify(reports)).not.toContain(FAKE_NAME);
  });

  it.each([
    ['voice_fallback_sync', 'server.voice_sync_failed'],
    ['voice_fallback_drift', 'server.voice_config_drift'],
  ])('a failing restaurant of %s is reported as %s, without text', async (timer, kind) => {
    const reports = await reportsOfOnePass(timer);
    expect(reports.filter((r) => r.error_type === 'tenant_failed')).toEqual([
      expect.objectContaining({
        kind,
        error_code: '23505',
        tenant_id: TENANT_A,
        module: 'voice',
      }),
    ]);
    expect(JSON.stringify(reports)).not.toContain(FAKE_NAME);
  });

  it('a voice timer without its own kind reports nothing', async () => {
    const reports = await reportsOfOnePass('voice_unmapped');
    expect(reports.filter((r) => r.error_type === 'tenant_failed')).toEqual([]);
    expect(reports.map((r) => r.error_type)).not.toContain('voice_unmapped_notice');
  });
});
