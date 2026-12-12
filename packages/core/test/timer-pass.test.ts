import { describe, expect, it, vi } from 'vitest';
import { createEventRegistry, type ModuleTimer, type TenantScope } from '../src/event-registry.js';
import { runTimerPass } from '../src/timer-pass.js';

// Ein Durchlauf der Takte (ADR 0056 Punkt 5), ohne Datenbank: Kein Restaurant-Lauf hier oeffnet eine Transaktion. Je
// Takt nennt `listTenants` die faelligen Restaurants, dann laeuft `runTenant` je Restaurant mit einem an dieses
// gebundenen Zugang und derselben Uhr. Ein Wurf haelt die uebrigen nicht auf und erscheint nur mit Kennung und Klasse;
// ein Restaurant kann den Takt fuer die uebrigen beenden. Dass der Zugang wirklich unter `withTenant` laeuft, prueft
// timer-pass.db.test.ts. Erfundene Kennungen.

const T0 = new Date('2026-12-04T09:00:00.000Z');
const A = '0a000000-0000-4000-8000-00000000000a';
const B = '0b000000-0000-4000-8000-00000000000b';
const C = '0c000000-0000-4000-8000-00000000000c';
const FAKE_NAME = 'Erika Beispielfrau (erfunden)';

function timer(name: string, overrides: Partial<ModuleTimer> = {}): ModuleTimer {
  return {
    name,
    intervalMs: 30_000,
    listTenants: () => Promise.resolve([]),
    runTenant: () => Promise.resolve({}),
    ...overrides,
  };
}

function registryWith(...timers: readonly [moduleKey: string, timer: ModuleTimer][]) {
  const registry = createEventRegistry();
  const byModule = new Map<string, ModuleTimer[]>();
  for (const [key, t] of timers) byModule.set(key, [...(byModule.get(key) ?? []), t]);
  for (const [key, list] of byModule) {
    registry.module(key, (ctx) => {
      for (const t of list) ctx.timers.every(t);
    });
  }
  return registry;
}

