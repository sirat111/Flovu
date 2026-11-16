import { MaintenanceSetupError } from '@fluvo/db/maintenance';
import { describe, expect, it } from 'vitest';
import { runRequeueDispatch, type RequeueDispatchPorts } from '../ops/run-requeue-dispatch.js';

// Ablauf von `pnpm dispatch:requeue` ohne Datenbank (ADR 0056 Punkt 8, Muster ADR 0026): Umgebung,
// Verbindung und Kern-Befehl werden am Rand ersetzt. Das Skript arbeitet nur gegen einen lokalen Host,
// nie in einer Testumgebung, und gibt ueber Fehler nur Klasse und SQLSTATE preis, nie einen Fehlertext.
// Erfundene IDs und Personendaten.

const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a1';
const ORDER_ID = '7e57e57e-0000-4000-8000-0000000000b1';
const ARGS = ['--tenant', TENANT_ID, '--order', ORDER_ID];
const ENV = { PGHOST: 'localhost' };

const FAKE_NAME = 'Erika Beispielfrau (erfunden)';
const FAKE_PHONE = '+49 30 23125 042';

type RequeueResult = Awaited<ReturnType<RequeueDispatchPorts['requeue']>>;

const REQUEUED_THREE: RequeueResult = {
  ok: true,
  requeued: 3,
  byCode: { 'printing:handler_failed': 1, blocked_by_failed: 2 },
};

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly steps: readonly string[];
}

async function run(
  argv: readonly string[],
  overrides: Partial<RequeueDispatchPorts> = {},
  env: Readonly<Record<string, string | undefined>> = ENV,
): Promise<Run> {
  const steps: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const ports: RequeueDispatchPorts = {
    assertRuntimeEnv: () => {
      steps.push('assertRuntimeEnv');
    },
    pingRuntime: async () => {
      steps.push('pingRuntime');
    },
    requeue: async (tenantId, orderId) => {
      steps.push(`requeue:${tenantId}:${orderId}`);
      return REQUEUED_THREE;
    },
    ...overrides,
  };
  const code = await runRequeueDispatch(argv, env, ports, {
    out: (text) => {
      out.push(text);
    },
    err: (text) => {
      err.push(text);
    },
  });
  return { code, out: out.join('\n'), err: err.join('\n'), steps };
}

