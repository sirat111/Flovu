import { act, renderHook } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuthApi } from '../api/auth';
import type { HealthApi, HealthCheckResult } from '../api/health';
import { createTransportSignal, type TransportSignal } from './transport-signal';
import {
  CONNECTIVITY_RETRY_MS,
  useConnectivity,
  type ConnectivityTicker,
} from './use-connectivity';

// Verbindungszustand auf App-Ebene: hört auf `offline`/`online` des Fensters, auf Fokus und Rückkehr in
// den Tab, auf den Takt und auf die Meldungen der Anfragen (Transport-Signal). Geprüft wird über die
// hereingereichte Health-Prüfung, genau eine zur Zeit, und nur solange offline oder gestört — online nie
// im Takt; der Takt läuft nur, solange offline oder gestört. Online macht nur eine erfolgreiche Prüfung:
// weder das `online`-Ereignis noch eine beliebige HTTP-Antwort (etwa vom WLAN-Anmeldeportal). Bekommt die
// Prüfung 5xx, ist der Server gestört (`degraded`) — für die Annahme wie offline. Die Uhr ist gefälscht (Fake-Timer), der Takt
// hereingereicht oder mit der Standard-Frist von 10 s.

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const REACHABLE: HealthCheckResult = { status: 'reachable' };
const UNREACHABLE: HealthCheckResult = { status: 'unreachable' };
const SERVER_ERROR: HealthCheckResult = { status: 'server_error' };

// Health-Prüfung, deren Antworten der Test einzeln freigibt (die älteste offene zuerst).
function fakeHealth(): {
  readonly api: HealthApi;
  readonly calls: () => number;
  answer(result: HealthCheckResult): Promise<void>;
  fail(): Promise<void>;
} {
  const open: Deferred<HealthCheckResult>[] = [];
  let calls = 0;
  const settle = async (apply: (entry: Deferred<HealthCheckResult>) => void) => {
    const next = open.shift();
    if (next === undefined) throw new Error('test setup: keine Prüfung offen');
    await act(async () => {
      apply(next);
      await vi.advanceTimersByTimeAsync(0);
    });
  };
  return {
    api: {
      check() {
        calls += 1;
        const next = deferred<HealthCheckResult>();
        open.push(next);
        return next.promise;
      },
    },
    calls: () => calls,
    answer: (result) => settle((entry) => entry.resolve(result)),
    fail: () => settle((entry) => entry.reject(new Error('vertragswidrig geworfen'))),
  };
}

function manualTicker(): {
  readonly ticker: ConnectivityTicker;
  tick(): Promise<void>;
  started: () => number;
  stopped: () => number;
} {
  let onTick: () => void = () => undefined;
  let starts = 0;
  let stops = 0;
  return {
    ticker: (handler) => {
      starts += 1;
      onTick = handler;
      return () => {
        stops += 1;
        onTick = () => undefined;
      };
    },
    async tick() {
      await act(async () => {
        onTick();
        await vi.advanceTimersByTimeAsync(0);
      });
    },
    started: () => starts,
    stopped: () => stops,
  };
}

