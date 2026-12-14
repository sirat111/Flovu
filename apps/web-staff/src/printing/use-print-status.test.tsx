import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrintingStatusResponse } from '@fluvo/schemas';
import type { GetPrintingStatusResult, PrintingStatusApi } from '../api/printing';
import {
  installClientErrorReporter,
  type ClientErrorReporter,
} from '../error-report/client-error-report';
import {
  PRINT_STATUS_POLL_MS,
  PRINT_STATUS_UNKNOWN_AFTER_MS,
  usePrintStatus,
} from './use-print-status';

// Druckzustand für die Hinweise oben auf der Seite: abgefragt beim Einhängen und danach alle 30 Sekunden, nie zwei
// Abfragen zugleich. Bei verborgenem Tab ruht die Abfrage; bei der Rückkehr fragt die Seite sofort. Scheitert eine
// Abfrage, bleibt der letzte gute Stand stehen; gelingt 60 Sekunden lang keine, gilt der Stand als unbekannt seit der
// letzten gelungenen. Ohne Verbindung wird nicht gefragt, bei ihrer Rückkehr sofort. Die Uhr ist gefälscht. Erfundene
// Testdaten.

function statusAt(checkedAt: string, printer: PrintingStatusResponse['printer'] = { state: 'ok' }) {
  return {
    printer,
    waiting: [],
    waiting_more: 0,
    checked_at: checkedAt,
  } satisfies PrintingStatusResponse;
}

const FIRST = statusAt('2026-10-06T16:00:00.000Z');
const SECOND = statusAt('2026-10-06T16:00:30.000Z', { state: 'silent', last_seen_at: null });

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

type Answer = GetPrintingStatusResult | Promise<GetPrintingStatusResult>;

// Antworten der Reihe nach; die letzte gilt für alle weiteren Abfragen.
function statusApi(answers: Answer[]) {
  const queue = [...answers];
  let calls = 0;
  const api: PrintingStatusApi = {
    getPrintingStatus() {
      calls += 1;
      const next = queue.length > 1 ? queue.shift() : queue[0];
      return Promise.resolve(next ?? { status: 'error' });
    },
  };
  return { api, calls: () => calls };
}

let visibility: DocumentVisibilityState = 'visible';
function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  });
});

