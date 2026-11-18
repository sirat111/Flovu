import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WatcherMessageSchema } from '@fluvo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { PROBE_LINES, runWatcherProbe } from '../src/error-report/probe.js';
import { SERVER_VERSION, testUuid } from './helpers/error-report.js';

// Probe-Meldung über den echten Meldeweg (ADR 0060): mit genau den Einstellungen des Servers geht eine
// erkennbare Nachricht `probe` an den Wächter. Eine feste Zeile sagt, ob er sie angenommen hat (Exit 0),
// nicht angenommen hat (Exit 1) oder ob gar kein Meldeweg eingerichtet ist (Exit 2, kein Versuch). Die
// Melde-Adresse ist ein Geheimnis und steht in keiner Ausgabe.

const NOW = new Date('2026-11-18T10:15:00.000Z');
const PROBE_ID = testUuid(1, 'b0b0');

// Eine erfundene Melde-Adresse: sie ist ein Geheimnis und steht nie in einer Ausgabe.
const SECRET_PART = 'Kontrollwert-geheim-7e57';
const SECRET_URL = `https://waechter.example.invalid/ping/${SECRET_PART}`;

// Kontrollwerte in Form echter IDs in der Umgebung: keiner davon darf in die Nachricht geraten.
const CONTROL_IDS = [
  testUuid(0xc1, 'cccc'),
  testUuid(0xc2, 'cccc'),
  testUuid(0xc3, 'cccc'),
  testUuid(0xc4, 'cccc'),
];
const CONTROL_ENV = {
  FLOVU_CONTROL_TENANT_ID: CONTROL_IDS[0],
  FLOVU_CONTROL_ORDER_ID: CONTROL_IDS[1],
  FLOVU_CONTROL_EVENT_ID: CONTROL_IDS[2],
  FLOVU_CONTROL_DEVICE_ID: CONTROL_IDS[3],
};

function watcherEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    FLOVU_ERROR_REPORT_MODE: 'watcher',
    FLOVU_ERROR_REPORT_URL: SECRET_URL,
    FLOVU_APP_VERSION: SERVER_VERSION,
    ...overrides,
  };
}

function answering(status: number): MockInstance<typeof fetch> & typeof fetch {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status })));
}

interface ProbeRun {
  readonly code: number;
  readonly lines: string[];
}

async function probe(
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  timeoutMs?: number,
): Promise<ProbeRun> {
  const lines: string[] = [];
  const code = await runWatcherProbe({
    env,
    now: () => NOW,
    newId: () => PROBE_ID,
    out: (line) => lines.push(line),
    fetchImpl,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  return { code, lines };
}

function sentBody(fetchImpl: MockInstance<typeof fetch>): string {
  const body = fetchImpl.mock.calls[0]?.[1]?.body;
  if (typeof body !== 'string') throw new Error('no body sent');
  return body;
}

let consoleSpies: MockInstance[];

beforeEach(() => {
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

function expectNoSecretAnywhere(run: ProbeRun): void {
  const written = JSON.stringify([run.lines, consoleSpies.map((spy) => spy.mock.calls)]);
  expect(written).not.toContain(SECRET_PART);
  expect(written).not.toContain('waechter.example.invalid');
}

describe('watcher probe: message', () => {
  it('sends one recognisable probe message that passes the watcher message schema', async () => {
    const fetchImpl = answering(200);

    await probe(watcherEnv(), fetchImpl);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(SECRET_URL);
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ method: 'POST' });
    const message = WatcherMessageSchema.parse(JSON.parse(sentBody(fetchImpl)));
    expect(message).toMatchObject({
      report_id: PROBE_ID,
      message: 'probe',
      version: SERVER_VERSION,
      first_at: NOW.toISOString(),
      last_at: NOW.toISOString(),
    });
  });

  it('never carries a tenant, order, event or device ID', async () => {
    const fetchImpl = answering(200);

    await probe(watcherEnv(CONTROL_ENV), fetchImpl);

    const sent = sentBody(fetchImpl);
    for (const id of CONTROL_IDS) expect(sent).not.toContain(id);
    for (const key of [
      'tenant_id',
      'order_id',
      'reported_order_id',
      'event_id',
      'device_id',
      'module',
    ]) {
      expect(sent).not.toContain(`"${key}"`);
    }
  });

  it('sends only status and time when set to status only', async () => {
    const fetchImpl = answering(200);

    await probe(
      watcherEnv({ ...CONTROL_ENV, FLOVU_ERROR_REPORT_CONTENT: 'status_only' }),
      fetchImpl,
    );

    expect(JSON.parse(sentBody(fetchImpl))).toStrictEqual({
      status: 'probe',
      at: NOW.toISOString(),
    });
  });
});

describe('watcher probe: outcome', () => {
  it.each([200, 202, 204])('is accepted on status %i (exit 0)', async (status) => {
    const run = await probe(watcherEnv(), answering(status));

    expect(run).toStrictEqual({ code: 0, lines: [PROBE_LINES.accepted] });
  });

  it.each([301, 302, 307, 400, 404, 429, 500, 503])(
    'is not accepted on status %i (exit 1)',
    async (status) => {
      const run = await probe(watcherEnv(), answering(status));

      expect(run).toStrictEqual({ code: 1, lines: [PROBE_LINES.rejected] });
    },
  );

  it('does not follow a redirect', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: 'https://other.example.invalid/' },
        }),
      ),
    );

    const run = await probe(watcherEnv(), fetchImpl);

    expect(run.code).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' });
  });

  it('is not accepted when the watcher does not answer within the time limit', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error(`timed out: ${SECRET_URL}`));
          });
        }),
    );

    const run = await probe(watcherEnv(), fetchImpl, 20);

    expect(run).toStrictEqual({ code: 1, lines: [PROBE_LINES.rejected] });
    expectNoSecretAnywhere(run);
  });

  it('is not accepted when the connection fails, and the address stays secret', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.reject(new Error(`connect failed: ${SECRET_URL}`)),
    );

    const run = await probe(watcherEnv(), fetchImpl);

    expect(run).toStrictEqual({ code: 1, lines: [PROBE_LINES.rejected] });
    expectNoSecretAnywhere(run);
  });

  it.each([200, 302, 500])('never writes the address (status %i)', async (status) => {
    const run = await probe(watcherEnv(), answering(status));

    expect(run.lines).toHaveLength(1);
    expectNoSecretAnywhere(run);
  });

  it('stops with exit 1 on an unexpected failure and keeps the address secret', async () => {
    const fetchImpl = answering(200);
    const lines: string[] = [];

    const code = await runWatcherProbe({
      env: watcherEnv(),
      now: () => NOW,
      newId: () => {
        throw new Error(`id source broken near ${SECRET_URL}`);
      },
      out: (line) => lines.push(line),
      fetchImpl,
    });

    expect({ code, lines }).toStrictEqual({ code: 1, lines: [PROBE_LINES.unexpected] });
    expect(fetchImpl).not.toHaveBeenCalled();
    expectNoSecretAnywhere({ code, lines });
  });

  it('writes a different non-empty line for each outcome', async () => {
    const runs = [
      await probe(watcherEnv(), answering(200)),
      await probe(watcherEnv(), answering(500)),
      await probe({ FLOVU_ERROR_REPORT_MODE: 'log' }, answering(200)),
      await probe(watcherEnv({ FLOVU_ERROR_REPORT_CONTENT: 'everything' }), answering(200)),
    ];
    const lines = runs.flatMap((run) => run.lines);

    expect(runs.map((run) => run.code)).toStrictEqual([0, 1, 2, 3]);
    expect(lines).toHaveLength(4);
    for (const line of lines) expect(line.trim()).not.toBe('');
    expect(new Set(lines).size).toBe(4);
  });
});

