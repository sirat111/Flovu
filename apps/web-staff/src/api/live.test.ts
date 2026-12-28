import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installClientErrorReporter,
  type ClientErrorReporter,
} from '../error-report/client-error-report';
import { liveState } from '../live/live.test-support';
import { createLiveApi, openLiveStream } from './live';

// Live-Meldung (ADR 0076): Stand same-origin mit Zeitlimit und geprüfter Antwort; die Leitung über `EventSource`.

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>((input) => {
    const res = new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
    Object.defineProperty(res, 'url', { value: `http://localhost:5173${String(input)}` });
    return Promise.resolve(res);
  });
}

let report: ReturnType<typeof vi.fn<ClientErrorReporter['report']>>;

beforeEach(() => {
  report = vi.fn<ClientErrorReporter['report']>();
  installClientErrorReporter({ report });
});

afterEach(() => {
  installClientErrorReporter(null);
  vi.unstubAllGlobals();
});

describe('getLiveState', () => {
  it('liest den Stand same-origin per GET und gibt ihn geprüft zurück', async () => {
    const state = liveState({ ringing_count: 2 });
    const fetchImpl = reply(200, state);
    expect(await createLiveApi(fetchImpl, 1000).getLiveState()).toEqual({ status: 'ok', state });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/live/state');
    expect(init).toMatchObject({ method: 'GET', credentials: 'same-origin' });
  });

  it.each([
    [401, 'session_expired'],
    [403, 'error'],
    [429, 'error'],
    [503, 'error'],
  ] as const)('macht aus %i „%s“', async (status, expected) => {
    expect(await createLiveApi(reply(status, {}), 1000).getLiveState()).toEqual({
      status: expected,
    });
  });

  it('meldet eine Antwort, die nicht zum Schema passt', async () => {
    const result = await createLiveApi(reply(200, { ringing_count: 1 }), 1000).getLiveState();
    expect(result).toEqual({ status: 'error' });
    expect(report).toHaveBeenCalledWith(
      'client.schema_mismatch',
      expect.objectContaining({ route: '/api/live/state' }),
    );
  });

  it('sagt ohne Netz `network`', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    expect(await createLiveApi(fetchImpl, 1000).getLiveState()).toEqual({ status: 'network' });
  });
});

describe('sendSignOfLife', () => {
  it('schickt das Zeichen same-origin per POST ohne Inhalt und sagt, ob es zählt', async () => {
    const fetchImpl = reply(200, { counts: true });
    expect(await createLiveApi(fetchImpl, 1000).sendSignOfLife()).toEqual({
      status: 'ok',
      counts: true,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/devices/sign-of-life');
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin' });
    expect(init?.body).toBeUndefined();
    expect(await createLiveApi(reply(200, { counts: false }), 1000).sendSignOfLife()).toEqual({
      status: 'ok',
      counts: false,
    });
  });

  it.each([
    [401, 'session_expired'],
    [403, 'error'],
    [429, 'error'],
    [503, 'error'],
  ] as const)('macht aus %i „%s“', async (status, expected) => {
    expect(await createLiveApi(reply(status, {}), 1000).sendSignOfLife()).toEqual({
      status: expected,
    });
  });

  it('meldet eine Antwort, die nicht zum Schema passt', async () => {
    const result = await createLiveApi(reply(200, { counts: 'ja' }), 1000).sendSignOfLife();
    expect(result).toEqual({ status: 'error' });
    expect(report).toHaveBeenCalledWith(
      'client.schema_mismatch',
      expect.objectContaining({ route: '/api/devices/sign-of-life' }),
    );
  });

  it('sagt ohne Netz `network`', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    expect(await createLiveApi(fetchImpl, 1000).sendSignOfLife()).toEqual({ status: 'network' });
  });
});

describe('openLiveStream', () => {
  it('öffnet die Leitung des Servers', () => {
    const urls: string[] = [];
    class FakeEventSource {
      readonly readyState = 0;
      constructor(url: string) {
        urls.push(url);
      }
      addEventListener() {}
      close() {}
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    expect(openLiveStream()).toBeInstanceOf(FakeEventSource);
    expect(urls).toEqual(['/api/live/stream']);
  });

  it('gibt ohne `EventSource` nichts zurück', () => {
    vi.stubGlobal('EventSource', undefined);
    expect(openLiveStream()).toBeNull();
  });
});
