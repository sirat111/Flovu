import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWatcherHeartbeatPing,
  createWatcherReset,
  createWatcherSend,
} from '../src/error-report/send.js';

// Versand an den Wächter (ADR 0060 Abschnitt 6): ein POST mit JSON, kurzes Zeitlimit, Umleitungen werden
// nicht verfolgt. `true` nur bei 2xx; alles andere — Umleitung, Fehlerstatus, Ablehnung, Zeitlimit — ist
// `false`. Der Versand wirft nie und schreibt nichts. Geprüft gegen einen echten Server auf 127.0.0.1.

interface Received {
  readonly method: string | undefined;
  readonly path: string | undefined;
  readonly contentType: string | undefined;
  readonly body: string;
}

const BODY = JSON.stringify({ status: 'error', at: '2026-11-16T09:30:00.000Z' });

let server: Server;
let base: string;
let received: Received[];

function respond(request: IncomingMessage, response: ServerResponse): void {
  const path = request.url;
  if (path === '/hang') return; // antwortet nie
  if (path?.startsWith('/status/') === true) {
    response.statusCode = Number(path.slice('/status/'.length));
    response.end();
    return;
  }
  if (path === '/redirect') {
    response.statusCode = 302;
    response.setHeader('location', '/second');
    response.end();
    return;
  }
  if (path === '/redirect-307') {
    response.statusCode = 307;
    response.setHeader('location', '/second');
    response.end();
    return;
  }
  if (path?.startsWith('/answer/') === true) {
    response.statusCode = 200;
    response.setHeader('content-type', 'text/plain; charset=utf-8');
    response.end(decodeURIComponent(path.slice('/answer/'.length)));
    return;
  }
  if (path === '/endless') {
    // Kopf und erste Zeichen kommen, das Ende nie.
    response.statusCode = 200;
    response.write('OK');
    return;
  }
  if (path === '/flood') {
    response.statusCode = 200;
    response.end('x'.repeat(1_000_000));
    return;
  }
  response.statusCode = 200;
  response.end();
}

beforeEach(async () => {
  received = [];
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      received.push({
        method: request.method,
        path: request.url,
        contentType: request.headers['content-type'],
        body: Buffer.concat(chunks).toString('utf8'),
      });
      respond(request, response);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address: AddressInfo | string | null = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  base = `http://127.0.0.1:${String(address.port)}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  vi.restoreAllMocks();
});

describe('watcher send', () => {
  it.each([200, 202, 204])('posts the body as JSON and is true on status %i', async (status) => {
    const send = createWatcherSend({ url: `${base}/status/${String(status)}` });

    await expect(send(BODY)).resolves.toBe(true);

    expect(received).toStrictEqual([
      {
        method: 'POST',
        path: `/status/${String(status)}`,
        contentType: expect.stringContaining('application/json'),
        body: BODY,
      },
    ]);
  });

  it.each(['/redirect', '/redirect-307'])(
    'is false on a redirect and never follows it (%s)',
    async (path) => {
      const send = createWatcherSend({ url: `${base}${path}` });

      await expect(send(BODY)).resolves.toBe(false);

      expect(received.map((request) => request.path)).toEqual([path]);
    },
  );

  it.each([400, 404, 500, 503])('is false on status %i', async (status) => {
    const send = createWatcherSend({ url: `${base}/status/${String(status)}` });

    await expect(send(BODY)).resolves.toBe(false);
  });

  it('is false when the watcher does not answer within the time limit', async () => {
    const send = createWatcherSend({ url: `${base}/hang`, timeoutMs: 50 });

    await expect(send(BODY)).resolves.toBe(false);
  });

  it('is false when nobody listens at the address', async () => {
    const closed = createServer();
    await new Promise<void>((done) => closed.listen(0, '127.0.0.1', done));
    const address: AddressInfo | string | null = closed.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    await new Promise<void>((done) => closed.close(() => done()));
    const send = createWatcherSend({ url: `http://127.0.0.1:${String(address.port)}/` });

    await expect(send(BODY)).resolves.toBe(false);
  });

  it.each([
    [
      'rejects',
      (): Promise<Response> =>
        Promise.reject(new Error('connect failed: https://waechter.example.invalid/x')),
    ],
    [
      'throws',
      (): Promise<Response> => {
        throw new Error('connect failed: https://waechter.example.invalid/x');
      },
    ],
  ])('is false and writes nothing when fetch %s', async (_label, impl) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const logs = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const fetchImpl = vi.fn<typeof fetch>(impl);
    const send = createWatcherSend({ url: 'https://waechter.example.invalid/x', fetchImpl });

    await expect(send(BODY)).resolves.toBe(false);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    expect(logs).not.toHaveBeenCalled();
  });

  it('asks fetch not to follow redirects and to stop at the time limit', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 204 })),
    );
    const send = createWatcherSend({ url: 'https://waechter.example.invalid/x', fetchImpl });

    await expect(send(BODY)).resolves.toBe(true);

    const init = fetchImpl.mock.calls[0]?.[1];
    expect(init).toMatchObject({ method: 'POST', body: BODY, redirect: 'manual' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});