describe('runRequeueDispatch', () => {
  it('checks the runtime role, requeues exactly the named order and reports count and codes', async () => {
    const r = await run(ARGS);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([
      'assertRuntimeEnv',
      'pingRuntime',
      `requeue:${TENANT_ID}:${ORDER_ID}`,
    ]);
    expect(r.out).toContain('3');
    expect(r.out).toContain('printing:handler_failed');
    expect(r.out).toContain('blocked_by_failed');
    expect(r.err).toBe('');
  });

  it('succeeds when there was nothing to requeue, and says so', async () => {
    const r = await run(ARGS, {
      requeue: async () => ({ ok: true, requeued: 0, byCode: {} }),
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain('0');
  });

  it('fails when the order is not known under the tenant', async () => {
    const r = await run(ARGS, {
      requeue: async () => ({ ok: false, error: 'order_not_found' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('order_not_found');
  });

  it('warns that a requeued invalid event fails again at once unless the code is changed', async () => {
    const r = await run(ARGS, {
      requeue: async () => ({
        ok: true,
        requeued: 2,
        byCode: { event_invalid: 1, blocked_by_failed: 1 },
      }),
    });
    expect(r.code).toBe(0);
    const lines = r.out.split('\n');
    expect(lines.some((line) => line.includes('event_invalid') && line.includes('scheitert'))).toBe(
      true,
    );
  });

  it('gives no such warning when no invalid event was requeued', async () => {
    const r = await run(ARGS);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('scheitert');
  });

  it('says in words that the order was not found in the restaurant, besides the code', async () => {
    const r = await run(ARGS, {
      requeue: async () => ({ ok: false, error: 'order_not_found' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('order_not_found');
    expect(r.err).toContain('im Restaurant nicht gefunden');
  });

  it('refuses to run in a test environment and touches nothing, whatever else is set', async () => {
    for (const env of [
      { ...ENV, VITEST: 'true' },
      { ...ENV, VITEST: '1' },
      { ...ENV, NODE_ENV: 'test' },
    ]) {
      const r = await run(ARGS, {}, env);
      expect(r.code).toBe(1);
      expect(r.steps).toEqual([]);
      expect(r.err).toMatch(/Testumgebung/);
    }
  });

  it('refuses a remote host before touching anything', async () => {
    const r = await run(ARGS, {}, { PGHOST: 'db.example.invalid' });
    expect(r.code).toBe(1);
    expect(r.steps).toEqual([]);
  });

  it('answers a wrong call with the usage and touches nothing', async () => {
    const r = await run([...ARGS, '--all']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Aufruf:');
    expect(r.steps).toEqual([]);
  });

  it('names an invalid switch without its value', async () => {
    const r = await run(['--tenant', FAKE_NAME, '--order', ORDER_ID]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('--tenant');
    expect(r.err).not.toContain(FAKE_NAME);
    expect(r.steps).toEqual([]);
  });

  it('stops before the database when the runtime environment is invalid', async () => {
    const own = await run(ARGS, {
      assertRuntimeEnv: () => {
        throw new MaintenanceSetupError('Laufzeit-Umgebung ungueltig (pruefe: FLUVO_APP_PASSWORD)');
      },
    });
    expect(own.code).toBe(1);
    expect(own.err).toContain('FLUVO_APP_PASSWORD');
    expect(own.steps).toEqual([]);

    const foreign = await run(ARGS, {
      assertRuntimeEnv: () => {
        throw new Error('geheim-beispiel steht im Text');
      },
    });
    expect(foreign.code).toBe(1);
    expect(foreign.err).not.toContain('geheim-beispiel');
    expect(foreign.steps).toEqual([]);
  });

  it('stops before requeueing when the runtime role cannot reach the database', async () => {
    const r = await run(ARGS, {
      pingRuntime: async () => {
        throw Object.assign(new Error('auth failed for fluvo_app'), { code: '28P01' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('28P01');
    expect(r.err).not.toContain('fluvo_app');
    expect(r.steps).toEqual(['assertRuntimeEnv']);
  });

  it('reports a database failure with class and SQLSTATE only, never its text', async () => {
    const r = await run(ARGS, {
      requeue: async () => {
        throw Object.assign(new Error(`could not serialize row of ${FAKE_NAME}, ${FAKE_PHONE}`), {
          code: '40001',
        });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('40001');
    expect(r.err).not.toContain(FAKE_NAME);
    expect(r.err).not.toContain(FAKE_PHONE);
    expect(r.err).not.toContain('serialize');
    expect(r.out).toBe('');
  });

  it('a thrown text never reaches the output', async () => {
    const r = await run(ARGS, {
      requeue: async () => {
        // Absichtlich kein Error-Objekt.
        throw `${FAKE_NAME} ${FAKE_PHONE}`;
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).not.toContain(FAKE_NAME);
    expect(r.err).not.toContain(FAKE_PHONE);
  });
});

// Im Betreiber-Container der Server-Aufstellung arbeitet das Skript gegen den Rechner `db`.
describe('runRequeueDispatch inside the server container', () => {
  it('runs against the host db when the server-container context is set', async () => {
    const r = await run(ARGS, {}, { PGHOST: 'db', FLUVO_OPS_CONTEXT: 'server-container' });
    expect(r.code).toBe(0);
    expect(r.steps).not.toEqual([]);
  });

  it('refuses an unknown context before touching anything and names only the variable', async () => {
    const r = await run(ARGS, {}, { PGHOST: 'localhost', FLUVO_OPS_CONTEXT: 'server-erfunden' });
    expect(r.code).toBe(1);
    expect(r.steps).toEqual([]);
    expect(r.err).toContain('FLUVO_OPS_CONTEXT');
    expect(r.err).not.toContain('server-erfunden');
  });
});
