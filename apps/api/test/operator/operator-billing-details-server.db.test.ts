import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:http';
import { type AddressInfo, createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Der Schalter der Rechnungsdaten am echten Server-Einstieg (ADR 0069, Nachtrag 2026-12-16): Ohne ausdrückliches `on`
// gibt es die Wege nicht. `server.ts` läuft als eigener Prozess, weil es beim Laden startet. Ohne Sitzung gefragt:
// 401 heißt, es gibt den Weg, 404, es gibt ihn nicht.

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));
const fixture = (name: string): string =>
  fileURLToPath(new URL(`../__fixtures__/${name}`, import.meta.url));
const OPERATOR_HOST = 'betrieb.flovu.test';
const NAME = 'FLOVU_OPERATOR_BILLING_DETAILS';
const START_LIMIT_MS = 60_000;

let server: ChildProcess | undefined;

afterEach(async () => {
  if (server !== undefined && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  server = undefined;
});

async function freePort(): Promise<number> {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  // Nach `listening` auf einem TCP-Port liefert `address` immer ein Objekt.
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  return port;
}

// `setting` fehlt, wenn die Einstellung gar nicht gesetzt ist.
async function start(setting: string | undefined): Promise<{ port: number; errors: () => string }> {
  const port = await freePort();
  const { [NAME]: _inherited, ...inherited } = process.env;
  const child = spawn(
    process.execPath,
    ['--import', './apps/api/demo/enable-ts.mjs', 'apps/api/src/server.ts'],
    {
      cwd: ROOT,
      env: {
        ...inherited,
        FLOVU_PORT: String(port),
        FLOVU_STATIC_DIR: fixture('web-dist'),
        FLOVU_OPERATOR_STATIC_DIR: fixture('operator-dist'),
        FLOVU_OPERATOR_HOST: OPERATOR_HOST,
        FLOVU_OPERATOR_TOTP_KEY: randomBytes(32).toString('base64url'),
        ...(setting === undefined ? {} : { [NAME]: setting }),
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  server = child;
  let errors = '';
  child.stderr.on('data', (chunk: Buffer) => {
    errors += chunk.toString('utf8');
  });
  return { port, errors: () => errors };
}

const statusOf = (port: number): Promise<number | undefined> =>
  new Promise((resolve, reject) => {
    request(
      {
        host: '127.0.0.1',
        port,
        path: `/api/operator/customers/${randomUUID()}/billing-details`,
        headers: { host: OPERATOR_HOST },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    )
      .on('error', reject)
      .end();
  });

describe('switch of the billing details at the server entry', () => {
  it.each([
    ['on', 'on', 401],
    ['off', 'off', 404],
    ['missing', undefined, 404],
  ])(
    'with the setting %s answers as decided',
    async (_label, setting, status) => {
      const { port } = await start(setting);
      const answer = await vi.waitFor(() => statusOf(port), { timeout: START_LIMIT_MS });
      expect(answer).toBe(status);
    },
    START_LIMIT_MS * 2,
  );

  it(
    'with an unclear setting does not start and names only the setting',
    async () => {
      const { errors } = await start('vielleicht');
      expect(server).toBeDefined();
      if (server === undefined) return;
      const [code] = server.exitCode === null ? await once(server, 'exit') : [server.exitCode];
      expect(code).not.toBe(0);
      await vi.waitFor(() => expect(errors()).toContain(NAME));
      expect(errors()).not.toContain('vielleicht');
    },
    START_LIMIT_MS * 2,
  );
});