describe('usePrintStatus', () => {
  it('fragt beim Einhängen und gibt den Stand zurück', async () => {
    const { api, calls } = statusApi([{ status: 'ok', printing: FIRST }]);

    const { result } = renderHook(() => usePrintStatus(api));
    await advance(0);

    expect(calls()).toBe(1);
    expect(result.current.status).toEqual(FIRST);
  });

  it('fragt nach 30 Sekunden erneut und übernimmt den neuen Stand', async () => {
    const { api, calls } = statusApi([
      { status: 'ok', printing: FIRST },
      { status: 'ok', printing: SECOND },
    ]);

    const { result } = renderHook(() => usePrintStatus(api));
    await advance(0);
    await advance(PRINT_STATUS_POLL_MS - 1);
    expect(calls()).toBe(1);

    await advance(1);

    expect(calls()).toBe(2);
    expect(result.current.status).toEqual(SECOND);
  });

  it('ruht bei verborgenem Tab und fragt bei der Rückkehr sofort', async () => {
    const { api, calls } = statusApi([{ status: 'ok', printing: FIRST }]);
    renderHook(() => usePrintStatus(api));
    await advance(0);

    act(() => setVisibility('hidden'));
    await advance(PRINT_STATUS_POLL_MS * 3);
    expect(calls()).toBe(1);

    act(() => setVisibility('visible'));
    await advance(0);

    expect(calls()).toBe(2);
  });

  it('lässt bei einem Fehler den letzten guten Stand stehen', async () => {
    const { api } = statusApi([
      { status: 'ok', printing: FIRST },
      { status: 'network' },
      { status: 'error' },
    ]);

    const { result } = renderHook(() => usePrintStatus(api));
    await advance(0);
    expect(result.current.status).toEqual(FIRST);

    await advance(PRINT_STATUS_POLL_MS);
    await advance(PRINT_STATUS_POLL_MS);

    expect(result.current.status).toEqual(FIRST);
  });

  it('startet keine zweite Abfrage, solange eine läuft', async () => {
    const pending = deferred<GetPrintingStatusResult>();
    const { api, calls } = statusApi([pending.promise, { status: 'ok', printing: SECOND }]);
    renderHook(() => usePrintStatus(api));
    await advance(0);

    await advance(PRINT_STATUS_POLL_MS * 2);
    act(() => setVisibility('hidden'));
    act(() => setVisibility('visible'));
    await advance(0);

    expect(calls()).toBe(1);

    await act(async () => {
      pending.resolve({ status: 'ok', printing: FIRST });
      await pending.promise;
    });
    await advance(PRINT_STATUS_POLL_MS);
    expect(calls()).toBe(2);
  });

  it('meldet den Stand als unbekannt seit der letzten gelungenen Abfrage, wenn 60 Sekunden keine gelingt', async () => {
    vi.setSystemTime(new Date('2026-10-06T16:00:00.000Z'));
    const { api } = statusApi([{ status: 'ok', printing: FIRST }, { status: 'network' }]);

    const { result } = renderHook(() => usePrintStatus(api, { now: () => Date.now() }));
    await advance(0);
    expect(result.current.unknownSince).toBeNull();

    await advance(PRINT_STATUS_POLL_MS);
    expect(result.current.unknownSince).toBeNull();

    await advance(PRINT_STATUS_POLL_MS);

    expect(result.current.unknownSince).toBe('2026-10-06T16:00:00.000Z');
    expect(result.current.status).toEqual(FIRST);
  });

  it('meldet den Stand als unbekannt seit dem Einhängen, wenn nie eine Abfrage gelingt', async () => {
    vi.setSystemTime(new Date('2026-10-06T16:00:00.000Z'));
    const { api } = statusApi([{ status: 'timeout' }]);

    const { result } = renderHook(() => usePrintStatus(api, { now: () => Date.now() }));
    await advance(PRINT_STATUS_POLL_MS * 2);

    expect(result.current.unknownSince).toBe('2026-10-06T16:00:00.000Z');
  });

  it('nimmt „unbekannt“ mit der nächsten gelungenen Abfrage zurück', async () => {
    vi.setSystemTime(new Date('2026-10-06T16:00:00.000Z'));
    const { api } = statusApi([
      { status: 'ok', printing: FIRST },
      { status: 'error' },
      { status: 'error' },
      { status: 'ok', printing: SECOND },
    ]);

    const { result } = renderHook(() => usePrintStatus(api, { now: () => Date.now() }));
    await advance(PRINT_STATUS_POLL_MS * 2);
    expect(result.current.unknownSince).not.toBeNull();

    await advance(PRINT_STATUS_POLL_MS);

    expect(result.current.unknownSince).toBeNull();
    expect(result.current.status).toEqual(SECOND);
  });

  it('fragt ohne Verbindung nicht und sofort, sobald sie zurück ist', async () => {
    const { api, calls } = statusApi([{ status: 'ok', printing: FIRST }]);
    const { rerender } = renderHook(({ offline }) => usePrintStatus(api, { offline }), {
      initialProps: { offline: true },
    });
    await advance(PRINT_STATUS_POLL_MS * 3);
    expect(calls()).toBe(0);

    rerender({ offline: false });
    await advance(0);

    expect(calls()).toBe(1);
  });

  it('hört beim Wechsel nach offline auf zu fragen', async () => {
    const { api, calls } = statusApi([{ status: 'ok', printing: FIRST }]);
    const { rerender } = renderHook(({ offline }) => usePrintStatus(api, { offline }), {
      initialProps: { offline: false },
    });
    await advance(0);
    expect(calls()).toBe(1);

    rerender({ offline: true });
    await advance(PRINT_STATUS_POLL_MS * 3);

    expect(calls()).toBe(1);
  });

  it('meldet eine unerwartet werfende Abfrage über den Meldeweg und fragt weiter', async () => {
    const report = vi.fn<ClientErrorReporter['report']>();
    installClientErrorReporter({ report });
    try {
      let calls = 0;
      const api: PrintingStatusApi = {
        getPrintingStatus() {
          calls += 1;
          return Promise.reject(new TypeError('kaputt'));
        },
      };
      renderHook(() => usePrintStatus(api));
      await advance(0);

      expect(report).toHaveBeenCalledWith(
        'client.unexpected',
        expect.objectContaining({ route: '/api/printing/status' }),
      );
      await advance(PRINT_STATUS_POLL_MS);
      expect(calls).toBe(2);
    } finally {
      installClientErrorReporter(null);
    }
  });

  it('zählt eine Pause nicht als Fehlversuch und lässt den letzten Stand bis zur ersten Antwort stehen', async () => {
    vi.setSystemTime(new Date('2026-10-06T16:00:00.000Z'));
    const pending = deferred<GetPrintingStatusResult>();
    const { api } = statusApi([{ status: 'ok', printing: FIRST }, pending.promise]);
    const { result, rerender } = renderHook(
      ({ paused }) => usePrintStatus(api, { paused, now: () => Date.now() }),
      { initialProps: { paused: false } },
    );
    await advance(0);

    rerender({ paused: true });
    await advance(90_000);
    expect(result.current.unknownSince).toBeNull();

    rerender({ paused: false });
    await advance(0);
    expect(result.current.unknownSince).toBeNull();
    expect(result.current.status).toEqual(FIRST);

    // Ohne Antwort beginnt die Frist mit der Rückkehr neu.
    await advance(PRINT_STATUS_UNKNOWN_AFTER_MS - 1);
    expect(result.current.unknownSince).toBeNull();
    await advance(PRINT_STATUS_POLL_MS);
    expect(result.current.unknownSince).toBe('2026-10-06T16:00:00.000Z');
  });

  it('hält zwei Fehlversuche kurz nach der Rückkehr nicht schon für „unbekannt“', async () => {
    vi.setSystemTime(new Date('2026-10-06T16:00:00.000Z'));
    const { api } = statusApi([{ status: 'ok', printing: FIRST }, { status: 'network' }]);
    const { result, rerender } = renderHook(
      ({ paused }) => usePrintStatus(api, { paused, now: () => Date.now() }),
      { initialProps: { paused: false } },
    );
    await advance(0);
    rerender({ paused: true });
    await advance(10 * PRINT_STATUS_POLL_MS - 5000);
    rerender({ paused: false });
    // Sofort gefragt und fünf Sekunden später im Takt: beide Male ist das WLAN noch nicht da.
    await advance(6000);
    expect(result.current.unknownSince).toBeNull();
    expect(result.current.status).toEqual(FIRST);
  });

  it('zählt einen verborgenen Tab nicht als Fehlversuch', async () => {
    vi.setSystemTime(new Date('2026-10-06T16:00:00.000Z'));
    const pending = deferred<GetPrintingStatusResult>();
    const { api } = statusApi([{ status: 'ok', printing: FIRST }, pending.promise]);
    const { result } = renderHook(() => usePrintStatus(api, { now: () => Date.now() }));
    await advance(0);

    act(() => setVisibility('hidden'));
    await advance(90_000);
    expect(result.current.unknownSince).toBeNull();

    act(() => setVisibility('visible'));
    await advance(PRINT_STATUS_UNKNOWN_AFTER_MS - 1);

    expect(result.current.unknownSince).toBeNull();
    expect(result.current.status).toEqual(FIRST);
  });

  it('zählt die Zeit ohne Verbindung mit', async () => {
    vi.setSystemTime(new Date('2026-10-06T16:00:00.000Z'));
    const { api } = statusApi([{ status: 'ok', printing: FIRST }]);
    const { result, rerender } = renderHook(
      ({ offline }) => usePrintStatus(api, { offline, now: () => Date.now() }),
      { initialProps: { offline: false } },
    );
    await advance(0);

    rerender({ offline: true });
    await advance(PRINT_STATUS_POLL_MS * 2);

    expect(result.current.unknownSince).toBe('2026-10-06T16:00:00.000Z');
  });

  it('fragt sofort noch einmal, wenn die Verbindung zurückkam, während eine Abfrage lief', async () => {
    const pending = deferred<GetPrintingStatusResult>();
    const { api, calls } = statusApi([pending.promise, { status: 'ok', printing: SECOND }]);
    const { result, rerender } = renderHook(({ offline }) => usePrintStatus(api, { offline }), {
      initialProps: { offline: false },
    });
    await advance(0);

    rerender({ offline: true });
    rerender({ offline: false });
    await advance(0);
    expect(calls()).toBe(1);

    await act(async () => {
      pending.resolve({ status: 'network' });
      await pending.promise;
    });
    await advance(0);

    expect(calls()).toBe(2);
    expect(result.current.status).toEqual(SECOND);
  });

  it('meldet „unbekannt“ gleich nach einer gescheiterten Abfrage, nicht erst im nächsten Takt', async () => {
    vi.setSystemTime(new Date('2026-10-06T16:00:00.000Z'));
    const pending = deferred<GetPrintingStatusResult>();
    const { api } = statusApi([
      { status: 'ok', printing: FIRST },
      { status: 'network' },
      pending.promise,
    ]);
    const { result } = renderHook(() => usePrintStatus(api, { now: () => Date.now() }));
    await advance(0);
    await advance(PRINT_STATUS_POLL_MS);
    // Der Takt bei 60 Sekunden startet eine Abfrage; ob sie scheitert, ist da noch offen.
    await advance(PRINT_STATUS_POLL_MS + 1_000);
    expect(result.current.unknownSince).toBeNull();

    await act(async () => {
      pending.resolve({ status: 'timeout' });
      await pending.promise;
    });

    expect(result.current.unknownSince).toBe('2026-10-06T16:00:00.000Z');
  });

  it('fragt nach dem Abbau nicht mehr', async () => {
    const { api, calls } = statusApi([{ status: 'ok', printing: FIRST }]);
    const { unmount } = renderHook(() => usePrintStatus(api));
    await advance(0);

    unmount();
    await advance(PRINT_STATUS_POLL_MS * 3);

    expect(calls()).toBe(1);
  });
});