async function fire(target: Window | Document, type: string): Promise<void> {
  await act(async () => {
    target.dispatchEvent(new Event(type));
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function report(
  transport: TransportSignal,
  event: 'answered' | 'unreachable' | 'server_error',
): Promise<void> {
  await act(async () => {
    transport.report(event);
    await vi.advanceTimersByTimeAsync(0);
  });
}

function setBrowserOnline(value: boolean): void {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);
}

function StrictWrapper({ children }: { readonly children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

function setup(opts: { readonly ticker?: ConnectivityTicker; readonly strict?: boolean } = {}) {
  const health = fakeHealth();
  const transport = createTransportSignal();
  const view = renderHook(
    () =>
      useConnectivity(
        opts.ticker === undefined
          ? { health: health.api, transport }
          : { health: health.api, transport, ticker: opts.ticker },
      ),
    opts.strict === true ? { wrapper: StrictWrapper } : {},
  );
  return { health, transport, view };
}

// Geht über eine gescheiterte Prüfung nach offline.
async function goOffline(
  health: ReturnType<typeof fakeHealth>,
  transport: TransportSignal,
): Promise<void> {
  await report(transport, 'unreachable');
  await health.answer(UNREACHABLE);
}

beforeEach(() => {
  vi.useFakeTimers();
  setBrowserOnline(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useConnectivity: Start', () => {
  it('beginnt online und prüft dabei nichts', () => {
    const { health, view } = setup();

    expect(view.result.current).toBe('online');
    expect(health.calls()).toBe(0);
  });

  it('beginnt offline, wenn der Browser beim Start offline meldet', () => {
    setBrowserOnline(false);
    const { view } = setup();

    expect(view.result.current).toBe('offline');
  });
});

describe('useConnectivity: Browser meldet „offline“', () => {
  it('gilt sofort als offline, ohne Prüfung', async () => {
    const { health, view } = setup();

    await fire(window, 'offline');

    expect(view.result.current).toBe('offline');
    expect(health.calls()).toBe(0);
  });

  it('wird durch das `online`-Ereignis allein nicht online, sondern prüft genau einmal', async () => {
    const { health, view } = setup();
    await fire(window, 'offline');

    await fire(window, 'online');

    expect(view.result.current).toBe('offline');
    expect(health.calls()).toBe(1);

    await health.answer(REACHABLE);
    expect(view.result.current).toBe('online');
  });

  it('bleibt offline, wenn die Prüfung nach `online` scheitert', async () => {
    const { health, view } = setup();
    await fire(window, 'offline');
    await fire(window, 'online');

    await health.answer(UNREACHABLE);

    expect(view.result.current).toBe('offline');
  });
});

describe('useConnectivity: gescheiterte Anfrage', () => {
  it('prüft genau einmal und zeigt solange „wird geprüft“', async () => {
    const { health, transport, view } = setup();

    await report(transport, 'unreachable');
    await report(transport, 'unreachable');

    expect(view.result.current).toBe('checking');
    expect(health.calls()).toBe(1);
  });

  it('geht offline, wenn die Prüfung scheitert', async () => {
    const { health, transport, view } = setup();

    await goOffline(health, transport);

    expect(view.result.current).toBe('offline');
  });

  it('bleibt online, wenn die Prüfung den Server erreicht', async () => {
    const { health, transport, view } = setup();
    await report(transport, 'unreachable');

    await health.answer(REACHABLE);

    expect(view.result.current).toBe('online');
  });

  it('gilt als offline, wenn die Prüfung vertragswidrig wirft — nie bleibt „wird geprüft“ hängen', async () => {
    const { health, transport, view } = setup();
    await report(transport, 'unreachable');

    await health.fail();

    expect(view.result.current).toBe('offline');
  });

  it('wird offline durch eine HTTP-Antwort nicht online, sondern prüft — online erst nach Erfolg', async () => {
    const { health, transport, view } = setup();
    await goOffline(health, transport);

    await report(transport, 'answered');

    expect(view.result.current).toBe('offline');
    expect(health.calls()).toBe(2);
    await health.answer(REACHABLE);
    expect(view.result.current).toBe('online');
  });

  it('bleibt während der Prüfung „wird geprüft“, auch wenn eine andere Anfrage antwortet', async () => {
    const { health, transport, view } = setup();
    await report(transport, 'unreachable');

    await report(transport, 'answered');

    expect(view.result.current).toBe('checking');
    await health.answer(UNREACHABLE);
    expect(view.result.current).toBe('offline');
  });
});

describe('useConnectivity: WLAN-Anmeldeportal nach einem Ausfall', () => {
  it('bleibt offline, wenn die Sitzungsabfrage 200 mit HTML bekommt und die Prüfung scheitert', async () => {
    const { health, transport, view } = setup();
    await goOffline(health, transport);
    // Testdouble für die globale fetch-Signatur; die Überladungen lassen sich ohne Cast nicht nachbilden.
    const portal = (async () =>
      new Response('<!doctype html><title>WLAN-Anmeldung (erfunden)</title>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as typeof fetch;
    const auth = createAuthApi(portal, 1_000, transport);

    await act(async () => {
      await auth.getSession();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(view.result.current).toBe('offline');
    expect(health.calls()).toBe(2);
    await health.answer(UNREACHABLE);
    expect(view.result.current).toBe('offline');
  });
});

describe('useConnectivity: Server gestört', () => {
  it('prüft nach einer Anfrage mit 5xx und gilt als gestört, wenn auch die Prüfung 5xx bekommt', async () => {
    const { health, transport, view } = setup();

    await report(transport, 'server_error');
    expect(view.result.current).toBe('checking');
    expect(health.calls()).toBe(1);

    await health.answer(SERVER_ERROR);
    expect(view.result.current).toBe('degraded');
  });

  it('bleibt online, wenn nach einer Anfrage mit 5xx die Prüfung gelingt', async () => {
    const { health, transport, view } = setup();

    await report(transport, 'server_error');
    await health.answer(REACHABLE);

    expect(view.result.current).toBe('online');
  });

  it('prüft gestört im Takt weiter und wird online, sobald die Prüfung gelingt', async () => {
    const clock = manualTicker();
    const { health, transport, view } = setup({ ticker: clock.ticker });
    await report(transport, 'server_error');
    await health.answer(SERVER_ERROR);

    await clock.tick();
    expect(health.calls()).toBe(2);
    await health.answer(SERVER_ERROR);
    expect(view.result.current).toBe('degraded');

    await clock.tick();
    await health.answer(REACHABLE);
    expect(view.result.current).toBe('online');
  });
});

describe('useConnectivity: neue Prüfung, wenn „fällig“ ohne Zeichnen wieder erreicht wird', () => {
  it('startet eine neue Prüfung und wertet die verworfene nicht', async () => {
    const transport = createTransportSignal();
    const open: Deferred<HealthCheckResult>[] = [];
    let calls = 0;
    const health: HealthApi = {
      check() {
        calls += 1;
        // Während die erste Prüfung startet, meldet der Browser „offline“ und gleich Fokus — alles im
        // selben Durchlauf, ohne Zeichnen dazwischen: wieder „fällig“.
        if (calls === 1) {
          window.dispatchEvent(new Event('offline'));
          window.dispatchEvent(new Event('focus'));
        }
        const next = deferred<HealthCheckResult>();
        open.push(next);
        return next.promise;
      },
    };
    const view = renderHook(() => useConnectivity({ health, transport }));

    await act(async () => {
      transport.report('unreachable');
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(calls).toBe(2);
    expect(view.result.current).toBe('offline');
    // Die verworfene erste Prüfung zählt nicht mehr.
    await act(async () => {
      open[0]?.resolve(REACHABLE);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(view.result.current).toBe('offline');
    await act(async () => {
      open[1]?.resolve(REACHABLE);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(view.result.current).toBe('online');
  });

  it('bleibt im StrictMode nicht in „wird geprüft“ hängen', async () => {
    const { health, transport, view } = setup({ strict: true });

    await report(transport, 'unreachable');
    for (let open = health.calls(); open > 0; open -= 1) {
      await health.answer(UNREACHABLE).catch(() => undefined);
    }

    expect(view.result.current).toBe('offline');
  });
});

describe('useConnectivity: Prüfungen nur solange offline', () => {
  it('startet den Takt erst offline und beendet ihn nach der Rückkehr', async () => {
    const clock = manualTicker();
    const { health, transport } = setup({ ticker: clock.ticker });
    expect(clock.started()).toBe(0);

    await goOffline(health, transport);
    expect(clock.started()).toBe(1);
    expect(clock.stopped()).toBe(0);

    await clock.tick();
    await health.answer(REACHABLE);

    expect(clock.stopped()).toBe(1);
    expect(clock.started()).toBe(1);
  });

  it('prüft offline bei jedem Takt erneut, bis eine Prüfung gelingt', async () => {
    const clock = manualTicker();
    const { health, transport, view } = setup({ ticker: clock.ticker });
    await goOffline(health, transport);
    expect(health.calls()).toBe(1);

    await clock.tick();
    expect(health.calls()).toBe(2);
    await health.answer(UNREACHABLE);

    await clock.tick();
    expect(health.calls()).toBe(3);
    await health.answer(REACHABLE);

    expect(view.result.current).toBe('online');
  });

  it('prüft online im Takt nie', async () => {
    const clock = manualTicker();
    const { health } = setup({ ticker: clock.ticker });

    await clock.tick();
    await clock.tick();

    expect(health.calls()).toBe(0);
  });

  it('startet keine zweite Prüfung, solange eine läuft', async () => {
    const clock = manualTicker();
    const { health, transport } = setup({ ticker: clock.ticker });
    await goOffline(health, transport);
    await clock.tick();

    await clock.tick();
    await fire(window, 'focus');

    expect(health.calls()).toBe(2);
  });

  it('prüft offline bei Fokus und bei Rückkehr in den Tab, online nicht', async () => {
    const { health, transport } = setup();

    await fire(window, 'focus');
    await fire(document, 'visibilitychange');
    expect(health.calls()).toBe(0);

    await goOffline(health, transport);
    await fire(window, 'focus');
    expect(health.calls()).toBe(2);
    await health.answer(UNREACHABLE);

    await fire(document, 'visibilitychange');
    expect(health.calls()).toBe(3);
  });

  it('prüft ohne hereingereichten Takt alle 10 Sekunden, solange offline', async () => {
    const { health, transport } = setup();
    await goOffline(health, transport);

    expect(CONNECTIVITY_RETRY_MS).toBe(10_000);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONNECTIVITY_RETRY_MS - 1);
    });
    expect(health.calls()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(health.calls()).toBe(2);
  });

  it('prüft ohne hereingereichten Takt online auch nach langer Zeit nicht', async () => {
    const { health } = setup();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * CONNECTIVITY_RETRY_MS);
    });

    expect(health.calls()).toBe(0);
  });
});

describe('useConnectivity: Aufräumen', () => {
  it('beendet Takt und Zuhörer beim Aushängen', async () => {
    const clock = manualTicker();
    const { health, transport, view } = setup({ ticker: clock.ticker });
    await goOffline(health, transport);
    expect(health.calls()).toBe(1);

    view.unmount();
    await report(transport, 'answered');
    await fire(window, 'online');
    await clock.tick();

    expect(clock.stopped()).toBe(1);
    expect(health.calls()).toBe(1);
  });
});