describe('watcher probe: no watcher configured', () => {
  it.each([
    ['mode log', { FLOVU_ERROR_REPORT_MODE: 'log', FLOVU_ERROR_REPORT_URL: SECRET_URL }],
    ['no mode', { FLOVU_ERROR_REPORT_URL: SECRET_URL }],
    ['nothing set', {}],
  ])('sends nothing and exits 2 (%s)', async (_label, env: NodeJS.ProcessEnv) => {
    const fetchImpl = answering(200);

    const run = await probe(env, fetchImpl);

    expect(run).toStrictEqual({ code: 2, lines: [PROBE_LINES.logOnly] });
    expect(fetchImpl).not.toHaveBeenCalled();
    expectNoSecretAnywhere(run);
  });

  it('sends nothing, exits 3 and names only the field when the settings are invalid', async () => {
    const fetchImpl = answering(200);
    const insecure = `http://waechter.example.invalid/ping/${SECRET_PART}`;

    const run = await probe(watcherEnv({ FLOVU_ERROR_REPORT_URL: insecure }), fetchImpl);

    expect(run).toStrictEqual({
      code: 3,
      lines: [PROBE_LINES.invalidSettings(['FLOVU_ERROR_REPORT_URL'])],
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expectNoSecretAnywhere(run);
  });

  it('names every invalid field and never a value', async () => {
    const fetchImpl = answering(200);

    const run = await probe(
      watcherEnv({
        FLOVU_ERROR_REPORT_URL: `http://waechter.example.invalid/ping/${SECRET_PART}`,
        FLOVU_ERROR_REPORT_CONTENT: `inhalt-${SECRET_PART}`,
      }),
      fetchImpl,
    );

    expect(run).toStrictEqual({
      code: 3,
      lines: [
        PROBE_LINES.invalidSettings(['FLOVU_ERROR_REPORT_CONTENT', 'FLOVU_ERROR_REPORT_URL']),
      ],
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expectNoSecretAnywhere(run);
  });
});

describe('watcher probe: entry in the server image', () => {
  const root = fileURLToPath(new URL('../../..', import.meta.url));

  it('runs from the server sources and exits 2 without a watcher', () => {
    const env: NodeJS.ProcessEnv = { FLOVU_ERROR_REPORT_MODE: 'log' };
    for (const name of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP']) {
      const value = process.env[name];
      if (value !== undefined) env[name] = value;
    }

    const result = spawnSync(
      process.execPath,
      ['--import', './apps/api/demo/enable-ts.mjs', 'apps/api/src/watcher-probe.ts'],
      { cwd: root, env, encoding: 'utf8', timeout: 60_000 },
    );

    expect(result.status).toBe(2);
    expect(result.stdout.trim()).toBe(PROBE_LINES.logOnly);
  });
});
