// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACTIVATION_LIMIT_MS,
  ANNOUNCE_AGAIN_MS,
  QUIET_BEFORE_UPDATE_MS,
  UPDATE_FAILURES_BEFORE_STUCK,
  startAppUpdate,
  type AppUpdate,
  type UpdateContainer,
  type UpdateRegistration,
  type UpdateWorker,
} from './app-update';

// Übernahme einer neuen App-Fassung auf einem dauerhaft laufenden Tablet (Q63): nur im Leerlauf, nie
// erzwungen, genau ein Neuladen. Registrierung, Takt, Ruhefrist und Neuladen sind hereingereicht; der
// Service Worker ist ein Testdouble, weil jsdom keinen kennt. Der echte läuft im Ende-zu-Ende-Test.

class FakeWorker extends EventTarget implements UpdateWorker {
  state: ServiceWorkerState = 'installed';
  readonly messages: unknown[] = [];
  failure: Error | null = null;
  postMessage(message: unknown): void {
    if (this.failure !== null) throw this.failure;
    this.messages.push(message);
  }
  become(state: ServiceWorkerState): void {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

class FakeRegistration extends EventTarget implements UpdateRegistration {
  active: unknown = {};
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  readonly update = vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined);
  find(worker: FakeWorker): void {
    this.installing = worker;
    this.dispatchEvent(new Event('updatefound'));
  }
}

class FakeContainer extends EventTarget implements UpdateContainer {
  controller: unknown = {};
  change(): void {
    this.dispatchEvent(new Event('controllerchange'));
  }
}

const SKIP = { type: 'SKIP_WAITING' };

interface Harness {
  readonly update: AppUpdate;
  readonly registration: FakeRegistration;
  readonly container: FakeContainer;
  readonly reload: ReturnType<typeof vi.fn<() => void>>;
  readonly report: ReturnType<typeof vi.fn<(error: unknown) => void>>;
  readonly quietDelays: number[];
  // Lässt die Ruhefrist ablaufen, falls sie läuft.
  elapseQuiet(): void;
  pendingQuiet(): number;
  // Lässt die Fristen mit genau dieser Dauer ablaufen.
  elapse(ms: number): void;
  pendingOf(ms: number): number;
  pendingAll(): number;
  tick(): void;
  stopped(): boolean;
  setBusy(next: boolean): void;
}

const started: AppUpdate[] = [];

async function start(
  setup: {
    readonly controller?: unknown;
    readonly active?: unknown;
    readonly waiting?: FakeWorker;
    readonly installing?: FakeWorker;
    readonly busy?: boolean;
    readonly registration?: FakeRegistration | null;
    readonly registrationFailure?: Error;
  } = {},
): Promise<Harness> {
  const registration = new FakeRegistration();
  if ('active' in setup) registration.active = setup.active;
  registration.waiting = setup.waiting ?? null;
  registration.installing = setup.installing ?? null;
  const container = new FakeContainer();
  if ('controller' in setup) container.controller = setup.controller;

  let busy = setup.busy ?? false;
  const busyListeners = new Set<() => void>();
  const pending = new Map<() => void, number>();
  const quietDelays: number[] = [];
  let onTick: () => void = () => undefined;
  let tickerStopped = false;
  const reload = vi.fn<() => void>();
  const report = vi.fn<(error: unknown) => void>();

  const update = startAppUpdate({
    container,
    registration:
      setup.registrationFailure !== undefined
        ? Promise.reject(setup.registrationFailure)
        : Promise.resolve(setup.registration === null ? null : registration),
    isBusy: () => busy,
    subscribeBusy: (listener) => {
      busyListeners.add(listener);
      return () => busyListeners.delete(listener);
    },
    reload,
    reportError: report,
    ticker: (tick) => {
      onTick = tick;
      return () => {
        tickerStopped = true;
      };
    },
    schedule: (onElapsed, ms) => {
      quietDelays.push(ms);
      pending.set(onElapsed, ms);
      return () => pending.delete(onElapsed);
    },
  });
  started.push(update);
  function pendingOf(ms: number): number {
    return [...pending.values()].filter((delay) => delay === ms).length;
  }
  function elapse(ms: number): void {
    const due = [...pending].filter(([, delay]) => delay === ms).map(([fire]) => fire);
    for (const fire of due) pending.delete(fire);
    for (const fire of due) fire();
  }
  // Die Registrierung kommt als Promise; danach hängt alles an seinen Ereignissen.
  await Promise.resolve();
  await Promise.resolve();

  return {
    update,
    registration,
    container,
    reload,
    report,
    quietDelays,
    elapseQuiet: () => elapse(QUIET_BEFORE_UPDATE_MS),
    pendingQuiet: () => pendingOf(QUIET_BEFORE_UPDATE_MS),
    elapse,
    pendingOf,
    pendingAll: () => pending.size,
    tick: () => onTick(),
    stopped: () => tickerStopped,
    setBusy: (next) => {
      busy = next;
      for (const listener of [...busyListeners]) listener();
    },
  };
}

afterEach(() => {
  for (const update of started.splice(0)) update.stop();
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('App-Fassung: Prüfen', () => {
  it('fragt je Takt und bei jeder Rückkehr nach einer neuen Fassung', async () => {
    const h = await start();
    expect(h.registration.update).not.toHaveBeenCalled();

    h.tick();
    expect(h.registration.update).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('focus'));
    expect(h.registration.update).toHaveBeenCalledTimes(2);

    document.dispatchEvent(new Event('visibilitychange'));
    expect(h.registration.update).toHaveBeenCalledTimes(3);
  });

  it('fragt nicht, wenn die App in den Hintergrund geht', async () => {
    const h = await start();
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });

    document.dispatchEvent(new Event('visibilitychange'));

    expect(h.registration.update).not.toHaveBeenCalled();
  });

  it('meldet eine gescheiterte Prüfung, statt sie zu verschlucken, und fragt beim nächsten Takt wieder', async () => {
    const h = await start();
    const failure = new Error('kein Netz');
    h.registration.update.mockRejectedValueOnce(failure);

    h.tick();
    await vi.waitFor(() => expect(h.report).toHaveBeenCalledWith(failure));

    h.tick();
    expect(h.registration.update).toHaveBeenCalledTimes(2);
  });

  it('tut ohne Registrierung nichts und meldet nichts', async () => {
    const h = await start({ registration: null });

    h.tick();
    h.elapseQuiet();

    expect(h.registration.update).not.toHaveBeenCalled();
    expect(h.report).not.toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
  });
});

