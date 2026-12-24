import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ClientErrorRoute } from '@fluvo/schemas';
import { reportClientError } from '../error-report/client-error-report';
import { useTimedRequests } from '../operator/write-lock';

// Regelmäßige Abfrage im Hintergrund, einmal für die ganze Hülle (Druckzustand, Rückruf-Zettel): beim Einhängen und
// danach im Takt. Sie ruht bei verborgenem Tab, ohne Verbindung und solange die Hülle sie anhält (`paused`); wird sie
// wieder aktiv, fragt sie sofort. Bei einem Fehler behält der Aufrufer seinen letzten guten Stand; vergehen
// `BACKGROUND_UNKNOWN_AFTER_MS` ohne gelungene Abfrage, nennt `unknownSince` die Zeit der letzten gelungenen (oder des
// Einhängens), damit kein alter Stand still als aktuell dasteht. Zur Frist zählen nur Fehlversuche und die Zeit ohne
// Verbindung: Ruht die Abfrage, weil niemand hinsieht (Tab verborgen, `paused`), steht sie still und beginnt beim
// Wiederkehren neu. Scheitern aber zwei Abfragen nacheinander, mindestens einen Takt auseinander, gilt ein alter Stand
// gleich als nicht abrufbar; sonst bliebe er bei lauter kurzen Besuchen unbemerkt. Eine abgelaufene Sitzung beendet die Abfrage und geht nach oben.
// Im Betreiber-Zugriff gibt es keinen Takt (`useTimedRequests`): gefragt wird beim Einhängen, bei der Rückkehr in den
// Tab und auf `refresh`.

export const BACKGROUND_POLL_MS = 30_000;
export const BACKGROUND_UNKNOWN_AFTER_MS = 60_000;

export type PollAnswer<T> =
  | { readonly status: 'ok'; readonly value: T }
  | {
      readonly status: 'session_expired' | 'network' | 'timeout' | 'error';
      // Wartezeit, die der Server bei einer Bremse (429) genannt hat.
      readonly retryAfterSeconds?: number | undefined;
    };

// Ausgang einer sofortigen Abfrage. `resting`: Es wurde nicht gefragt (keine Verbindung, niemand sieht hin). `stopped`:
// Die Abfrage ist beendet (Anmeldung abgelaufen, ausgehängt).
export type PollOutcome =
  | { readonly status: 'ok' | 'resting' | 'stopped' }
  | { readonly status: 'failed'; readonly retryAfterSeconds?: number | undefined };

const OK: PollOutcome = { status: 'ok' };
const RESTING: PollOutcome = { status: 'resting' };
const STOPPED: PollOutcome = { status: 'stopped' };
const FAILED: PollOutcome = { status: 'failed' };

export interface PollOptions<T> {
  readonly onValue: (value: T) => void;
  // Routen-Muster für die Meldung eines unerwarteten Fehlers.
  readonly route: ClientErrorRoute;
  readonly onSessionExpired?: (() => void) | undefined;
  // Ohne Verbindung (Verbindungszustand der App) wird nicht gefragt.
  readonly offline?: boolean | undefined;
  // Die Hülle zeigt den Stand gerade nicht.
  readonly paused?: boolean | undefined;
  // Eigener Takt; ein Wechsel beginnt nur den Takt neu, Stand und Frist bleiben.
  readonly intervalMs?: number | undefined;
  // Fragt auch bei verborgenem Tab, weil das Ergebnis zu hören ist und nicht nur zu sehen.
  readonly whileHidden?: boolean | undefined;
  // Eigene Frist statt `BACKGROUND_UNKNOWN_AFTER_MS`: gezählt ab dem Beginn der ersten gescheiterten Abfrage, geprüft im
  // Takt. Eine gelungene Abfrage, ein Verlust der Verbindung und eine Pause beginnen sie neu.
  readonly unknownAfterFailingMs?: number | undefined;
  // Uhr in Millisekunden; hereingereicht, damit Tests sie führen.
  readonly now?: (() => number) | undefined;
}

