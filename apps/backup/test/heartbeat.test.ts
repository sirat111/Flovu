import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { httpHeartbeat, offHeartbeat } from '../src/heartbeat.ts';
import type { Log, LogFields } from '../src/log.ts';

// Das Lebenszeichen sagt nur „lebt“ oder „gescheitert“ über die Adresse, ohne Inhalt (ADR 0062 D5,
// ADR 0060). Es darf einen Lauf nie scheitern lassen und verrät die Adresse nie im Log, denn wer
// sie kennt, kann falsche Lebenszeichen senden.

const OK_URL = 'https://heartbeat.example.invalid/ping/test-token-7c1e';
const FAIL_URL = 'https://heartbeat.example.invalid/ping/test-token-7c1e/fail';

type Call = { url: string; init: RequestInit | undefined };
type Entry = { event: string; fields: LogFields | undefined };

function recorder(): { entries: Entry[]; log: Log } {
  const entries: Entry[] = [];
  return { entries, log: (event, fields) => entries.push({ event, fields }) };
}

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function fakeFetch(respond: (call: Call) => Promise<Response> | Response): {
  calls: Call[];
  fetch: typeof fetch;
} {
  const calls: Call[] = [];
  const fetchFake: typeof fetch = async (input, init) => {
    const call = { url: urlOf(input), init };
    calls.push(call);
    return respond(call);
  };
  return { calls, fetch: fetchFake };
}

function heartbeatWith(
  respond: (call: Call) => Promise<Response> | Response,
  timeoutMs = 10_000,
): { calls: Call[]; entries: Entry[]; heartbeat: ReturnType<typeof httpHeartbeat> } {
  const { calls, fetch } = fakeFetch(respond);
  const { entries, log } = recorder();
  const heartbeat = httpHeartbeat({
    watcher: 'backup',
    okUrl: OK_URL,
    failUrl: FAIL_URL,
    fetch,
    timeoutMs,
    log,
  });
  return { calls, entries, heartbeat };
}

function expectNoAddressLogged(entries: readonly Entry[]): void {
  const text = JSON.stringify(entries);
  expect(text).not.toContain('heartbeat.example.invalid');
  expect(text).not.toContain('test-token-7c1e');
}

describe('offHeartbeat', () => {
  it('accepts both signals and does nothing', async () => {
    const heartbeat = offHeartbeat();
    await expect(heartbeat.ok()).resolves.toBeUndefined();
    await expect(heartbeat.failed()).resolves.toBeUndefined();
  });
});

describe('httpHeartbeat', () => {
  it('posts to the ok address without a body', async () => {
    const { calls, entries, heartbeat } = heartbeatWith(() => new Response('OK'));
    await expect(heartbeat.ok()).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(OK_URL);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body ?? undefined).toBeUndefined();
    expect(entries.filter((e) => e.event === 'heartbeat_failed')).toEqual([]);
  });

  it('posts to the failure address without a body', async () => {
    const { calls, entries, heartbeat } = heartbeatWith(() => new Response('OK'));
    await expect(heartbeat.failed()).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(FAIL_URL);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body ?? undefined).toBeUndefined();
    expect(entries.filter((e) => e.event === 'heartbeat_failed')).toEqual([]);
  });

  it('passes a time limit as abort signal', async () => {
    const { calls, heartbeat } = heartbeatWith(() => new Response('OK'), 60_000);
    await heartbeat.ok();
    const signal = calls[0]?.init?.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
  });

  it('gives up when the time limit runs out and still resolves', async () => {
    // Antwortet nie von selbst, nur der Abbruch über das Signal beendet die Anfrage.
    const { entries, heartbeat } = heartbeatWith(
      ({ init }) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) {
            reject(new Error('no signal passed'));
            return;
          }
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        }),
      5,
    );
    await expect(heartbeat.ok()).resolves.toBeUndefined();
    expect(entries).toContainEqual({
      event: 'heartbeat_failed',
      fields: { watcher: 'backup', signal: 'ok', status: 0 },
    });
  });

  it('logs a rejected ok signal with its status but without the address', async () => {
    const { entries, heartbeat } = heartbeatWith(() => new Response(null, { status: 500 }));
    await expect(heartbeat.ok()).resolves.toBeUndefined();
    expect(entries).toContainEqual({
      event: 'heartbeat_failed',
      fields: { watcher: 'backup', signal: 'ok', status: 500 },
    });
    expectNoAddressLogged(entries);
  });

  it('logs a rejected failure signal with its status', async () => {
    const { entries, heartbeat } = heartbeatWith(() => new Response(null, { status: 503 }));
    await expect(heartbeat.failed()).resolves.toBeUndefined();
    expect(entries).toContainEqual({
      event: 'heartbeat_failed',
      fields: { watcher: 'backup', signal: 'failed', status: 503 },
    });
    expectNoAddressLogged(entries);
  });

  it('treats a redirect answer as not delivered', async () => {
    const { entries, heartbeat } = heartbeatWith(() => new Response(null, { status: 302 }));
    await expect(heartbeat.ok()).resolves.toBeUndefined();
    expect(entries).toContainEqual({
      event: 'heartbeat_failed',
      fields: { watcher: 'backup', signal: 'ok', status: 302 },
    });
  });

  it('logs a network error as status 0 without the address and resolves', async () => {
    const { entries, heartbeat } = heartbeatWith(() => {
      throw new TypeError(`fetch failed for ${OK_URL}`);
    });
    await expect(heartbeat.ok()).resolves.toBeUndefined();
    expect(entries).toContainEqual({
      event: 'heartbeat_failed',
      fields: { watcher: 'backup', signal: 'ok', status: 0 },
    });
    expectNoAddressLogged(entries);
  });

  it('resolves even when fetch throws before returning a promise', async () => {
    const { log, entries } = recorder();
    const throwingFetch: typeof fetch = () => {
      throw new TypeError(`invalid request to ${FAIL_URL}`);
    };
    const heartbeat = httpHeartbeat({
      watcher: 'backup',
      okUrl: OK_URL,
      failUrl: FAIL_URL,
      fetch: throwingFetch,
      timeoutMs: 10_000,
      log,
    });
    await expect(heartbeat.failed()).resolves.toBeUndefined();
    expect(entries).toContainEqual({
      event: 'heartbeat_failed',
      fields: { watcher: 'backup', signal: 'failed', status: 0 },
    });
    expectNoAddressLogged(entries);
  });
});