describe('App-Fassung: Erkennen', () => {
  it('übernimmt nichts, solange keine neue Fassung wartet', async () => {
    const h = await start();

    h.elapseQuiet();

    expect(h.reload).not.toHaveBeenCalled();
  });

  it('erkennt eine schon wartende Fassung beim Start', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });

    h.elapseQuiet();

    expect(worker.messages).toEqual([SKIP]);
  });

  it('erkennt eine im Betrieb gefundene Fassung, sobald sie installiert ist, nicht vorher', async () => {
    const h = await start();
    h.elapseQuiet();
    const worker = new FakeWorker();
    worker.state = 'installing';

    h.registration.find(worker);
    expect(worker.messages).toEqual([]);

    worker.become('installed');
    expect(worker.messages).toEqual([]);

    h.elapseQuiet();
    expect(worker.messages).toEqual([SKIP]);
  });

  it('erkennt auch eine Fassung, die schon beim Start installiert wird', async () => {
    const worker = new FakeWorker();
    worker.state = 'installing';
    const h = await start({ installing: worker });
    h.elapseQuiet();

    worker.become('installed');
    h.elapseQuiet();

    expect(worker.messages).toEqual([SKIP]);
  });

  it('nimmt die allererste Installation nicht als neue Fassung', async () => {
    const h = await start({ controller: null, active: null });
    h.elapseQuiet();
    const worker = new FakeWorker();
    worker.state = 'installing';

    h.registration.find(worker);
    worker.become('installed');
    worker.become('activating');
    worker.become('activated');
    h.container.change();

    expect(worker.messages).toEqual([]);
    expect(h.reload).not.toHaveBeenCalled();
    expect(h.update.waitingWhileBusy()).toBe(false);
  });
});

