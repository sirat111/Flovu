// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSubmissionSignal } from '../new-order/submission-signal';
import { QUIET_BEFORE_UPDATE_MS, type AppUpdate } from './app-update';
import { startBrowserAppUpdate } from './browser-app-update';
import { createWorkHolds } from './work-holds';

// Die Einbindung im Browser: echte Registrierung, Merkzettel der App und das Absturz-Signal des
// Entwurfsspeichers. Hängt die äußerste Fehlergrenze statt der App, sind die Merkzettel losgelassen; ihre
// Warnung vor einer ungeklärten Anlage darf ein selbsttätiges Neuladen trotzdem nicht wegwischen.

class FakeWorker extends EventTarget {
  state: ServiceWorkerState = 'installed';
  readonly messages: unknown[] = [];
  postMessage(message: unknown): void {
    this.messages.push(message);
  }
}

function stubBrowser(worker: FakeWorker): void {
  const registration = Object.assign(new EventTarget(), {
    active: {},
    installing: null,
    waiting: worker,
    update: () => Promise.resolve(),
  });
  const container = Object.assign(new EventTarget(), {
    controller: {},
    register: () => Promise.resolve(registration),
  });
  Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
  Object.defineProperty(document, 'readyState', { value: 'complete', configurable: true });
}

let running: AppUpdate | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  setSubmissionSignal('none');
});

afterEach(() => {
  running?.stop();
  running = null;
  vi.useRealTimers();
  setSubmissionSignal('none');
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(document, 'readyState');
});

describe('startBrowserAppUpdate', () => {
  it('tut ohne Service Worker nichts', () => {
    expect(startBrowserAppUpdate(createWorkHolds(), () => undefined)).toBeNull();
  });

  it('übernimmt im Leerlauf nach der Ruhefrist', async () => {
    const worker = new FakeWorker();
    stubBrowser(worker);
    running = startBrowserAppUpdate(createWorkHolds(), () => undefined);

    await vi.advanceTimersByTimeAsync(QUIET_BEFORE_UPDATE_MS);

    expect(worker.messages).toEqual([{ type: 'SKIP_WAITING' }]);
  });

  it('wartet, solange die App etwas hält', async () => {
    const worker = new FakeWorker();
    stubBrowser(worker);
    const holds = createWorkHolds();
    const release = holds.hold();
    running = startBrowserAppUpdate(holds, () => undefined);

    await vi.advanceTimersByTimeAsync(QUIET_BEFORE_UPDATE_MS * 10);
    expect(worker.messages).toEqual([]);

    release();
    await vi.advanceTimersByTimeAsync(QUIET_BEFORE_UPDATE_MS);
    expect(worker.messages).toEqual([{ type: 'SKIP_WAITING' }]);
  });

  it.each(['pending', 'open'] as const)(
    'wartet nach einem Absturz mit dem Signal %s, auch ohne Merkzettel',
    async (signal) => {
      const worker = new FakeWorker();
      stubBrowser(worker);
      setSubmissionSignal(signal);
      running = startBrowserAppUpdate(createWorkHolds(), () => undefined);

      await vi.advanceTimersByTimeAsync(QUIET_BEFORE_UPDATE_MS * 10);

      expect(worker.messages).toEqual([]);
    },
  );

  it('übernimmt, sobald das Absturz-Signal frei wird, auch ohne Wechsel der Merkzettel', async () => {
    const worker = new FakeWorker();
    stubBrowser(worker);
    setSubmissionSignal('pending');
    running = startBrowserAppUpdate(createWorkHolds(), () => undefined);
    await vi.advanceTimersByTimeAsync(QUIET_BEFORE_UPDATE_MS);
    expect(worker.messages).toEqual([]);

    setSubmissionSignal('none');
    await vi.advanceTimersByTimeAsync(QUIET_BEFORE_UPDATE_MS);

    expect(worker.messages).toEqual([{ type: 'SKIP_WAITING' }]);
  });

  it('meldet das Festhängen, wenn sich der Service Worker nicht registrieren lässt', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const container = Object.assign(new EventTarget(), {
      controller: null,
      register: () => Promise.reject(new Error('registrierung abgelehnt')),
    });
    Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
    Object.defineProperty(document, 'readyState', { value: 'complete', configurable: true });

    running = startBrowserAppUpdate(createWorkHolds(), () => undefined);
    await vi.advanceTimersByTimeAsync(0);

    expect(running?.stuck()).toBe(true);
    expect(report).toHaveBeenCalled();
    report.mockRestore();
  });
});
