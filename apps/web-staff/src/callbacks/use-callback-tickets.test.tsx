import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolveCallbackTicketResult } from '../api/callback-tickets';
import {
  installClientErrorReporter,
  type ClientErrorReporter,
} from '../error-report/client-error-report';
import { WorkHoldsProvider, createWorkHolds } from '../pwa/work-holds';
import { fakeCallbacksApi, listOf, ticket, ticketId } from './callback.test-support';
import { CALLBACKS_POLL_MS, useCallbackTickets } from './use-callback-tickets';

// Offene Rückruf-Zettel: abgefragt wie der Druckzustand, dazu „Erledigt“. Erledigt gilt am Server endgültig (ADR 0074
// B4), deshalb geht es erst nach dem „Rückgängig“ hinaus. Verlässt jemand vorher die Seite, geht es sofort hinaus statt
// verloren. Die Uhr ist gefälscht.

interface Props {
  readonly offline?: boolean;
  readonly paused?: boolean;
}

function setup(fake: ReturnType<typeof fakeCallbacksApi>, initialProps: Props = {}) {
  const onSessionExpired = vi.fn<() => void>();
  const holds = createWorkHolds();
  const hook = renderHook(
    (props: Props) => useCallbackTickets(fake.api, { ...props, onSessionExpired }),
    {
      initialProps,
      wrapper: ({ children }) => <WorkHoldsProvider value={holds}>{children}</WorkHoldsProvider>,
    },
  );
  return { ...hook, holds, onSessionExpired };
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const openIds = (view: ReturnType<typeof useCallbackTickets>) => view.open.map((t) => t.ticket_id);

let visibility: DocumentVisibilityState = 'visible';
function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

let report: ReturnType<typeof vi.fn<ClientErrorReporter['report']>>;

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  report = vi.fn<ClientErrorReporter['report']>();
  installClientErrorReporter({ report });
});

afterEach(() => {
  installClientErrorReporter(null);
  vi.useRealTimers();
});

describe('Abfrage', () => {
  it('fragt beim Einhängen und danach im Takt', async () => {
    const fake = fakeCallbacksApi([listOf([ticket(1)]), listOf([ticket(1), ticket(2)])]);
    const { result } = setup(fake);
    await advance();
    expect(openIds(result.current)).toEqual([ticketId(1)]);
    await advance(CALLBACKS_POLL_MS);
    expect(openIds(result.current)).toEqual([ticketId(1), ticketId(2)]);
    expect(fake.calls()).toBe(2);
  });

  it('ruht ohne Verbindung und in einer anderen Ansicht, behält aber die Liste', async () => {
    const fake = fakeCallbacksApi([listOf([ticket(1)])]);
    const { result, rerender } = setup(fake);
    await advance();
    rerender({ offline: true });
    await advance(3 * CALLBACKS_POLL_MS);
    rerender({ offline: true, paused: true });
    rerender({ paused: true });
    await advance(3 * CALLBACKS_POLL_MS);
    expect(fake.calls()).toBe(1);
    expect(openIds(result.current)).toEqual([ticketId(1)]);
  });

  it('sagt auch dann, dass die Liste alt ist, wenn die Übersicht jeweils nur kurz offen ist', async () => {
    const fake = fakeCallbacksApi([listOf([ticket(1)]), { status: 'error' }]);
    const { result, rerender } = setup(fake);
    await advance();
    for (const _visit of [1, 2]) {
      expect(result.current.unknownSince).toBeNull();
      rerender({ paused: true });
      await advance(5 * CALLBACKS_POLL_MS);
      rerender({ paused: false });
      await advance();
    }
    expect(result.current.unknownSince).not.toBeNull();
  });

  it('schickt nichts hinaus, wenn die Verbindung während der Frist abreißt', async () => {
    const fake = fakeCallbacksApi([listOf([ticket(1)])]);
    const { result, rerender } = setup(fake);
    await advance();
    act(() => result.current.resolve(ticket(1)));
    rerender({ offline: true });
    act(() => result.current.commit());
    await advance();
    expect(fake.resolved).toEqual([]);
    expect(openIds(result.current)).toEqual([ticketId(1)]);
    expect(result.current.failures.get(ticketId(1))).toBe('rejected');
  });

  it('nennt nach einer Minute ohne Antwort, seit wann die Liste nicht aktuell ist', async () => {
    const fake = fakeCallbacksApi([listOf([ticket(1)]), { status: 'error' }]);
    const { result } = setup(fake);
    await advance();
    const since = new Date(Date.now()).toISOString();
    await advance(CALLBACKS_POLL_MS);
    expect(result.current.unknownSince).toBeNull();
    await advance(CALLBACKS_POLL_MS);
    expect(result.current.unknownSince).toBe(since);
    expect(openIds(result.current)).toEqual([ticketId(1)]);
  });

  it('meldet eine abgelaufene Sitzung einmal und hört auf zu fragen', async () => {
    const fake = fakeCallbacksApi([{ status: 'session_expired' }]);
    const { onSessionExpired } = setup(fake);
    await advance(3 * CALLBACKS_POLL_MS);
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(fake.calls()).toBe(1);
  });
});

