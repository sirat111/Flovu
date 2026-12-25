import { describe, expect, it, vi } from 'vitest';
import { createStaffAccessApi } from './staff-access';

// „Zugriff beenden“ des Betreibers im Betrieb (ADR 0075): der einzige ändernde Weg, den diese Sitzung gehen darf.
// 204 heißt beendet, 401 heißt, es gab keinen Zugriff (mehr), 403 heißt, im Browser ist nur noch eine Person
// angemeldet, 412 heißt, im Browser läuft inzwischen ein anderer Zugriff; alles andere ist ein Fehler mit typisiertem Ergebnis,
// nichts wird geworfen. `fetch` wird hereingereicht.

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function stubFetch(responder: () => Promise<Response> | Response): {
  readonly fetchImpl: typeof fetch;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), init });
    return responder();
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe('web-staff API layer: endAccess', () => {
  it('maps 204 to ended (POST, same-origin, fixed path)', async () => {
    const { fetchImpl, calls } = stubFetch(() => new Response(null, { status: 204 }));
    const api = createStaffAccessApi(fetchImpl);

    expect(await api.endAccess()).toEqual({ status: 'ended' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/staff-access/end');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
  });

  it('sends keepalive only when asked, so a page change does not cancel the request', async () => {
    const { fetchImpl, calls } = stubFetch(() => new Response(null, { status: 204 }));
    const api = createStaffAccessApi(fetchImpl);

    expect(await api.endAccess()).toEqual({ status: 'ended' });
    expect(await api.endAccess({ keepalive: true })).toEqual({ status: 'ended' });

    expect(calls[0]?.init?.keepalive).toBeUndefined();
    expect(calls[1]?.init?.keepalive).toBe(true);
    expect(calls[1]?.url).toBe('/api/staff-access/end');
    expect(calls[1]?.init?.method).toBe('POST');
  });

  it('maps 401 to not_active, 403 to person_session, 500 to error', async () => {
    const api401 = createStaffAccessApi(
      stubFetch(() => new Response(null, { status: 401 })).fetchImpl,
    );
    const api403 = createStaffAccessApi(
      stubFetch(() => new Response(null, { status: 403 })).fetchImpl,
    );
    const api500 = createStaffAccessApi(
      stubFetch(() => new Response(null, { status: 500 })).fetchImpl,
    );

    expect(await api401.endAccess()).toEqual({ status: 'not_active' });
    expect(await api403.endAccess()).toEqual({ status: 'person_session' });
    expect(await api500.endAccess()).toEqual({ status: 'error' });
  });

  it('maps 412 to other_access: another access runs in this browser and goes on', async () => {
    const api = createStaffAccessApi(
      stubFetch(() => new Response(null, { status: 412 })).fetchImpl,
    );
    expect(await api.endAccess()).toEqual({ status: 'other_access' });
  });

  it('maps a rejected fetch to network and our own abort to timeout', async () => {
    const rejecting = createStaffAccessApi((async () => {
      throw new TypeError('offline');
    }) as typeof fetch);
    expect(await rejecting.endAccess()).toEqual({ status: 'network' });

    vi.useFakeTimers();
    try {
      const hanging = createStaffAccessApi(
        ((_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          })) as typeof fetch,
        1000,
      );
      const pending = hanging.endAccess();
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toEqual({ status: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });
});
