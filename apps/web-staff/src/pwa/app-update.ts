// Übernahme einer neuen App-Fassung auf einem dauerhaft laufenden Tablet (Q63). Der Service Worker wartet
// von sich aus, bis alle Fenster zu sind; das geschieht bei der installierten App praktisch nie. Darum
// fragt die App regelmäßig nach einer neuen Fassung und ruft sie, sobald nichts offen ist. Erzwungen wird
// nichts, es gibt kein Zeitlimit und keinen Knopf: Eingaben liegen nur im Arbeitsspeicher (ADR 0042).
//
// Ablauf: `waiting` (neue Fassung installiert) → `activating` (SKIP_WAITING geschickt) → `due` (neue Fassung
// aktiv, die Seite ist noch die alte) → `reloading`. Zwischen `activating` und `due` kann jemand zu
// arbeiten beginnen; darum prüft auch das Neuladen selbst noch einmal den Leerlauf.
//
// Die Ruhefrist nach jeder Berührung kommt dazu, weil der Leerlauf fast immer durch einen Handgriff eintritt:
// Wer die letzte Eingabe abschließt, steht noch vor dem Tablet, tippt gleich wieder und will die Meldung zum
// Befehl lesen. Sie ist zugleich die Ankündigung: Steht eine Fassung neu an, beginnt die Frist immer von vorn,
// auch am längst ruhenden Tablet, und `reloadSoon` sagt es. Ein Vorleser im Lesemodus schickt keine
// Tastenereignisse; ohne Ankündigung träfe ihn das Neuladen unvorbereitet (WCAG 2.2.1).
//
// Eine Ausnahme von der Ruhefrist: Fehlt ein Teil dieser Fassung auf dem Server, steht jemand vor einer Seite, die erst
// die neue Fassung zeigt (`needNewVersion`). Dann fragt die App sofort und wartet nur noch auf offene Arbeit.
//
// `stuck` macht sichtbar, was sonst nur in der Konsole stünde, die am Tablet niemand liest.

export const UPDATE_CHECK_MS = 5 * 60 * 1000;
export const QUIET_BEFORE_UPDATE_MS = 30 * 1000;
// Aktivieren dauert Sekunden (Vorabspeicher aufräumen); das Vielfache trägt auch ein langsames Tablet.
export const ACTIVATION_LIMIT_MS = 60 * 1000;
// Wer zwischen offen und frei wechselt, hört die Ankündigung höchstens so oft.
export const ANNOUNCE_AGAIN_MS = 5 * 60 * 1000;
// Beim Takt rund 15 Minuten: ein kurzer WLAN-Wechsel meldet nichts, ein echter Ausfall schon.
export const UPDATE_FAILURES_BEFORE_STUCK = 3;
// Der zweite Versuch fängt eine verlorene Nachricht auf; ruft danach nichts, hilft Wiederholen nicht mehr.
const MAX_ACTIVATION_ATTEMPTS = 2;

const SKIP_WAITING = { type: 'SKIP_WAITING' };

export interface UpdateWorker {
  readonly state: ServiceWorkerState;
  postMessage(message: unknown): void;
  addEventListener(type: 'statechange', listener: () => void): void;
  removeEventListener(type: 'statechange', listener: () => void): void;
}

export interface UpdateRegistration {
  readonly active: unknown;
  readonly installing: UpdateWorker | null;
  readonly waiting: UpdateWorker | null;
  update(): Promise<unknown>;
  addEventListener(type: 'updatefound', listener: () => void): void;
  removeEventListener(type: 'updatefound', listener: () => void): void;
}

export interface UpdateContainer {
  readonly controller: unknown;
  addEventListener(type: 'controllerchange', listener: () => void): void;
  removeEventListener(type: 'controllerchange', listener: () => void): void;
}

// Takt der Prüfungen, wie `SessionTicker` in `App.tsx`: ruft `onTick` regelmäßig, liefert ein Ende.
export type UpdateTicker = (onTick: () => void) => () => void;
// Eine einmalige Frist; liefert ihren Abbruch.
export type QuietTimer = (onElapsed: () => void, ms: number) => () => void;

export interface AppUpdateOptions {
  readonly container: UpdateContainer;
  // `null`: der Browser hat keine Registrierung (gemeldet wird das beim Registrieren).
  readonly registration: Promise<UpdateRegistration | null | undefined>;
  readonly isBusy: () => boolean;
  readonly subscribeBusy: (listener: () => void) => () => void;
  readonly reload: () => void;
  readonly reportError: (error: unknown) => void;
  readonly ticker?: UpdateTicker;
  readonly schedule?: QuietTimer;
}

