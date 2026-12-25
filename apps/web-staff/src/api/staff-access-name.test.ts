import { afterEach, describe, expect, it, vi } from 'vitest';
import { STAFF_ACCESS_NAME_HEADER, STAFF_ACCESS_REFUSED_STATUS } from '@fluvo/schemas';
import { timedRequest } from './http';
import { nameStaffAccess, onStaffAccessRefused } from './staff-access-name';

// Jede Anfrage dieses Fensters nennt den Betreiber-Zugriff, den es anzeigt (ADR 0075); ohne Zugriff nennt keine einen.
// Lehnt der Server die Angabe ab, erfährt es die App genau einmal, nachdem der Aufrufer seine Antwort gelesen hat.
// Erfundene Kennungen.

const A = '0d0d0d0d-0000-4000-8000-00000000a094/2026-10-06T10:00:00.000Z';
const B = '0d0d0d0d-0000-4000-8000-00000000b093/2026-10-06T10:20:00.000Z';
const { otherAccess, notNamed } = STAFF_ACCESS_REFUSED_STATUS;

function answering(status: number) {
  return vi.fn<typeof fetch>(async () => new Response(null, { status }));
}

function send(
  fetchImpl: typeof fetch,
  init: RequestInit = {},
  handle = (res: Response) => res.status,
) {
  return timedRequest(fetchImpl, '/api/x', init, 60_000, handle);
}

function headersOf(fetchImpl: ReturnType<typeof answering>): Headers {
  return new Headers(fetchImpl.mock.calls[0]?.[1]?.headers);
}

const stops: (() => void)[] = [];
function listen(): string[] {
  const heard: string[] = [];
  stops.push(onStaffAccessRefused(() => heard.push('refused')));
  return heard;
}

afterEach(() => {
  nameStaffAccess(null);
  for (const stop of stops.splice(0)) stop();
});

describe('der genannte Zugriff', () => {
  it('steht an jeder Anfrage, lesend wie ändernd, neben den eigenen Kopfzeilen', async () => {
    nameStaffAccess(A);
    const reading = answering(200);
    const writing = answering(200);
    await send(reading, { method: 'GET' });
    await send(writing, { method: 'POST', headers: { 'content-type': 'application/json' } });

    expect(headersOf(reading).get(STAFF_ACCESS_NAME_HEADER)).toBe(A);
    expect(headersOf(writing).get(STAFF_ACCESS_NAME_HEADER)).toBe(A);
    expect(headersOf(writing).get('content-type')).toBe('application/json');
  });

  it('fehlt ohne Zugriff und nach seinem Ende', async () => {
    const before = answering(200);
    await send(before);
    nameStaffAccess(A);
    nameStaffAccess(null);
    const after = answering(200);
    await send(after);

    expect(headersOf(before).has(STAFF_ACCESS_NAME_HEADER)).toBe(false);
    expect(headersOf(after).has(STAFF_ACCESS_NAME_HEADER)).toBe(false);
  });
});

describe('eine abgelehnte Angabe', () => {
  it.each([
    ['anderer Zugriff', otherAccess],
    ['ohne Angabe', notNamed],
  ])('meldet sich nach der Antwort des Aufrufers (%s)', async (_label, status) => {
    const heard = listen();
    nameStaffAccess(A);
    const order: string[] = [];
    await send(answering(status), {}, (res) => {
      order.push(`gelesen, gemeldet: ${heard.length}`);
      return res.status;
    });

    expect(order).toEqual(['gelesen, gemeldet: 0']);
    expect(heard).toEqual(['refused']);
  });

  it('meldet sich auch in einem Fenster ohne Zugriff, etwa dem einer Person', async () => {
    const heard = listen();
    await send(answering(notNamed));
    expect(heard).toEqual(['refused']);
  });

  it('meldet sich auch, wenn der Aufrufer beim Lesen scheitert', async () => {
    const heard = listen();
    await send(answering(otherAccess), {}, () => {
      throw new Error('unlesbar');
    });
    expect(heard).toEqual(['refused']);
  });

  it('gilt nicht mehr, wenn das Fenster inzwischen einen anderen Zugriff zeigt', async () => {
    const heard = listen();
    nameStaffAccess(A);
    const late = send(answering(otherAccess));
    nameStaffAccess(B);
    await late;
    expect(heard).toEqual([]);
  });

  it.each([200, 400, 401, 403, 404, 409, 500])(
    'ist nur, was der Server so nennt (%i nicht)',
    async (status) => {
      const heard = listen();
      nameStaffAccess(A);
      await send(answering(status));
      expect(heard).toEqual([]);
    },
  );

  it('erreicht niemanden mehr nach dem Abmelden', async () => {
    const heard: string[] = [];
    const stop = onStaffAccessRefused(() => heard.push('refused'));
    stop();
    await send(answering(otherAccess));
    expect(heard).toEqual([]);
  });
});