export interface BackgroundPoll {
  // Seit wann der Stand nicht abrufbar ist (ISO, UTC); `null`, solange er frisch genug ist.
  readonly unknownSince: string | null;
  // Sofort fragen, nach einer noch laufenden Abfrage noch einmal (etwa nach einem eigenen Befehl).
  readonly refresh: () => void;
  // Wie `refresh`, nennt aber den Ausgang; läuft gerade eine Abfrage, den der nächsten.
  readonly refreshAndWait: () => Promise<PollOutcome>;
}

interface PollControl {
  // Wieder hingesehen (`paused` vorbei): Frist neu, sofort fragen.
  readonly resume: () => void;
  // Die Verbindung ist weg: Das sagt die App anderswo, hier zählt die Störung danach neu.
  readonly disconnect: () => void;
  readonly refresh: () => void;
  readonly refreshAndWait: () => Promise<PollOutcome>;
  readonly tick: () => void;
}

function failedWith(retryAfterSeconds: number | undefined): PollOutcome {
  return retryAfterSeconds === undefined ? FAILED : { status: 'failed', retryAfterSeconds };
}

// Wer auf den Ausgang der nächsten Abfrage wartet.
function createFollowers() {
  let waiting: ((outcome: PollOutcome) => void)[] = [];
  return {
    wait: () => new Promise<PollOutcome>((resolve) => waiting.push(resolve)),
    // Alle Wartenden erfahren den Ausgang von `next`.
    handOver(next: Promise<PollOutcome>) {
      const told = waiting;
      waiting = [];
      for (const tell of told) void next.then(tell);
    },
  };
}

// Sofort fragen, von außerhalb des Effekts; ohne laufende Abfrage geschieht nichts, und es ist Schluss.
function useRefreshes(controlRef: RefObject<PollControl | null>) {
  const refresh = useCallback(() => controlRef.current?.refresh(), [controlRef]);
  const refreshAndWait = useCallback(
    () => controlRef.current?.refreshAndWait() ?? Promise.resolve(STOPPED),
    [controlRef],
  );
  return { refresh, refreshAndWait };
}