// Der Wächter antwortet auch dann mit 200, wenn er den Ruf nicht zählt: Den Eintrag gibt es nicht (mehr), oder es kamen
// zu viele Rufe. Nur der Text verrät es. Als angekommen zählt deshalb allein die echte Bestätigung.
describe('httpHeartbeat, answer of the watcher', () => {
  const NOT_COUNTED = [
    ['a deleted entry', 'OK (not found)'],
    ['too many calls', 'OK (rate limited)'],
    ['a deleted entry with a line break', 'OK (not found)\n'],
    ['an empty answer', ''],
    ['a page that only starts like it', `OK${' '.repeat(80)}<html>`],
    ['some other page', '<html>Willkommen</html>'],
    ['a different spelling', 'ok'],
  ] as const;

  it.each(NOT_COUNTED)('logs %s as failed although the status is 200', async (_label, text) => {
    const { entries, heartbeat } = heartbeatWith(() => new Response(text));
    await expect(heartbeat.ok()).resolves.toBeUndefined();
    await expect(heartbeat.failed()).resolves.toBeUndefined();
    expect(entries).toEqual([
      {
        event: 'heartbeat_failed',
        fields: { watcher: 'backup', signal: 'ok', status: 200, reason: 'not_counted' },
      },
      {
        event: 'heartbeat_failed',
        fields: { watcher: 'backup', signal: 'failed', status: 200, reason: 'not_counted' },
      },
    ]);
  });

  it('logs an answer without a body as failed', async () => {
    const { entries, heartbeat } = heartbeatWith(() => new Response(null, { status: 204 }));
    await heartbeat.ok();
    expect(entries).toEqual([
      {
        event: 'heartbeat_failed',
        fields: { watcher: 'backup', signal: 'ok', status: 204, reason: 'not_counted' },
      },
    ]);
  });

  it.each(['OK', 'OK\n', ' OK\r\n'])('counts the confirmation %j', async (text) => {
    const { entries, heartbeat } = heartbeatWith(() => new Response(text));
    await heartbeat.ok();
    await heartbeat.failed();
    expect(entries).toEqual([]);
  });

  it('does not count the confirmation of a rejected call', async () => {
    const { entries, heartbeat } = heartbeatWith(() => new Response('OK', { status: 500 }));
    await heartbeat.ok();
    expect(entries).toEqual([
      { event: 'heartbeat_failed', fields: { watcher: 'backup', signal: 'ok', status: 500 } },
    ]);
  });

  it('does not count a confirmation followed by a broken character', async () => {
    const { entries, heartbeat } = heartbeatWith(() => new Response(Buffer.from('4f4bc3', 'hex')));
    await heartbeat.ok();
    expect(entries).toHaveLength(1);
  });

  // Sicherung und Löschregister melden an zwei Einträge und schreiben in dasselbe Protokoll.
  it('names the watcher entry that did not count the call', async () => {
    const { fetch } = fakeFetch(() => new Response('OK (not found)'));
    const { entries, log } = recorder();
    const addresses = { okUrl: OK_URL, failUrl: FAIL_URL };
    await httpHeartbeat({ watcher: 'register', ...addresses, fetch, timeoutMs: 10_000, log }).ok();
    expect(entries).toEqual([
      {
        event: 'heartbeat_failed',
        fields: { watcher: 'register', signal: 'ok', status: 200, reason: 'not_counted' },
      },
    ]);
  });

  // Die Antwort ist fremder Text: Sie könnte die Adresse wiederholen.
  it('never logs the text of the answer', async () => {
    const { entries, heartbeat } = heartbeatWith(() => new Response(`no such check: ${OK_URL}`));
    await heartbeat.ok();
    expect(entries).toHaveLength(1);
    expect(JSON.stringify(entries)).not.toContain('no such check');
    expectNoAddressLogged(entries);
  });
});