describe('runTimerPass', () => {
  it('asks for the due restaurants with the pass clock, then runs each with a scope bound to it and a fresh clock', async () => {
    const listTenants = vi.fn((_now: Date) => Promise.resolve([A, B]));
    const seen: { tenantId: string; now: Date }[] = [];
    const runTenant = vi.fn((scope: TenantScope, now: Date) => {
      seen.push({ tenantId: scope.tenantId, now });
      return Promise.resolve({});
    });
    let tick = 0;
    const now = vi.fn(() => new Date(T0.getTime() + 60_000 * tick++));

    const summary = await runTimerPass(
      registryWith(['alpha', timer('alpha_sync', { listTenants, runTenant })]),
      { now },
    );

    expect(listTenants).toHaveBeenCalledTimes(1);
    expect(listTenants).toHaveBeenCalledWith(T0);
    // Jedes Restaurant beginnt mit der Uhr zu seinem Start: Was die vorigen brauchten, kürzt seine Fristen nicht.
    expect(seen).toEqual([
      { tenantId: A, now: new Date(T0.getTime() + 60_000) },
      { tenantId: B, now: new Date(T0.getTime() + 120_000) },
    ]);
    expect(summary).toEqual({
      runs: [{ moduleKey: 'alpha', timer: 'alpha_sync', tenants: 2, stopped: false }],
      notices: [],
      failures: [],
    });
  });

  it('when a run throws, the hook of the module gets that restaurant and the time the run failed, read anew', async () => {
    const held: { tenantId: string; now: Date }[] = [];
    let tick = 0;
    const summary = await runTimerPass(
      registryWith([
        'alpha',
        timer('alpha_sync', {
          listTenants: () => Promise.resolve([A, B, C]),
          runTenant: (scope) =>
            scope.tenantId === A
              ? Promise.reject(new Error(`kaputt bei ${FAKE_NAME}`))
              : Promise.resolve(
                  scope.tenantId === B
                    ? {
                        notices: [{ code: 'server_error' }],
                        afterNotices: () => Promise.reject(new Error('Buchen kaputt')),
                      }
                    : {},
                ),
          onRunFailed: (scope, now) => {
            held.push({ tenantId: scope.tenantId, now });
            return Promise.resolve();
          },
        }),
      ]),
      { now: () => new Date(T0.getTime() + 1_000 * tick++) },
    );

    expect(held).toEqual([
      { tenantId: A, now: new Date(T0.getTime() + 2_000) },
      { tenantId: B, now: new Date(T0.getTime() + 4_000) },
    ]);
    expect(summary.failures.map((f) => ('tenantId' in f ? f.tenantId : undefined))).toEqual([A, B]);
  });

  it('a report path that fails is a failed run too, and gets the hook', async () => {
    const held: string[] = [];
    const summary = await runTimerPass(
      registryWith([
        'alpha',
        timer('alpha_sync', {
          listTenants: () => Promise.resolve([A]),
          runTenant: () => Promise.resolve({ notices: [{ code: 'server_error' }] }),
          onRunFailed: (scope) => {
            held.push(scope.tenantId);
            return Promise.resolve();
          },
        }),
      ]),
      { now: () => T0, onNotice: () => Promise.reject(new Error('Meldeweg weg')) },
    );
    expect(held).toEqual([A]);
    expect(summary.failures).toEqual([
      expect.objectContaining({ reason: 'tenant_failed', tenantId: A }),
    ]);
  });

  it('a hook that throws itself does not replace the failure: the original stays, the second is a log line', async () => {
    const summary = await runTimerPass(
      registryWith([
        'alpha',
        timer('alpha_sync', {
          listTenants: () => Promise.resolve([A]),
          runTenant: () =>
            Promise.reject(Object.assign(new Error(`kaputt bei ${FAKE_NAME}`), { code: '23505' })),
          onRunFailed: () =>
            Promise.reject(Object.assign(new Error('Rückzug kaputt'), { code: '57P01' })),
        }),
      ]),
      { now: () => T0 },
    );

    expect(summary.failures).toEqual([
      {
        reason: 'tenant_failed',
        moduleKey: 'alpha',
        timer: 'alpha_sync',
        tenantId: A,
        errorClass: 'database',
        sqlstate: '23505',
      },
    ]);
    expect(summary.logs).toEqual([
      {
        moduleKey: 'alpha',
        timer: 'alpha_sync',
        tenantId: A,
        level: 'warn',
        code: 'run_failed_hook_failed',
      },
    ]);
    expect(JSON.stringify(summary)).not.toContain(FAKE_NAME);
  });

  it('hands on the log lines and the failure of a restaurant as soon as it has run, before the next one', async () => {
    const order: string[] = [];
    await runTimerPass(
      registryWith([
        'alpha',
        timer('alpha_sync', {
          listTenants: () => Promise.resolve([A, B]),
          runTenant: (scope) => {
            order.push(`run ${scope.tenantId}`);
            return scope.tenantId === A
              ? Promise.resolve({ logs: [{ level: 'warn', code: 'busy' }] })
              : Promise.reject(new Error('kaputt'));
          },
        }),
      ]),
      {
        now: () => T0,
        onLog: (log) => void order.push(`log ${log.tenantId}`),
        onFailure: (failure) =>
          void order.push(`failure ${'tenantId' in failure ? failure.tenantId : 'scan'}`),
      },
    );

    expect(order).toEqual([`run ${A}`, `log ${A}`, `run ${B}`, `failure ${B}`]);
  });

  it('hands on a failing scan at once', async () => {
    const failures: string[] = [];
    await runTimerPass(
      registryWith([
        'alpha',
        timer('alpha_sync', { listTenants: () => Promise.reject(new Error('Rundblick kaputt')) }),
      ]),
      { now: () => T0, onFailure: (failure) => void failures.push(failure.reason) },
    );
    expect(failures).toEqual(['scan_failed']);
  });

  it('a restaurant that throws does not stop the others and is reported with its id and class only', async () => {
    const ran: string[] = [];
    const runTenant = (scope: TenantScope) => {
      ran.push(scope.tenantId);
      if (scope.tenantId === A) return Promise.reject(new Error(`kaputt bei ${FAKE_NAME}`));
      if (scope.tenantId === B) {
        return Promise.reject(
          Object.assign(new Error(`duplicate key (name)=(${FAKE_NAME})`), { code: '23505' }),
        );
      }
      return Promise.resolve({});
    };

    const summary = await runTimerPass(
      registryWith([
        'alpha',
        timer('alpha_sync', { listTenants: () => Promise.resolve([A, B, C]), runTenant }),
      ]),
      { now: () => T0 },
    );

    expect(ran).toEqual([A, B, C]);
    expect(summary.failures).toEqual([
      {
        reason: 'tenant_failed',
        moduleKey: 'alpha',
        timer: 'alpha_sync',
        tenantId: A,
        errorClass: 'other',
      },
      {
        reason: 'tenant_failed',
        moduleKey: 'alpha',
        timer: 'alpha_sync',
        tenantId: B,
        errorClass: 'database',
        sqlstate: '23505',
      },
    ]);
    expect(summary.runs).toEqual([
      { moduleKey: 'alpha', timer: 'alpha_sync', tenants: 3, stopped: false },
    ]);
    expect(JSON.stringify(summary)).not.toContain(FAKE_NAME);
  });

  it('a restaurant can end the run of its timer for all others; other timers still run', async () => {
    const ran: string[] = [];
    const stopping = timer('alpha_sync', {
      listTenants: () => Promise.resolve([A, B, C]),
      runTenant: (scope) => {
        ran.push(`alpha:${scope.tenantId}`);
        return Promise.resolve(scope.tenantId === B ? { stopPass: true } : {});
      },
    });
    const other = timer('beta_watch', {
      listTenants: () => Promise.resolve([A]),
      runTenant: (scope) => {
        ran.push(`beta:${scope.tenantId}`);
        return Promise.resolve({});
      },
    });

    const summary = await runTimerPass(registryWith(['alpha', stopping], ['beta', other]), {
      now: () => T0,
    });

    expect(ran).toEqual([`alpha:${A}`, `alpha:${B}`, `beta:${A}`]);
    expect(summary.runs).toEqual([
      { moduleKey: 'alpha', timer: 'alpha_sync', tenants: 2, stopped: true },
      { moduleKey: 'beta', timer: 'beta_watch', tenants: 1, stopped: false },
    ]);
  });

  it('passes on the notices of a restaurant with its id, code and HTTP status, nothing else', async () => {
    const summary = await runTimerPass(
      registryWith([
        'alpha',
        timer('alpha_sync', {
          listTenants: () => Promise.resolve([A, B]),
          runTenant: (scope) =>
            Promise.resolve(
              scope.tenantId === A
                ? { notices: [{ code: 'server_error', httpStatus: 503 }] }
                : { notices: [{ code: 'lease_lost' }] },
            ),
        }),
      ]),
      { now: () => T0 },
    );

    expect(summary.notices).toEqual([
      {
        moduleKey: 'alpha',
        timer: 'alpha_sync',
        tenantId: A,
        code: 'server_error',
        httpStatus: 503,
      },
      { moduleKey: 'alpha', timer: 'alpha_sync', tenantId: B, code: 'lease_lost' },
    ]);
  });

  it('hands on the notices of a restaurant as soon as it has run, before the next restaurant runs', async () => {
    const order: string[] = [];
    await runTimerPass(
      registryWith([
        'alpha',
        timer('alpha_sync', {
          listTenants: () => Promise.resolve([A, B]),
          runTenant: (scope) => {
            order.push(`run ${scope.tenantId}`);
            return Promise.resolve({ notices: [{ code: 'server_error' }] });
          },
        }),
      ]),
      {
        now: () => T0,
        onNotice: (notice) => {
          order.push(`notice ${notice.tenantId}`);
          return Promise.resolve();
        },
      },
    );

    expect(order).toEqual([`run ${A}`, `notice ${A}`, `run ${B}`, `notice ${B}`]);
  });

  it('books that a restaurant was reported only after its notices are handed on', async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    const handedOn = new Promise<void>((done) => {
      release = done;
    });
    const pass = runTimerPass(
      registryWith([
        'alpha',
        timer('alpha_sync', {
          listTenants: () => Promise.resolve([A]),
          runTenant: () =>
            Promise.resolve({
              notices: [{ code: 'server_error' }],
              afterNotices: () => {
                order.push('booked');
                return Promise.resolve();
              },
            }),
        }),
      ]),
      {
        now: () => T0,
        onNotice: async () => {
          order.push('handing on');
          await handedOn;
          order.push('handed on');
        },
      },
    );
    await new Promise((done) => setImmediate(done));
    expect(order).toEqual(['handing on']);
    release();
    const summary = await pass;

    expect(order).toEqual(['handing on', 'handed on', 'booked']);
    expect(summary.notices).toHaveLength(1);
    expect(summary.failures).toEqual([]);
  });

  it('without a report hook, a restaurant is booked as reported once its notices are in the summary', async () => {
    const afterNotices = vi.fn(() => Promise.resolve());
    const summary = await runTimerPass(
      registryWith([
        'alpha',
        timer('alpha_sync', {
          listTenants: () => Promise.resolve([A]),
          runTenant: () => Promise.resolve({ notices: [{ code: 'lease_lost' }], afterNotices }),
        }),
      ]),
      { now: () => T0 },
    );
    expect(afterNotices).toHaveBeenCalledTimes(1);
    expect(summary.notices).toHaveLength(1);
  });

  it('a booking after the notices that fails is a failure of its restaurant, without text', async () => {
    const summary = await runTimerPass(
      registryWith([
        'alpha',
        timer('alpha_sync', {
          listTenants: () => Promise.resolve([A, B]),
          runTenant: (scope) =>
            Promise.resolve({
              notices: [{ code: 'server_error' }],
              afterNotices: () =>
                scope.tenantId === A
                  ? Promise.reject(new Error(`kaputt bei ${FAKE_NAME}`))
                  : Promise.resolve(),
            }),
        }),
      ]),
      { now: () => T0 },
    );

    expect(summary.notices.map((n) => n.tenantId)).toEqual([A, B]);
    expect(summary.failures).toEqual([
      {
        reason: 'tenant_failed',
        moduleKey: 'alpha',
        timer: 'alpha_sync',
        tenantId: A,
        errorClass: 'other',
      },
    ]);
    expect(JSON.stringify(summary)).not.toContain(FAKE_NAME);
  });

  it('passes on the log lines of a restaurant with its id, level, code, HTTP status and count, nothing else', async () => {
    const summary = await runTimerPass(
      registryWith([
        'alpha',
        timer('alpha_sync', {
          listTenants: () => Promise.resolve([A, B]),
          runTenant: (scope) =>
            Promise.resolve(
              scope.tenantId === A
                ? { logs: [{ level: 'warn', code: 'server_error', httpStatus: 503 }] }
                : {
                    logs: [
                      { level: 'info', code: 'retired' },
                      { level: 'info', code: 'end_missing', count: 5 },
                    ],
                  },
            ),
        }),
      ]),
      { now: () => T0 },
    );

    expect(summary.logs).toEqual([
      {
        moduleKey: 'alpha',
        timer: 'alpha_sync',
        tenantId: A,
        level: 'warn',
        code: 'server_error',
        httpStatus: 503,
      },
      { moduleKey: 'alpha', timer: 'alpha_sync', tenantId: B, level: 'info', code: 'retired' },
      {
        moduleKey: 'alpha',
        timer: 'alpha_sync',
        tenantId: B,
        level: 'info',
        code: 'end_missing',
        count: 5,
      },
    ]);
    expect(summary.notices).toEqual([]);
  });

  it('a failing scan is a failure of its timer, without text, and the other timers still run', async () => {
    const runTenant = vi.fn(() => Promise.resolve({}));
    const summary = await runTimerPass(
      registryWith(
        [
          'alpha',
          timer('alpha_sync', {
            listTenants: () =>
              Promise.reject(Object.assign(new Error(`scan near ${FAKE_NAME}`), { code: '57P01' })),
          }),
        ],
        ['beta', timer('beta_watch', { listTenants: () => Promise.resolve([A]), runTenant })],
      ),
      { now: () => T0 },
    );

    expect(summary.failures).toEqual([
      {
        reason: 'scan_failed',
        moduleKey: 'alpha',
        timer: 'alpha_sync',
        errorClass: 'database',
        sqlstate: '57P01',
      },
    ]);
    expect(runTenant).toHaveBeenCalledTimes(1);
    expect(summary.runs).toEqual([
      { moduleKey: 'alpha', timer: 'alpha_sync', tenants: 0, stopped: false },
      { moduleKey: 'beta', timer: 'beta_watch', tenants: 1, stopped: false },
    ]);
    expect(JSON.stringify(summary)).not.toContain(FAKE_NAME);
  });

  it('runs only the named timers when names are given', async () => {
    const alpha = vi.fn(() => Promise.resolve([A]));
    const beta = vi.fn(() => Promise.resolve([A]));
    const summary = await runTimerPass(
      registryWith(
        ['alpha', timer('alpha_sync', { listTenants: alpha })],
        ['beta', timer('beta_watch', { listTenants: beta })],
      ),
      { now: () => T0, names: ['beta_watch'] },
    );
    expect(alpha).not.toHaveBeenCalled();
    expect(beta).toHaveBeenCalledTimes(1);
    expect(summary.runs.map((run) => run.timer)).toEqual(['beta_watch']);
  });

  it('without timers the pass does nothing', async () => {
    expect(await runTimerPass(createEventRegistry(), { now: () => T0 })).toEqual({
      runs: [],
      notices: [],
      failures: [],
    });
  });
});
