import { describe, expect, it, vi } from 'vitest';
import { timedRequest } from './http';

// Gemeinsamer Transport mit Zeitlimit (ADR 0037) und Abbruch durch den Aufrufer: ist das Signal des
// Aufrufers schon abgebrochen, geht keine Anfrage hinaus — der Abbruch wirkt wie das Zeitlimit, und
// `handle` liest nichts.

describe('timedRequest: Abbruch durch den Aufrufer', () => {
  it('schickt mit einem schon abgebrochenen Signal keine Anfrage und meldet den Abbruch wie das Zeitlimit', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    const handle = vi.fn(() => 'gelesen');
    const controller = new AbortController();
    controller.abort();

    const result = await timedRequest(fetchImpl, '/api/x', {}, 60_000, handle, controller.signal);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(handle).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'timeout' });
  });
});
