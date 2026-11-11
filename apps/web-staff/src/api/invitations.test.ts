import { describe, expect, it, vi } from 'vitest';
import { createInvitationsApi } from './invitations';

// Einlösen an der Grenze (ADR 0050 Punkt 6): Token und PIN nur im Body, nie in der URL; jeder Fall ein
// typisiertes Ergebnis, jede Ablehnung ohne Auskunft zum Grund. Erfundene Testdaten.

const TOKEN = 'einladung-erfunden';
const PIN = '1357';
const OK_BODY = {
  ok: true,
  device_id: '0a11ce00-0000-4000-8000-000000000001',
  user_id: '0a11ce00-0000-4000-8000-000000000002',
  device_token: 'geraet-erfunden',
};

function respond(status: number, body: unknown = {}) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

describe('web-staff API layer: redeem invitation', () => {
  it('posts token and PIN only in the body and returns the device token', async () => {
    const fetchImpl = respond(200, OK_BODY);
    const api = createInvitationsApi(fetchImpl);

    expect(await api.redeem(TOKEN, PIN)).toEqual({ status: 'ok', deviceToken: 'geraet-erfunden' });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/invitations/redeem');
    expect(url).not.toContain(TOKEN);
    expect(url).not.toContain(PIN);
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ token: TOKEN, pin: PIN }));
  });

  it('treats 409 and 400 alike: one generic refusal', async () => {
    expect(await createInvitationsApi(respond(409)).redeem(TOKEN, PIN)).toEqual({
      status: 'invalid',
    });
    expect(await createInvitationsApi(respond(400)).redeem(TOKEN, PIN)).toEqual({
      status: 'invalid',
    });
  });

  it('maps 429 to throttled and anything else to error', async () => {
    expect(await createInvitationsApi(respond(429)).redeem(TOKEN, PIN)).toEqual({
      status: 'throttled',
    });
    expect(await createInvitationsApi(respond(500)).redeem(TOKEN, PIN)).toEqual({
      status: 'error',
    });
    expect(await createInvitationsApi(respond(403)).redeem(TOKEN, PIN)).toEqual({
      status: 'error',
    });
  });

  it('rejects a 200 whose body has the wrong form', async () => {
    const api = createInvitationsApi(respond(200, { ok: true, device_token: 'x' }));
    expect(await api.redeem(TOKEN, PIN)).toEqual({ status: 'error' });
  });

  it('maps a rejected fetch to network', async () => {
    const api = createInvitationsApi(
      vi.fn(async () => {
        throw new TypeError('failed');
      }),
    );
    expect(await api.redeem(TOKEN, PIN)).toEqual({ status: 'network' });
  });

  it('maps its own time limit to timeout', async () => {
    vi.useFakeTimers();
    try {
      const api = createInvitationsApi(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
        50,
      );
      const pending = api.redeem(TOKEN, PIN);
      await vi.advanceTimersByTimeAsync(60);
      expect(await pending).toEqual({ status: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });
});