// Mit echter Verbindung: Umleitungen, abgebrochene und endlose Antworten verhalten sich dort anders als im Nachbau.
describe('httpHeartbeat over a real connection', () => {
  let server: Server;
  let base = '';
  const paths: string[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const path = request.url ?? '';
      paths.push(path);
      request.resume();
      if (path === '/redirect') {
        response.writeHead(302, { location: '/counted' }).end();
      } else if (path === '/deleted') {
        response.end('OK (not found)');
      } else if (path === '/endless') {
        // Beginnt wie eine Bestätigung und endet nie.
        response.write('OK');
      } else if (path === '/torn') {
        // Kündigt mehr an, als kommt: Die Verbindung reißt hinter dem „OK“ ab.
        response.writeHead(200, { 'content-length': '14' });
        response.write('OK', () => response.destroy());
      } else if (path === '/flood') {
        response.end('x'.repeat(1_000_000));
      } else {
        response.end('OK');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    base = `http://127.0.0.1:${String(port)}`;
  });
  beforeEach(() => {
    paths.length = 0;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function entriesFor(url: string, timeoutMs = 10_000): Promise<Entry[]> {
    const { entries, log } = recorder();
    const heartbeat = httpHeartbeat({
      watcher: 'backup',
      okUrl: url,
      failUrl: FAIL_URL,
      fetch,
      timeoutMs,
      log,
    });
    await expect(heartbeat.ok()).resolves.toBeUndefined();
    return entries;
  }

  it('counts the confirmation', async () => {
    expect(await entriesFor(`${base}/counted`)).toEqual([]);
  });

  it('logs a deleted entry as failed', async () => {
    expect(await entriesFor(`${base}/deleted`)).toEqual([
      {
        event: 'heartbeat_failed',
        fields: { watcher: 'backup', signal: 'ok', status: 200, reason: 'not_counted' },
      },
    ]);
  });

  it('does not follow a redirect, even to an address that would confirm', async () => {
    expect(await entriesFor(`${base}/redirect`)).toEqual([
      { event: 'heartbeat_failed', fields: { watcher: 'backup', signal: 'ok', status: 302 } },
    ]);
    expect(paths).toEqual(['/redirect']);
  });

  it('logs an answer that never ends as failed after the time limit', async () => {
    expect(await entriesFor(`${base}/endless`, 100)).toEqual([
      { event: 'heartbeat_failed', fields: { watcher: 'backup', signal: 'ok', status: 0 } },
    ]);
  });

  it('logs an answer that breaks off as failed', async () => {
    expect(await entriesFor(`${base}/torn`)).toEqual([
      { event: 'heartbeat_failed', fields: { watcher: 'backup', signal: 'ok', status: 0 } },
    ]);
  });

  it('logs a long answer as failed', async () => {
    expect(await entriesFor(`${base}/flood`)).toEqual([
      {
        event: 'heartbeat_failed',
        fields: { watcher: 'backup', signal: 'ok', status: 200, reason: 'not_counted' },
      },
    ]);
  });

  it('logs a refused connection as status 0', async () => {
    // Ein eben noch belegter, jetzt freier Port: Dort lauscht niemand.
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    expect(await entriesFor(`http://127.0.0.1:${String(port)}/`)).toEqual([
      { event: 'heartbeat_failed', fields: { watcher: 'backup', signal: 'ok', status: 0 } },
    ]);
  });
});