describe('Erledigt', () => {
  it('schickt nichts, solange „Rückgängig“ möglich ist, und danach auch nicht', async () => {
    const fake = fakeCallbacksApi([listOf([ticket(1)])]);
    const { result, holds } = setup(fake);
    await advance();
    act(() => result.current.resolve(ticket(1)));
    expect(openIds(result.current)).toEqual([]);
    expect(result.current.undoTicket?.ticket_id).toBe(ticketId(1));
    // Ein Neuladen der App dazwischen verlöre das Erledigen.
    expect(holds.isHeld()).toBe(true);

    act(() => result.current.undo());
    await advance(CALLBACKS_POLL_MS);
    expect(openIds(result.current)).toEqual([ticketId(1)]);
    expect(fake.resolved).toEqual([]);
    expect(holds.isHeld()).toBe(false);
  });

  it('schickt nach der Frist genau einmal und fragt dann neu', async () => {
    const fake = fakeCallbacksApi([listOf([ticket(1)]), listOf([])]);
    const { result, holds } = setup(fake);
    await advance();
    act(() => result.current.resolve(ticket(1)));
    act(() => result.current.commit());
    act(() => result.current.commit());
    await advance();
    expect(fake.resolved).toEqual([ticketId(1)]);
    expect(fake.calls()).toBe(2);
    expect(openIds(result.current)).toEqual([]);
    expect(holds.isHeld()).toBe(false);
  });

  it('schickt das erste sofort, wenn ein zweiter erledigt wird', async () => {
    const fake = fakeCallbacksApi([listOf([ticket(1), ticket(2)])]);
    const { result } = setup(fake);
    await advance();
    act(() => result.current.resolve(ticket(1)));
    act(() => result.current.resolve(ticket(2)));
    expect(fake.resolved).toEqual([ticketId(1)]);
    expect(result.current.undoTicket?.ticket_id).toBe(ticketId(2));
    await advance();
  });

  it.each([
    ['die Ansicht wechselt', (h: ReturnType<typeof setup>) => h.rerender({ paused: true })],
    ['die Hülle geht (Person wechseln)', (h: ReturnType<typeof setup>) => h.unmount()],
    ['der Tab verborgen wird', () => act(() => setVisibility('hidden'))],
    [
      'die Seite geschlossen wird',
      () => act(() => void window.dispatchEvent(new Event('pagehide'))),
    ],
  ])('schickt sofort, wenn %s', async (_name, leave) => {
    const fake = fakeCallbacksApi([listOf([ticket(1)])]);
    const hook = setup(fake);
    await advance();
    act(() => hook.result.current.resolve(ticket(1)));
    leave(hook);
    await advance();
    expect(fake.resolved).toEqual([ticketId(1)]);
  });

  it.each(['rejected', 'unclear'] as const)('zeigt den Zettel nach „%s“ wieder', async (status) => {
    const fake = fakeCallbacksApi([listOf([ticket(1)])], () => ({ status }));
    const { result } = setup(fake);
    await advance();
    act(() => result.current.resolve(ticket(1)));
    act(() => result.current.commit());
    await advance();
    expect(openIds(result.current)).toEqual([ticketId(1)]);
    expect(result.current.failures.get(ticketId(1))).toBe(status);
  });

  it('meldet einen unerwarteten Wurf und behandelt ihn als offen', async () => {
    const fake = fakeCallbacksApi([listOf([ticket(1)])], () => Promise.reject(new Error('kaputt')));
    const { result } = setup(fake);
    await advance();
    act(() => result.current.resolve(ticket(1)));
    act(() => result.current.commit());
    await advance();
    expect(result.current.failures.get(ticketId(1))).toBe('unclear');
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[1]).toMatchObject({
      route: '/api/callback-tickets/:id/resolve',
    });
  });

  it('hält einen gelöschten Zettel (404) nicht für einen Fehler', async () => {
    const fake = fakeCallbacksApi([listOf([ticket(1)]), listOf([])], () => ({
      status: 'not_found',
    }));
    const { result } = setup(fake);
    await advance();
    act(() => result.current.resolve(ticket(1)));
    act(() => result.current.commit());
    await advance();
    expect(openIds(result.current)).toEqual([]);
    expect(result.current.failures.size).toBe(0);
  });

  it('gibt eine abgelaufene Sitzung nach oben und zeigt den Zettel wieder', async () => {
    const fake = fakeCallbacksApi([listOf([ticket(1)])], () => ({ status: 'session_expired' }));
    const { result, onSessionExpired } = setup(fake);
    await advance();
    act(() => result.current.resolve(ticket(1)));
    act(() => result.current.commit());
    await advance();
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(openIds(result.current)).toEqual([ticketId(1)]);
  });

  it('lässt den Zettel verborgen, solange die Antwort aussteht', async () => {
    let answer: (value: ResolveCallbackTicketResult) => void = () => undefined;
    const fake = fakeCallbacksApi(
      [listOf([ticket(1)])],
      () =>
        new Promise<ResolveCallbackTicketResult>((resolve) => {
          answer = resolve;
        }),
    );
    const { result, holds } = setup(fake);
    await advance();
    act(() => result.current.resolve(ticket(1)));
    act(() => result.current.commit());
    await advance(CALLBACKS_POLL_MS);
    expect(openIds(result.current)).toEqual([]);
    expect(holds.isHeld()).toBe(true);
    answer({ status: 'ok', changed: true });
    await advance();
    expect(holds.isHeld()).toBe(false);
  });
});