// `ask` trägt die Abfrage; ein neues startet sie neu, ohne sie ruht alles.
export function useBackgroundPoll<T>(
  ask: (() => Promise<PollAnswer<T>>) | undefined,
  options: PollOptions<T>,
): BackgroundPoll {
  const { onValue, route, onSessionExpired, offline = false, paused = false } = options;
  const { now = Date.now, intervalMs = BACKGROUND_POLL_MS, whileHidden = false } = options;
  const { unknownAfterFailingMs } = options;
  const timed = useTimedRequests();
  const [unknownSince, setUnknownSince] = useState<string | null>(null);
  const onValueRef = useRef(onValue);
  const onExpiredRef = useRef(onSessionExpired);
  const nowRef = useRef(now);
  useEffect(() => {
    onValueRef.current = onValue;
    onExpiredRef.current = onSessionExpired;
    nowRef.current = now;
  });
  const offlineRef = useRef(offline);
  const pausedRef = useRef(paused);
  // Steuerung der laufenden Abfrage: der Effekt unten legt sie an, die Wechsel von `paused` und `offline` stoßen sie an.
  const controlRef = useRef<PollControl | null>(null);

  useEffect(() => {
    if (ask === undefined) return undefined;
    let active = true;
    let inFlight = false;
    // Kam die Verbindung zurück oder ein eigener Befehl dazu, während eine Abfrage lief, sagt deren Ausgang wenig:
    // danach gleich noch einmal.
    let askAgain = false;
    const followers = createFollowers();
    let lastOkAt = nowRef.current();
    // Beginn der Frist bis „unbekannt“: die letzte gelungene Abfrage oder die Rückkehr aus einer Pause.
    let deadlineFrom = lastOkAt;
    // Der erste Fehlschlag seit der letzten gelungenen Abfrage und ob ein zweiter mit Abstand folgte.
    let failedFirstAt: number | null = null;
    let failedAgain = false;
    // Beginn der ersten gescheiterten Abfrage, für die eigene Frist.
    let failingSince: number | null = null;

    const resting = () =>
      pausedRef.current || (!whileHidden && document.visibilityState === 'hidden');
    const overdue = () => {
      if (unknownAfterFailingMs !== undefined) {
        return failingSince !== null && nowRef.current() - failingSince >= unknownAfterFailingMs;
      }
      const since = failedAgain ? lastOkAt : deadlineFrom;
      return nowRef.current() - since >= BACKGROUND_UNKNOWN_AFTER_MS;
    };
    const checkStale = () => {
      if (resting() || !overdue()) return;
      setUnknownSince(new Date(lastOkAt).toISOString());
    };
    const noteFailure = (askedAt: number) => {
      if (!offlineRef.current) failingSince ??= askedAt;
      failedFirstAt ??= nowRef.current();
      failedAgain ||= nowRef.current() - failedFirstAt >= BACKGROUND_POLL_MS;
    };

    const poll = async (): Promise<PollOutcome> => {
      if (!active) return STOPPED;
      if (resting()) return RESTING;
      if (inFlight || offlineRef.current) {
        checkStale();
        return RESTING;
      }
      inFlight = true;
      const askedAt = nowRef.current();
      try {
        const answer = await ask();
        if (!active) return STOPPED;
        if (answer.status === 'ok') {
          lastOkAt = nowRef.current();
          deadlineFrom = lastOkAt;
          failedFirstAt = null;
          failedAgain = false;
          failingSince = null;
          onValueRef.current(answer.value);
          setUnknownSince(null);
          return OK;
        }
        if (answer.status === 'session_expired') {
          stop();
          onExpiredRef.current?.();
          return STOPPED;
        }
        noteFailure(askedAt);
        checkStale();
        return failedWith(answer.retryAfterSeconds);
      } catch (error) {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, ist das ein Fehler auf unserer Seite (ADR 0060).
        reportClientError('client.unexpected', { error, route });
        noteFailure(askedAt);
        if (active) checkStale();
        return FAILED;
      } finally {
        inFlight = false;
        const again = askAgain && active;
        if (again) askAgain = false;
        followers.handOver(again ? poll() : Promise.resolve(active ? RESTING : STOPPED));
      }
    };
    function pollSafely() {
      void poll();
    }
    const resume = () => {
      deadlineFrom = nowRef.current();
      failingSince = null;
      pollSafely();
    };
    const disconnect = () => {
      if (unknownAfterFailingMs === undefined) return;
      failingSince = null;
      setUnknownSince(null);
    };
    const refresh = () => {
      if (inFlight) askAgain = true;
      pollSafely();
    };
    const refreshAndWait = (): Promise<PollOutcome> => {
      if (!inFlight || resting()) return poll();
      askAgain = true;
      return followers.wait();
    };
    const onVisibility = () => {
      if (document.visibilityState !== 'visible' || pausedRef.current) return;
      // Wurde weiter gefragt, lief auch die Frist weiter.
      if (whileHidden) refresh();
      else resume();
    };

    document.addEventListener('visibilitychange', onVisibility);
    controlRef.current = {
      resume,
      disconnect,
      refresh,
      refreshAndWait,
      tick: pollSafely,
    };
    function stop() {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      controlRef.current = null;
    }
    pollSafely();
    return stop;
  }, [ask, route, whileHidden, unknownAfterFailingMs]);

  useEffect(() => {
    if (!timed) return undefined;
    const timer = setInterval(() => controlRef.current?.tick(), intervalMs);
    return () => clearInterval(timer);
  }, [ask, intervalMs, timed]);

  // Wieder aktiv (Verbindung zurück, Stand wieder zu sehen): sofort fragen, nicht erst im nächsten Takt.
  useEffect(() => {
    const wasPaused = pausedRef.current;
    const wasOffline = offlineRef.current;
    pausedRef.current = paused;
    offlineRef.current = offline;
    if (offline && !wasOffline) controlRef.current?.disconnect();
    if (wasPaused && !paused) controlRef.current?.resume();
    else if (wasOffline && !offline) controlRef.current?.refresh();
  }, [paused, offline]);

  return { unknownSince, ...useRefreshes(controlRef) };
}