describe('App-Fassung: Übernehmen', () => {
  it('lädt nach der Übernahme genau einmal neu, auch bei weiteren Meldungen (Schleifenschutz)', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });
    h.elapseQuiet();
    expect(h.reload).not.toHaveBeenCalled();

    worker.become('activating');
    h.container.change();
    worker.become('activated');
    h.container.change();
    h.elapseQuiet();
    window.dispatchEvent(new Event('pointerdown'));
    h.elapseQuiet();

    expect(worker.messages).toEqual([SKIP]);
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('übernimmt auf einer noch unkontrollierten Seite, sobald die neue Fassung aktiv ist', async () => {
    // Der erste Lauf eines frisch installierten Tablets: es läuft ein Service Worker, die Seite gehört
    // ihm aber nicht, also kommt nie ein Wechsel des Controllers.
    const worker = new FakeWorker();
    const h = await start({ controller: null, active: {}, waiting: worker });

    h.elapseQuiet();
    expect(worker.messages).toEqual([SKIP]);
    expect(h.reload).not.toHaveBeenCalled();

    worker.become('activated');

    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('übernimmt auch, wenn ein anderes Fenster die neue Fassung aktiviert hat', async () => {
    const h = await start();
    h.elapseQuiet();

    h.container.change();
    expect(h.reload).not.toHaveBeenCalled();

    h.elapseQuiet();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('kehrt zurück, wenn die wartende Fassung verworfen wird, und bleibt ohne Neuladen', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker, busy: true });
    expect(h.update.waitingWhileBusy()).toBe(true);

    h.registration.waiting = null;
    worker.become('redundant');
    h.setBusy(false);
    h.elapseQuiet();

    expect(worker.messages).toEqual([]);
    expect(h.reload).not.toHaveBeenCalled();
    expect(h.update.waitingWhileBusy()).toBe(false);
  });

  it('nimmt eine neuere Fassung, die die wartende ablöst', async () => {
    const older = new FakeWorker();
    const h = await start({ waiting: older, busy: true });
    const newer = new FakeWorker();
    newer.state = 'installing';

    h.registration.find(newer);
    h.registration.waiting = newer;
    newer.become('installed');
    older.become('redundant');
    h.setBusy(false);
    h.elapseQuiet();

    expect(older.messages).toEqual([]);
    expect(newer.messages).toEqual([SKIP]);
    expect(h.update.waitingWhileBusy()).toBe(false);
  });

  it('meldet, wenn sich die wartende Fassung nicht ansprechen lässt, und lädt nicht neu', async () => {
    const worker = new FakeWorker();
    worker.failure = new Error('nicht mehr da');
    const h = await start({ waiting: worker });

    h.elapseQuiet();

    expect(h.report).toHaveBeenCalledWith(worker.failure);
    expect(h.reload).not.toHaveBeenCalled();
  });
});

describe('App-Fassung: nie in eine offene Arbeit', () => {
  it('schickt nichts los, solange etwas offen ist, und übernimmt ohne Zeitlimit erst danach', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker, busy: true });

    // Beliebig viele Takte und abgelaufene Fristen ändern nichts: es gibt kein Zeitlimit.
    for (let n = 0; n < 50; n += 1) {
      h.tick();
      h.elapseQuiet();
    }
    expect(worker.messages).toEqual([]);

    h.setBusy(false);
    expect(worker.messages).toEqual([]);

    h.elapseQuiet();
    expect(worker.messages).toEqual([SKIP]);
  });

  it('lädt nicht neu, wenn die Arbeit erst nach dem Aktivieren beginnt, sondern erst nach ihrem Ende', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });
    h.elapseQuiet();
    expect(worker.messages).toEqual([SKIP]);

    h.setBusy(true);
    h.container.change();
    h.elapseQuiet();
    expect(h.reload).not.toHaveBeenCalled();

    h.setBusy(false);
    expect(h.reload).not.toHaveBeenCalled();

    h.elapseQuiet();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('wartet nach jeder Berührung und Taste die volle Ruhefrist ab', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });

    window.dispatchEvent(new Event('pointerdown'));
    expect(h.pendingQuiet()).toBe(1);
    expect(h.quietDelays.at(-1)).toBe(QUIET_BEFORE_UPDATE_MS);
    expect(worker.messages).toEqual([]);

    window.dispatchEvent(new Event('keydown'));
    expect(h.pendingQuiet()).toBe(1);
    expect(worker.messages).toEqual([]);

    h.elapseQuiet();
    expect(worker.messages).toEqual([SKIP]);
  });

  it('lädt nicht in eine Berührung zwischen Aktivieren und Neuladen', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });
    h.elapseQuiet();

    window.dispatchEvent(new Event('pointerdown'));
    h.container.change();
    expect(h.reload).not.toHaveBeenCalled();

    h.elapseQuiet();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('zählt die Rückkehr ans Tablet als Berührung', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });

    window.dispatchEvent(new Event('focus'));
    expect(h.pendingQuiet()).toBe(1);
    expect(worker.messages).toEqual([]);

    document.dispatchEvent(new Event('visibilitychange'));
    expect(h.pendingQuiet()).toBe(1);
    expect(worker.messages).toEqual([]);
  });

  it('nennt die wartende Fassung nur, solange etwas offen ist', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });
    expect(h.update.waitingWhileBusy()).toBe(false);

    const changed = vi.fn();
    h.update.subscribe(changed);
    h.setBusy(true);
    expect(h.update.waitingWhileBusy()).toBe(true);
    expect(changed).toHaveBeenCalled();

    h.setBusy(false);
    expect(h.update.waitingWhileBusy()).toBe(false);
  });

  it('nennt sie auch, wenn eine im Betrieb gefundene Fassung auf das Ende der Arbeit wartet', async () => {
    const h = await start({ busy: true });
    const changed = vi.fn();
    h.update.subscribe(changed);
    expect(h.update.waitingWhileBusy()).toBe(false);
    const worker = new FakeWorker();
    worker.state = 'installing';

    h.registration.find(worker);
    worker.become('installed');

    expect(h.update.waitingWhileBusy()).toBe(true);
    expect(changed).toHaveBeenCalled();
  });
});

