import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientErrorRoute } from '@fluvo/schemas';
import { reportClientError } from '../error-report/client-error-report';

// Regelmäßige Abfrage im Hintergrund, einmal für die ganze Hülle (Druckzustand, Rückruf-Zettel): beim Einhängen und
// danach im Takt. Sie ruht bei verborgenem Tab, ohne Verbindung und solange die Hülle sie anhält (`paused`); wird sie
// wieder aktiv, fragt sie sofort. Bei einem Fehler behält der Aufrufer seinen letzten guten Stand; vergehen
// `BACKGROUND_UNKNOWN_AFTER_MS` ohne gelungene Abfrage, nennt `unknownSince` die Zeit der letzten gelungenen (oder des
// Einhängens), damit kein alter Stand still als aktuell dasteht. Zur Frist zählen nur Fehlversuche und die Zeit ohne
// Verbindung: Ruht die Abfrage, weil niemand hinsieht (Tab verborgen, `paused`), steht sie still und beginnt beim
// Wiederkehren neu. Scheitern aber zwei Abfragen nacheinander, mindestens einen Takt auseinander, gilt ein alter Stand
// gleich als nicht abrufbar; sonst bliebe er bei lauter kurzen Besuchen unbemerkt. Eine abgelaufene Sitzung beendet die Abfrage und geht nach oben.

export const BACKGROUND_POLL_MS = 30_000;
export const BACKGROUND_UNKNOWN_AFTER_MS = 60_000;

export type PollAnswer<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'session_expired' | 'network' | 'timeout' | 'error' };

export interface PollOptions<T> {
  readonly onValue: (value: T) => void;
  // Routen-Muster für die Meldung eines unerwarteten Fehlers.
  readonly route: ClientErrorRoute;
  readonly onSessionExpired?: (() => void) | undefined;
  // Ohne Verbindung (Verbindungszustand der App) wird nicht gefragt.
  readonly offline?: boolean | undefined;
  // Die Hülle zeigt den Stand gerade nicht.
  readonly paused?: boolean | undefined;
  // Uhr in Millisekunden; hereingereicht, damit Tests sie führen.
  readonly now?: (() => number) | undefined;
}

export interface BackgroundPoll {
  // Seit wann der Stand nicht abrufbar ist (ISO, UTC); `null`, solange er frisch genug ist.
  readonly unknownSince: string | null;
  // Sofort fragen, nach einer noch laufenden Abfrage noch einmal (etwa nach einem eigenen Befehl).
  readonly refresh: () => void;
}

interface PollControl {
  // Wieder hingesehen (`paused` vorbei): Frist neu, sofort fragen.
  readonly resume: () => void;
  readonly refresh: () => void;
}

// `ask` trägt die Abfrage; ein neues startet sie neu, ohne sie ruht alles.
export function useBackgroundPoll<T>(
  ask: (() => Promise<PollAnswer<T>>) | undefined,
  options: PollOptions<T>,
): BackgroundPoll {
  const { onValue, route, onSessionExpired, offline = false, paused = false } = options;
  const { now = Date.now } = options;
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
    let lastOkAt = nowRef.current();
    // Beginn der Frist bis „unbekannt“: die letzte gelungene Abfrage oder die Rückkehr aus einer Pause.
    let deadlineFrom = lastOkAt;
    // Der erste Fehlschlag seit der letzten gelungenen Abfrage und ob ein zweiter mit Abstand folgte.
    let failedFirstAt: number | null = null;
    let failedAgain = false;

    const resting = () => pausedRef.current || document.visibilityState === 'hidden';
    const checkStale = () => {
      const since = failedAgain ? lastOkAt : deadlineFrom;
      if (resting() || nowRef.current() - since < BACKGROUND_UNKNOWN_AFTER_MS) return;
      setUnknownSince(new Date(lastOkAt).toISOString());
    };

    const noteFailure = () => {
      failedFirstAt ??= nowRef.current();
      failedAgain ||= nowRef.current() - failedFirstAt >= BACKGROUND_POLL_MS;
    };

    const poll = async () => {
      if (!active || resting()) return;
      if (inFlight || offlineRef.current) {
        checkStale();
        return;
      }
      inFlight = true;
      try {
        const answer = await ask();
        if (!active) return;
        if (answer.status === 'ok') {
          lastOkAt = nowRef.current();
          deadlineFrom = lastOkAt;
          failedFirstAt = null;
          failedAgain = false;
          onValueRef.current(answer.value);
          setUnknownSince(null);
        } else if (answer.status === 'session_expired') {
          stop();
          onExpiredRef.current?.();
        } else {
          noteFailure();
          checkStale();
        }
      } catch (error) {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, ist das ein Fehler auf unserer Seite (ADR 0060).
        reportClientError('client.unexpected', { error, route });
        noteFailure();
        if (active) checkStale();
      } finally {
        inFlight = false;
        if (askAgain && active) {
          askAgain = false;
          pollSafely();
        }
      }
    };
    function pollSafely() {
      void poll();
    }
    const resume = () => {
      deadlineFrom = nowRef.current();
      pollSafely();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !pausedRef.current) resume();
    };

    const timer = setInterval(pollSafely, BACKGROUND_POLL_MS);
    document.addEventListener('visibilitychange', onVisibility);
    controlRef.current = {
      resume,
      refresh: () => {
        if (inFlight) askAgain = true;
        pollSafely();
      },
    };
    function stop() {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      controlRef.current = null;
    }
    pollSafely();
    return stop;
  }, [ask, route]);

  // Wieder aktiv (Verbindung zurück, Stand wieder zu sehen): sofort fragen, nicht erst im nächsten Takt.
  useEffect(() => {
    const wasPaused = pausedRef.current;
    const wasOffline = offlineRef.current;
    pausedRef.current = paused;
    offlineRef.current = offline;
    if (wasPaused && !paused) controlRef.current?.resume();
    else if (wasOffline && !offline) controlRef.current?.refresh();
  }, [paused, offline]);

  const refresh = useCallback(() => controlRef.current?.refresh(), []);
  return { unknownSince, refresh };
}