// Erfolgs-Ping, der den Wächter nach einer angenommenen Meldung wieder scharf stellt: derselbe Versandweg,
// aber ohne Inhalt. Auch er folgt keiner Umleitung, wirft nie und schreibt nichts.
describe('watcher reset ping', () => {
  it.each([200, 202, 204])('posts without content and is true on status %i', async (status) => {
    const reset = createWatcherReset({ url: `${base}/status/${String(status)}` });

    await expect(reset()).resolves.toBe(true);

    expect(received).toStrictEqual([
      { method: 'POST', path: `/status/${String(status)}`, contentType: undefined, body: '' },
    ]);
  });

  it.each(['/redirect', '/redirect-307'])(
    'is false on a redirect and never follows it (%s)',
    async (path) => {
      const reset = createWatcherReset({ url: `${base}${path}` });

      await expect(reset()).resolves.toBe(false);

      expect(received.map((request) => request.path)).toEqual([path]);
    },
  );

  it.each([400, 404, 500])('is false on status %i', async (status) => {
    const reset = createWatcherReset({ url: `${base}/status/${String(status)}` });

    await expect(reset()).resolves.toBe(false);
  });

  it('is false when the watcher does not answer within the time limit', async () => {
    const reset = createWatcherReset({ url: `${base}/hang`, timeoutMs: 50 });

    await expect(reset()).resolves.toBe(false);
  });

  it('is false and writes nothing when fetch rejects with the address in its message', async () => {
    const spies = (['error', 'warn', 'log'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.reject(new Error('connect failed: https://waechter.example.invalid/x')),
    );
    const reset = createWatcherReset({ url: 'https://waechter.example.invalid/x', fetchImpl });

    await expect(reset()).resolves.toBe(false);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

// Der Wächter antwortet auch dann mit 200, wenn er den Ruf nicht zählt: Die Adresse gibt es nicht (mehr), oder es
// kamen zu viele in kurzer Zeit. Nur der Text verrät es. Ein solcher Ruf löst keinen Alarm aus und gilt deshalb als
// nicht angenommen. Der Text selbst wird nie geschrieben.
describe('watcher answer', () => {
  const calls = [
    ['report', (url: string) => createWatcherSend({ url, timeoutMs: 1_000 })(BODY)],
    ['reset ping', (url: string) => createWatcherReset({ url, timeoutMs: 1_000 })()],
    ['heartbeat ping', (url: string) => createWatcherHeartbeatPing({ url, timeoutMs: 1_000 })()],
  ] satisfies [string, (url: string) => Promise<boolean>][];

  it.each(calls)('is false for a %s the watcher answers but does not count', async (_l, call) => {
    for (const text of ['OK (not found)', 'OK (rate limited)', 'OK (not found)\n']) {
      await expect(call(`${base}/answer/${encodeURIComponent(text)}`)).resolves.toBe(false);
    }
  });

  it.each(calls)('is true for a %s with any other answer', async (_l, call) => {
    for (const text of ['OK', '', 'accepted', 'x'.repeat(100)]) {
      await expect(call(`${base}/answer/${encodeURIComponent(text)}`)).resolves.toBe(true);
    }
    await expect(call(`${base}/flood`)).resolves.toBe(true);
  });

  it('is false when the answer never ends', async () => {
    const send = createWatcherSend({ url: `${base}/endless`, timeoutMs: 100 });

    await expect(send(BODY)).resolves.toBe(false);
  });
});

describe('watcher heartbeat ping', () => {
  it('posts without content', async () => {
    const ping = createWatcherHeartbeatPing({ url: `${base}/status/200` });

    await expect(ping()).resolves.toBe(true);

    expect(received).toStrictEqual([
      { method: 'POST', path: '/status/200', contentType: undefined, body: '' },
    ]);
  });
});
