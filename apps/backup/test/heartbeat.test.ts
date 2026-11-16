import { describe, expect, it } from 'vitest';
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
  const heartbeat = httpHeartbeat({ okUrl: OK_URL, failUrl: FAIL_URL, fetch, timeoutMs, log });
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
    const { calls, entries, heartbeat } = heartbeatWith(() => new Response(null, { status: 200 }));
    await expect(heartbeat.ok()).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(OK_URL);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body ?? undefined).toBeUndefined();
    expect(entries.filter((e) => e.event === 'heartbeat_failed')).toEqual([]);
  });

  it('posts to the failure address without a body', async () => {
    const { calls, entries, heartbeat } = heartbeatWith(() => new Response(null, { status: 204 }));
    await expect(heartbeat.failed()).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(FAIL_URL);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body ?? undefined).toBeUndefined();
    expect(entries.filter((e) => e.event === 'heartbeat_failed')).toEqual([]);
  });

  it('passes a time limit as abort signal', async () => {
    const { calls, heartbeat } = heartbeatWith(() => new Response(null, { status: 200 }), 60_000);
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
      fields: { signal: 'ok', status: 0 },
    });
  });

  it('logs a rejected ok signal with its status but without the address', async () => {
    const { entries, heartbeat } = heartbeatWith(() => new Response(null, { status: 500 }));
    await expect(heartbeat.ok()).resolves.toBeUndefined();
    expect(entries).toContainEqual({
      event: 'heartbeat_failed',
      fields: { signal: 'ok', status: 500 },
    });
    expectNoAddressLogged(entries);
  });

  it('logs a rejected failure signal with its status', async () => {
    const { entries, heartbeat } = heartbeatWith(() => new Response(null, { status: 503 }));
    await expect(heartbeat.failed()).resolves.toBeUndefined();
    expect(entries).toContainEqual({
      event: 'heartbeat_failed',
      fields: { signal: 'failed', status: 503 },
    });
    expectNoAddressLogged(entries);
  });

  it('treats a redirect answer as not delivered', async () => {
    const { entries, heartbeat } = heartbeatWith(() => new Response(null, { status: 302 }));
    await expect(heartbeat.ok()).resolves.toBeUndefined();
    expect(entries).toContainEqual({
      event: 'heartbeat_failed',
      fields: { signal: 'ok', status: 302 },
    });
  });

  it('logs a network error as status 0 without the address and resolves', async () => {
    const { entries, heartbeat } = heartbeatWith(() => {
      throw new TypeError(`fetch failed for ${OK_URL}`);
    });
    await expect(heartbeat.ok()).resolves.toBeUndefined();
    expect(entries).toContainEqual({
      event: 'heartbeat_failed',
      fields: { signal: 'ok', status: 0 },
    });
    expectNoAddressLogged(entries);
  });

  it('resolves even when fetch throws before returning a promise', async () => {
    const { log, entries } = recorder();
    const throwingFetch: typeof fetch = () => {
      throw new TypeError(`invalid request to ${FAIL_URL}`);
    };
    const heartbeat = httpHeartbeat({
      okUrl: OK_URL,
      failUrl: FAIL_URL,
      fetch: throwingFetch,
      timeoutMs: 10_000,
      log,
    });
    await expect(heartbeat.failed()).resolves.toBeUndefined();
    expect(entries).toContainEqual({
      event: 'heartbeat_failed',
      fields: { signal: 'failed', status: 0 },
    });
    expectNoAddressLogged(entries);
  });
});