export interface UpdateStatus {
  readonly subscribe: (listener: () => void) => () => void;
  // Eine neue Fassung ist da und wartet auf das Ende offener Arbeit.
  readonly waitingWhileBusy: () => boolean;
  // Nichts ist offen, die Seite lädt nach der Ruhefrist neu.
  readonly reloadSoon: () => boolean;
  // Jetzt ansagen; bleibt in einer Folge von Wechseln im Abstand `ANNOUNCE_AGAIN_MS` aus.
  readonly announcesReload: () => boolean;
  // Die Übernahme hängt, unabhängig von offener Arbeit.
  readonly stuck: () => boolean;
  // Eine Seite geht nur mit einer neuen Fassung: sofort fragen, ohne Ruhefrist übernehmen, bis die Seite weg ist.
  readonly needNewVersion: () => () => void;
}

export interface AppUpdate extends UpdateStatus {
  readonly stop: () => void;
}

// Ein Kiosk-Tablet verliert nie den Fokus; ohne Takt käme eine neue Fassung dort nie an.
const defaultTicker: UpdateTicker = (onTick) => {
  const timer = setInterval(onTick, UPDATE_CHECK_MS);
  return () => clearInterval(timer);
};

const defaultSchedule: QuietTimer = (onElapsed, ms) => {
  const timer = setTimeout(onElapsed, ms);
  return () => clearTimeout(timer);
};

// Ruhefrist nach der letzten Berührung. `skip` hebt sie auf, bis die zurückgegebene Funktion gerufen wird (doppelt
// zählt einmal).
function createQuietPeriod(schedule: QuietTimer, onQuiet: () => void) {
  let quiet = false;
  let skippedBy = 0;
  let ended = false;
  let cancel: (() => void) | null = null;
  const restart = () => {
    if (ended) return;
    cancel?.();
    cancel = null;
    quiet = skippedBy > 0;
    if (quiet) return;
    cancel = schedule(() => {
      cancel = null;
      quiet = true;
      onQuiet();
    }, QUIET_BEFORE_UPDATE_MS);
  };
  return {
    isQuiet: () => quiet,
    isSkipped: () => skippedBy > 0,
    restart,
    skip: () => {
      skippedBy += 1;
      restart();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        skippedBy -= 1;
        if (skippedBy === 0) restart();
      };
    },
    end: () => {
      ended = true;
      cancel?.();
      cancel = null;
    },
  };
}

interface EventSourceOf<T extends string> {
  addEventListener(type: T, listener: () => void, options?: AddEventListenerOptions): void;
  removeEventListener(type: T, listener: () => void, options?: AddEventListenerOptions): void;
}

// Zuhörer, die mit der App-Fassung enden.
function createListeners() {
  const removals: (() => void)[] = [];
  return {
    listen: <T extends string>(
      source: EventSourceOf<T>,
      type: T,
      listener: () => void,
      options?: AddEventListenerOptions,
    ) => {
      source.addEventListener(type, listener, options);
      removals.push(() => source.removeEventListener(type, listener, options));
    },
    end: () => {
      for (const remove of removals.splice(0)) remove();
    },
  };
}

// Was mehrfach nacheinander scheitert, klemmt; ein Gelingen setzt zurück. Was gleichzeitig läuft, zählt einmal: Die
// Rückkehr ans Tablet löst Fokus und Sichtbarkeit zugleich aus.
function createFailureCount(onChange: () => void) {
  let failures = 0;
  let started = 0;
  let counted = 0;
  return {
    tooMany: () => failures >= UPDATE_FAILURES_BEFORE_STUCK,
    begin: () => {
      started += 1;
      const attempt = started;
      return {
        succeeded: () => {
          if (failures === 0) return;
          failures = 0;
          onChange();
        },
        failed: () => {
          if (attempt <= counted) return;
          counted = started;
          failures += 1;
          onChange();
        },
      };
    },
  };
}

type Phase = 'current' | 'waiting' | 'activating' | 'due' | 'reloading';