describe('App-Fassung: Ende', () => {
  it('reagiert nach dem Ende auf nichts mehr und lässt nichts laufen', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });

    h.update.stop();

    expect(h.stopped()).toBe(true);
    expect(h.pendingAll()).toBe(0);
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('pointerdown'));
    document.dispatchEvent(new Event('visibilitychange'));
    h.setBusy(true);
    h.setBusy(false);
    h.container.change();
    h.elapseQuiet();
    expect(h.registration.update).not.toHaveBeenCalled();
    expect(worker.messages).toEqual([]);
    expect(h.reload).not.toHaveBeenCalled();
  });
});

describe('App-Fassung: Festhängen wird sichtbar', () => {
  async function failChecks(h: Harness, times: number): Promise<void> {
    for (let n = 0; n < times; n += 1) {
      h.registration.update.mockRejectedValueOnce(new Error('kein Netz'));
      h.tick();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    }
  }

  it('meldet nichts, solange alles läuft', async () => {
    const h = await start();
    expect(h.update.stuck()).toBe(false);
  });

  it('klemmt ohne Registrierung', async () => {
    const h = await start({ registration: null });
    expect(h.update.stuck()).toBe(true);
  });

  it('klemmt, wenn die Registrierung wirft, und meldet den Fehler', async () => {
    const failure = new Error('registrierung abgelehnt');
    const h = await start({ registrationFailure: failure });
    await vi.waitFor(() => expect(h.report).toHaveBeenCalledWith(failure));
    expect(h.update.stuck()).toBe(true);
  });

  // So antwortet ein Browser, in dem Service Worker gesperrt sind. Die Frage kommt aus einer Ansicht: Würfe sie, baute
  // sich deren Fehlermeldung endlos neu auf.
  it('klemmt, wenn der Browser gar keine Registrierung herausgibt, und wirft auch bei einer dringenden Frage nicht', async () => {
    const update = startAppUpdate({
      container: new FakeContainer(),
      registration: Promise.resolve(undefined),
      isBusy: () => false,
      subscribeBusy: () => () => undefined,
      reload: vi.fn(),
      reportError: vi.fn(),
      ticker: () => () => undefined,
      schedule: () => () => undefined,
    });
    started.push(update);
    await vi.waitFor(() => expect(update.stuck()).toBe(true));
    expect(() => update.needNewVersion()).not.toThrow();
  });

  it('klemmt, wenn sich eine neue Fassung mehrfach nacheinander nicht installieren lässt, bis es wieder gelingt', async () => {
    const h = await start();
    const find = () => {
      const worker = new FakeWorker();
      worker.state = 'installing';
      h.registration.find(worker);
      return worker;
    };
    for (let n = 0; n < UPDATE_FAILURES_BEFORE_STUCK; n += 1) {
      expect(h.update.stuck()).toBe(false);
      // Die Frage selbst gelingt jedes Mal: Sie endet, bevor die Installation scheitert.
      h.tick();
      await Promise.resolve();
      find().become('redundant');
    }
    expect(h.update.stuck()).toBe(true);
    expect(h.report).toHaveBeenCalledTimes(UPDATE_FAILURES_BEFORE_STUCK);

    find().become('installed');
    expect(h.update.stuck()).toBe(false);
  });

  it('zählt eine installierte Fassung, die eine neuere ablöst, nicht als gescheitert', async () => {
    const h = await start();
    for (let n = 0; n < UPDATE_FAILURES_BEFORE_STUCK; n += 1) {
      const worker = new FakeWorker();
      worker.state = 'installing';
      h.registration.find(worker);
      worker.become('installed');
      worker.become('redundant');
    }
    expect(h.update.stuck()).toBe(false);
    expect(h.report).not.toHaveBeenCalled();
  });

  it('sagt den Beobachtern, wenn es klemmt', async () => {
    const h = await start();
    const changed = vi.fn();
    h.update.subscribe(changed);

    await failChecks(h, UPDATE_FAILURES_BEFORE_STUCK);

    expect(changed).toHaveBeenCalled();
  });

  it('klemmt erst nach mehreren gescheiterten Prüfungen nacheinander', async () => {
    const h = await start();

    await failChecks(h, UPDATE_FAILURES_BEFORE_STUCK - 1);
    expect(h.update.stuck()).toBe(false);

    await failChecks(h, 1);
    expect(h.update.stuck()).toBe(true);
  });

  it('eine gelungene Prüfung setzt zurück und nimmt den Hinweis zurück', async () => {
    const h = await start();
    await failChecks(h, UPDATE_FAILURES_BEFORE_STUCK);
    expect(h.update.stuck()).toBe(true);

    h.tick();
    await vi.waitFor(() => expect(h.update.stuck()).toBe(false));

    await failChecks(h, UPDATE_FAILURES_BEFORE_STUCK - 1);
    expect(h.update.stuck()).toBe(false);
  });

  it('zählt gleichzeitig laufende Prüfungen als einen Fehlschlag: die Rückkehr ans Tablet löst zwei aus', async () => {
    const h = await start();
    h.registration.update.mockRejectedValue(new Error('kein Netz'));

    for (let round = 0; round < UPDATE_FAILURES_BEFORE_STUCK - 1; round += 1) {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.waitFor(() => expect(h.report).toHaveBeenCalledTimes((round + 1) * 2));
    }

    expect(h.update.stuck()).toBe(false);
  });

  it('klemmt unabhängig davon, ob etwas offen ist', async () => {
    const h = await start({ busy: true });
    await failChecks(h, UPDATE_FAILURES_BEFORE_STUCK);
    expect(h.update.stuck()).toBe(true);

    h.setBusy(false);
    expect(h.update.stuck()).toBe(true);
  });

  it('sagt nie zugleich „klemmt“ und „lädt gleich neu“, auch nicht nach gescheiterten Prüfungen', async () => {
    const h = await start({ waiting: new FakeWorker(), busy: true });
    await failChecks(h, UPDATE_FAILURES_BEFORE_STUCK);
    expect(h.update.stuck()).toBe(true);

    h.setBusy(false);

    expect(h.update.reloadSoon()).toBe(true);
    expect(h.update.stuck()).toBe(false);
  });
});