export function startAppUpdate(options: AppUpdateOptions): AppUpdate {
  const {
    container,
    isBusy,
    subscribeBusy,
    reload,
    reportError,
    ticker = defaultTicker,
    schedule = defaultSchedule,
  } = options;

  let phase: Phase = 'current';
  let stopped = false;
  let registration: UpdateRegistration | null = null;
  let candidate: UpdateWorker | null = null;
  // Eine Seite ohne Controller (erster Lauf nach der Installation) bekommt ihren ersten Controller, ohne
  // dass sich an der Fassung etwas ändert.
  let hadController = container.controller !== null;
  const listeners = new Set<() => void>();
  const { listen, end: endListening } = createListeners();
  const watched = new WeakSet<UpdateWorker>();

  let noRegistration = false;
  let activationStuck = false;
  let called: UpdateWorker | null = null;
  let cancelActivationLimit: (() => void) | null = null;
  const attempts = new WeakMap<UpdateWorker, number>();
  let announcing = false;
  let cancelAnnounceGap: (() => void) | null = null;

  const pendingUpdate = () => phase === 'waiting' || phase === 'activating' || phase === 'due';
  const reloadSoon = () => (pendingUpdate() || phase === 'reloading') && !isBusy();

  const notify = () => {
    if (stopped) return;
    if (!reloadSoon()) {
      announcing = false;
    } else if (!announcing && cancelAnnounceGap === null) {
      announcing = true;
      cancelAnnounceGap = schedule(() => {
        cancelAnnounceGap = null;
        notify();
      }, ANNOUNCE_AGAIN_MS);
    }
    for (const listener of [...listeners]) listener();
  };

  const checks = createFailureCount(notify);
  // Eigene Zählung: Die Frage nach einer neuen Fassung gelingt, auch wenn deren Installation danach scheitert.
  const installs = createFailureCount(notify);

  const endActivationLimit = () => {
    cancelActivationLimit?.();
    cancelActivationLimit = null;
  };

  // Nie erzwingen: zurück auf „keine Fassung“, damit der nächste Takt die wartende neu aufnehmen kann.
  const onActivationLimit = () => {
    cancelActivationLimit = null;
    if (phase !== 'activating' || candidate === null) return;
    attempts.set(candidate, (attempts.get(candidate) ?? 0) + 1);
    reportError(new Error('Neue App-Fassung wurde nach dem Ruf nicht aktiv'));
    candidate = null;
    phase = 'current';
    activationStuck = true;
    notify();
  };

  const advance = () => {
    if (stopped || !quietPeriod.isQuiet() || isBusy()) return;
    if (phase === 'waiting' && candidate !== null) {
      phase = 'activating';
      called = candidate;
      try {
        candidate.postMessage(SKIP_WAITING);
        cancelActivationLimit = schedule(onActivationLimit, ACTIVATION_LIMIT_MS);
      } catch (error) {
        // Eine verworfene Fassung nimmt keine Nachricht an; die nächste Prüfung sieht, was wirklich wartet.
        reportError(error);
        candidate = null;
        phase = 'current';
      }
      notify();
    } else if (phase === 'due') {
      // Genau einmal: `reloading` wird nie wieder verlassen (Schleifenschutz).
      phase = 'reloading';
      notify();
      reload();
    }
  };

  const quietPeriod = createQuietPeriod(schedule, advance);
  const restartQuiet = quietPeriod.restart;

  const markDue = () => {
    if (phase === 'due' || phase === 'reloading') return;
    if (phase === 'current') restartQuiet();
    endActivationLimit();
    activationStuck = false;
    candidate = null;
    called = null;
    phase = 'due';
    notify();
    advance();
  };

  // Erster Lauf: Die Seite gehört noch keinem Service Worker, der aktive hat aber schon alle Teile. Neu geladen gehört sie
  // ihm; ein zweites Mal trifft das deshalb nicht zu.
  const reloadIntoFirstWorker = () => {
    if (!quietPeriod.isSkipped() || container.controller !== null) return;
    if (registration !== null && registration.active !== null) markDue();
  };

  const adopt = (worker: UpdateWorker) => {
    if (phase === 'due' || phase === 'reloading' || worker === candidate) return;
    if ((attempts.get(worker) ?? 0) >= MAX_ACTIVATION_ATTEMPTS) return;
    // Auch beim Wiederholversuch: die Fassung ist wieder in Arbeit; erst ein Scheitern ohne weiteren Versuch bleibt.
    activationStuck = false;
    if (phase === 'current') restartQuiet();
    endActivationLimit();
    candidate = worker;
    phase = 'waiting';
    notify();
    advance();
  };

  const watch = (worker: UpdateWorker, isUpdate: boolean) => {
    if (watched.has(worker)) return;
    watched.add(worker);
    let install = worker.state === 'installing' && isUpdate ? installs.begin() : null;
    const onStateChange = () => {
      if (worker.state === 'installed' && isUpdate) {
        install?.succeeded();
        install = null;
        adopt(worker);
      } else if (worker.state === 'activated' && !isUpdate) {
        reloadIntoFirstWorker();
      } else if (worker.state === 'activated' && (worker === candidate || worker === called)) {
        // Auch ohne Wechsel des Controllers: im ersten Lauf nach der Installation gehört die Seite noch
        // keinem Service Worker, und `clientsClaim` ist bewusst aus. Auch nach dem Zeitlimit: spät ist
        // nicht nie.
        markDue();
      } else if (worker.state === 'redundant' && (worker === candidate || worker === called)) {
        endActivationLimit();
        if (worker === called) {
          called = null;
          activationStuck = false;
        }
        if (worker === candidate) {
          candidate = null;
          phase = 'current';
        }
        notify();
        adoptWaiting();
      } else if (worker.state === 'redundant' && install !== null) {
        reportError(new Error('Neue App-Fassung ließ sich nicht installieren'));
        install.failed();
      }
    };
    listen(worker, 'statechange', onStateChange);
  };

  // `waiting` ohne `active` ist nur der Moment der allerersten Installation, keine neue Fassung.
  const adoptWaiting = () => {
    const worker = registration?.waiting ?? null;
    if (worker === null || registration?.active === null) return;
    watch(worker, true);
    adopt(worker);
  };

  // Eine Frage außer der Reihe zählt beim Scheitern nicht: Drei Versuche kurz hintereinander sind kein langer Ausfall.
  const check = (counts = true) => {
    if (stopped || registration === null || phase === 'reloading') return;
    adoptWaiting();
    const question = checks.begin();
    registration.update().then(question.succeeded, (error: unknown) => {
      reportError(error);
      if (counts) question.failed();
    });
  };

  const onBack = () => {
    restartQuiet();
    check();
  };
  const onVisibilityChange = () => {
    if (document.visibilityState !== 'hidden') onBack();
  };
  const onControllerChange = () => {
    const wasControlled = hadController;
    hadController = true;
    if (wasControlled || phase === 'activating') markDue();
  };
  const onUpdateFound = () => {
    const worker = registration?.installing ?? null;
    if (worker !== null) watch(worker, registration?.active !== null);
  };

  const markNoRegistration = () => {
    if (stopped) return;
    noRegistration = true;
    notify();
  };

  const attach = (found: UpdateRegistration | null | undefined) => {
    if (stopped) return;
    if (found === null || found === undefined) {
      markNoRegistration();
      return;
    }
    registration = found;
    listen(found, 'updatefound', onUpdateFound);
    onUpdateFound();
    adoptWaiting();
    if (!quietPeriod.isSkipped()) return;
    reloadIntoFirstWorker();
    check(false);
  };

  const needNewVersion = () => {
    if (stopped) return () => undefined;
    const release = quietPeriod.skip();
    reloadIntoFirstWorker();
    check(false);
    advance();
    return release;
  };

  // Berührung und Taste schon vor dem Ziel: was ein Handgriff gleich öffnet, ist dann noch nicht gezeichnet.
  const CAPTURE = { capture: true, passive: true };
  listen(window, 'pointerdown', restartQuiet, CAPTURE);
  listen(window, 'keydown', restartQuiet, CAPTURE);
  listen(window, 'focus', onBack);
  listen(document, 'visibilitychange', onVisibilityChange);
  listen(container, 'controllerchange', onControllerChange);
  const stopBusy = subscribeBusy(() => {
    restartQuiet();
    notify();
    advance();
  });
  const stopTicker = ticker(() => check());
  restartQuiet();
  options.registration.then(attach).catch((error: unknown) => {
    reportError(error);
    markNoRegistration();
  });

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    waitingWhileBusy: () => pendingUpdate() && isBusy(),
    reloadSoon,
    announcesReload: () => announcing,
    // Schließt „lädt gleich neu“ aus: das Neuladen steht an, also klemmt in diesem Moment nichts.
    stuck: () =>
      !reloadSoon() &&
      (noRegistration || activationStuck || checks.tooMany() || installs.tooMany()),
    needNewVersion,
    stop: () => {
      stopped = true;
      quietPeriod.end();
      endActivationLimit();
      cancelAnnounceGap?.();
      cancelAnnounceGap = null;
      stopBusy();
      stopTicker();
      endListening();
    },
  };
}