describe('App-Fassung: Zeitlimit beim Aktivieren', () => {
  async function skipped(waitingStays = true) {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });
    h.elapseQuiet();
    expect(worker.messages).toEqual([SKIP]);
    if (!waitingStays) h.registration.waiting = null;
    return { worker, h };
  }

  it('startet das Limit erst mit dem Ruf und klemmt nicht davor', async () => {
    const { h } = await skipped();
    expect(h.pendingOf(ACTIVATION_LIMIT_MS)).toBe(1);
    expect(h.update.stuck()).toBe(false);
  });

  it('beim Wiederholversuch ist die Fassung in Arbeit: erst das zweite Scheitern klemmt dauerhaft', async () => {
    const { h } = await skipped();

    h.elapse(ACTIVATION_LIMIT_MS);
    expect(h.update.stuck()).toBe(true);
    expect(h.update.reloadSoon()).toBe(false);

    h.tick();
    expect(h.update.reloadSoon()).toBe(true);
    expect(h.update.stuck()).toBe(false);

    h.elapseQuiet();
    expect(h.update.reloadSoon()).toBe(true);
    expect(h.update.stuck()).toBe(false);

    h.elapse(ACTIVATION_LIMIT_MS);
    expect(h.update.stuck()).toBe(true);
    expect(h.update.reloadSoon()).toBe(false);

    h.tick();
    h.elapseQuiet();
    expect(h.update.stuck()).toBe(true);
    expect(h.update.reloadSoon()).toBe(false);
  });

  it('klemmt nach dem Limit, meldet es und lädt nicht neu', async () => {
    const { h } = await skipped();

    h.elapse(ACTIVATION_LIMIT_MS);

    expect(h.update.stuck()).toBe(true);
    expect(h.report).toHaveBeenCalledWith(expect.any(Error));
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('nimmt die wartende Fassung erst mit dem nächsten Takt wieder auf, nicht sofort', async () => {
    const { worker, h } = await skipped();
    h.elapse(ACTIVATION_LIMIT_MS);
    h.elapseQuiet();
    expect(worker.messages).toEqual([SKIP]);

    h.tick();
    h.elapseQuiet();

    expect(worker.messages).toEqual([SKIP, SKIP]);
  });

  it('gibt dieselbe Fassung nach dem zweiten Versuch auf: keine Schleife', async () => {
    const { worker, h } = await skipped();
    h.elapse(ACTIVATION_LIMIT_MS);
    h.tick();
    h.elapseQuiet();
    h.elapse(ACTIVATION_LIMIT_MS);

    for (let n = 0; n < 5; n += 1) {
      h.tick();
      h.elapseQuiet();
      h.elapse(ACTIVATION_LIMIT_MS);
    }

    expect(worker.messages).toEqual([SKIP, SKIP]);
    expect(h.update.stuck()).toBe(true);
    expect(h.update.reloadSoon()).toBe(false);
    expect(h.pendingOf(ACTIVATION_LIMIT_MS)).toBe(0);
  });

  it('nimmt eine neuere Fassung auch nach dem Aufgeben und klemmt dann nicht mehr', async () => {
    const { h } = await skipped();
    h.elapse(ACTIVATION_LIMIT_MS);
    h.tick();
    h.elapseQuiet();
    h.elapse(ACTIVATION_LIMIT_MS);
    const newer = new FakeWorker();
    newer.state = 'installing';

    h.registration.find(newer);
    h.registration.waiting = newer;
    newer.become('installed');
    expect(h.update.stuck()).toBe(false);

    h.elapseQuiet();
    expect(newer.messages).toEqual([SKIP]);
  });

  it('bleibt ohne wartende Fassung ruhig: der nächste Takt schickt nichts ins Leere', async () => {
    const { worker, h } = await skipped(false);
    h.elapse(ACTIVATION_LIMIT_MS);

    h.tick();
    h.elapseQuiet();

    expect(worker.messages).toEqual([SKIP]);
    expect(h.update.stuck()).toBe(true);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('wird die Fassung nach dem Limit doch noch aktiv, kommt sie mit Ankündigung, und es klemmt nicht mehr', async () => {
    const { worker, h } = await skipped(false);
    h.elapse(ACTIVATION_LIMIT_MS);

    worker.become('activated');
    expect(h.update.stuck()).toBe(false);
    expect(h.update.reloadSoon()).toBe(true);
    expect(h.reload).not.toHaveBeenCalled();

    h.elapseQuiet();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('endet das Limit, sobald die Fassung aktiv ist', async () => {
    const { worker, h } = await skipped();

    worker.become('activated');

    expect(h.pendingOf(ACTIVATION_LIMIT_MS)).toBe(0);
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('endet das Limit, wenn die Fassung verworfen wird, und klemmt dann nicht', async () => {
    const { worker, h } = await skipped(false);

    worker.become('redundant');

    expect(h.pendingOf(ACTIVATION_LIMIT_MS)).toBe(0);
    expect(h.update.stuck()).toBe(false);
  });

  it('läuft nicht, wenn sich die Fassung gar nicht rufen ließ', async () => {
    const worker = new FakeWorker();
    worker.failure = new Error('nicht mehr da');
    const h = await start({ waiting: worker });

    h.elapseQuiet();

    expect(h.pendingOf(ACTIVATION_LIMIT_MS)).toBe(0);
  });
});

describe('App-Fassung: das Neuladen wird angekündigt', () => {
  it('kündigt nichts an, solange keine Fassung ansteht', async () => {
    const h = await start();
    h.elapseQuiet();
    expect(h.update.reloadSoon()).toBe(false);
    expect(h.update.announcesReload()).toBe(false);
  });

  it('kündigt an, solange die Ruhefrist läuft, und ruft die Fassung erst danach', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });

    expect(h.update.reloadSoon()).toBe(true);
    expect(h.update.announcesReload()).toBe(true);
    expect(worker.messages).toEqual([]);

    h.elapseQuiet();
    expect(worker.messages).toEqual([SKIP]);
    expect(h.update.reloadSoon()).toBe(true);

    worker.become('activated');
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('startet die volle Frist, wenn eine Fassung kommt, nachdem die Ruhefrist längst um ist', async () => {
    // Der Regelfall am ruhenden Tablet: ohne das käme das Neuladen ohne jede Ankündigung.
    const h = await start();
    h.elapseQuiet();
    const worker = new FakeWorker();
    worker.state = 'installing';
    h.registration.find(worker);

    worker.become('installed');

    expect(h.update.reloadSoon()).toBe(true);
    expect(h.pendingQuiet()).toBe(1);
    expect(worker.messages).toEqual([]);
  });

  it('kündigt auch an, wenn ein anderes Fenster die Fassung aktiviert hat', async () => {
    const h = await start();
    h.elapseQuiet();
    const changed = vi.fn();
    h.update.subscribe(changed);

    h.container.change();

    expect(h.update.reloadSoon()).toBe(true);
    expect(h.update.announcesReload()).toBe(true);
    expect(changed).toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('kündigt nicht an, solange etwas offen ist, und sofort, wenn es frei wird', async () => {
    const h = await start({ waiting: new FakeWorker(), busy: true });
    expect(h.update.reloadSoon()).toBe(false);
    expect(h.update.announcesReload()).toBe(false);

    h.setBusy(false);

    expect(h.update.reloadSoon()).toBe(true);
    expect(h.update.announcesReload()).toBe(true);
  });

  it('nimmt die Ankündigung zurück, wenn wieder etwas offen ist', async () => {
    const h = await start({ waiting: new FakeWorker() });

    h.setBusy(true);

    expect(h.update.reloadSoon()).toBe(false);
    expect(h.update.announcesReload()).toBe(false);
    expect(h.update.waitingWhileBusy()).toBe(true);
  });

  it('nimmt sie zurück, wenn die Fassung verworfen wird', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });

    h.registration.waiting = null;
    worker.become('redundant');

    expect(h.update.reloadSoon()).toBe(false);
  });

  it('eine Berührung verschiebt das Neuladen, ohne die Ansage neu auszulösen', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });
    const seen: boolean[] = [];
    h.update.subscribe(() => seen.push(h.update.announcesReload()));

    for (let n = 0; n < 5; n += 1) {
      window.dispatchEvent(new Event('pointerdown'));
      expect(h.update.announcesReload()).toBe(true);
    }

    expect(worker.messages).toEqual([]);
    expect(seen).not.toContain(false);
    expect(h.pendingOf(ANNOUNCE_AGAIN_MS)).toBe(1);
  });

  it('sagt auch bei stetem Wechsel zwischen offen und frei nicht bei jedem Mal an, sondern frühestens nach dem Abstand', async () => {
    const h = await start({ waiting: new FakeWorker() });
    expect(h.update.announcesReload()).toBe(true);

    for (let n = 0; n < 5; n += 1) {
      h.setBusy(true);
      h.setBusy(false);
      expect(h.update.reloadSoon()).toBe(true);
      expect(h.update.announcesReload()).toBe(false);
    }

    h.elapse(ANNOUNCE_AGAIN_MS);
    expect(h.update.announcesReload()).toBe(true);
  });

  it('holt eine Ansage nach dem Abstand nicht nach, solange etwas offen ist', async () => {
    const h = await start({ waiting: new FakeWorker() });
    h.setBusy(true);

    h.elapse(ANNOUNCE_AGAIN_MS);
    expect(h.update.announcesReload()).toBe(false);

    h.setBusy(false);
    expect(h.update.announcesReload()).toBe(true);
  });
});

// Fehlt ein Teil der laufenden Fassung auf dem Server, steht jemand vor einer Seite, die erst die neue Fassung zeigt.
describe('App-Fassung: dringend gebraucht', () => {
  const installing = () => {
    const worker = new FakeWorker();
    worker.state = 'installing';
    return worker;
  };

  it('fragt sofort und übernimmt ohne Ruhefrist, mit genau einem Neuladen', async () => {
    const h = await start();
    h.update.needNewVersion();
    expect(h.registration.update).toHaveBeenCalledTimes(1);

    const worker = installing();
    h.registration.find(worker);
    worker.become('installed');
    expect(worker.messages).toEqual([SKIP]);
    expect(h.reload).not.toHaveBeenCalled();

    worker.become('activated');
    h.container.change();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('nimmt eine schon wartende Fassung gleich, auch mitten in der Ruhefrist', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });
    window.dispatchEvent(new Event('pointerdown'));
    expect(worker.messages).toEqual([]);

    h.update.needNewVersion();

    expect(worker.messages).toEqual([SKIP]);
  });

  it('lädt ohne neue Fassung nie neu', async () => {
    const h = await start();
    h.update.needNewVersion();
    h.elapseQuiet();
    window.dispatchEvent(new Event('pointerdown'));

    expect(h.reload).not.toHaveBeenCalled();
  });

  // Im ersten Lauf gehört die Seite noch keinem Service Worker. Der hat aber schon alle Teile: Neu geladen bekommt sie sie.
  it('lädt im ersten Lauf neu, sobald der erste Service Worker alle Teile hat, und nur einmal', async () => {
    const first = installing();
    const h = await start({ controller: null, active: null, installing: first });
    h.update.needNewVersion();
    first.become('installed');
    expect(h.reload).not.toHaveBeenCalled();

    h.registration.active = first;
    first.become('activated');
    expect(h.reload).toHaveBeenCalledTimes(1);

    h.update.needNewVersion();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('lädt im ersten Lauf sofort neu, wenn der erste Service Worker schon bereitsteht; eine offene Eingabe hält das auf', async () => {
    const h = await start({ controller: null, busy: true });
    h.update.needNewVersion();
    expect(h.reload).not.toHaveBeenCalled();
    h.setBusy(false);
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('ohne dringende Seite bleibt der erste Lauf, wie er ist', async () => {
    const first = installing();
    const h = await start({ controller: null, active: null, installing: first });
    h.registration.active = first;
    first.become('activated');
    h.elapseQuiet();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('eine offene Eingabe hält auch das dringende Neuladen auf, danach geht es sofort weiter', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker, busy: true });
    h.update.needNewVersion();
    h.elapseQuiet();
    expect(worker.messages).toEqual([]);
    expect(h.update.waitingWhileBusy()).toBe(true);

    h.setBusy(false);
    expect(worker.messages).toEqual([SKIP]);

    h.setBusy(true);
    worker.become('activated');
    expect(h.reload).not.toHaveBeenCalled();

    h.setBusy(false);
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('nach dem Verlassen der Seite gilt wieder die Ruhefrist; doppeltes Zurücknehmen zählt einmal', async () => {
    const h = await start();
    const first = h.update.needNewVersion();
    const second = h.update.needNewVersion();
    first();
    first();

    const early = installing();
    h.registration.find(early);
    early.become('installed');
    expect(early.messages).toEqual([SKIP]);
    second();

    early.become('activated');
    expect(h.reload).not.toHaveBeenCalled();
    h.elapseQuiet();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('holt die Frage nach, wenn die Registrierung erst später kommt', async () => {
    const registration = new FakeRegistration();
    let arrive: (found: FakeRegistration) => void = () => undefined;
    const update = startAppUpdate({
      container: new FakeContainer(),
      registration: new Promise((resolve) => {
        arrive = resolve;
      }),
      isBusy: () => false,
      subscribeBusy: () => () => undefined,
      reload: vi.fn(),
      reportError: vi.fn(),
      ticker: () => () => undefined,
      schedule: () => () => undefined,
    });
    started.push(update);
    update.needNewVersion();
    arrive(registration);
    await vi.waitFor(() => expect(registration.update).toHaveBeenCalledTimes(1));
  });

  it('eine gescheiterte dringende Frage wird gemeldet, macht die Aktualisierung aber nicht „klemmend“', async () => {
    const h = await start();
    h.registration.update.mockRejectedValue(new Error('kein Netz'));
    for (let n = 0; n < UPDATE_FAILURES_BEFORE_STUCK + 1; n += 1) h.update.needNewVersion();
    await vi.waitFor(() =>
      expect(h.report).toHaveBeenCalledTimes(UPDATE_FAILURES_BEFORE_STUCK + 1),
    );
    expect(h.update.stuck()).toBe(false);
  });

  it('nach dem Ende der App geschieht nichts mehr', async () => {
    const worker = new FakeWorker();
    const h = await start({ waiting: worker });
    h.update.stop();
    const release = h.update.needNewVersion();
    release();
    expect(h.registration.update).not.toHaveBeenCalled();
    expect(worker.messages).toEqual([]);
    expect(h.pendingAll()).toBe(0);
  });
});
