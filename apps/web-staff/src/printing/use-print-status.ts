import { useEffect, useRef, useState } from 'react';
import type { PrintingStatusResponse } from '@fluvo/schemas';
import type { PrintingStatusApi } from '../api/printing';
import { reportClientError } from '../error-report/client-error-report';

// Druckzustand des Restaurants für die Hinweise oben auf Übersicht und „Heute“: einmal für die ganze Hülle, beim
// Einhängen und danach regelmäßig abgefragt. Es ruht bei verborgenem Tab, ohne Verbindung und solange die Hülle es
// anhält (`paused`); wird es wieder aktiv, fragt es sofort. Bei einem Fehler bleibt der letzte gute Stand; vergehen
// `UNKNOWN_AFTER_MS` ohne gelungene Abfrage, nennt `unknownSince` die Zeit der letzten gelungenen (oder des
// Einhängens), damit kein alter Stand still als aktuell dasteht. Zur Frist zählen nur Fehlversuche und die Zeit ohne
// Verbindung: Ruht die Abfrage, weil niemand hinsieht (Tab verborgen, `paused`), steht sie still und beginnt beim
// Wiederkehren neu — der letzte Stand bleibt bis zur ersten Antwort stehen. Eine abgelaufene Sitzung beendet die
// Abfrage und geht nach oben.

export const PRINT_STATUS_POLL_MS = 30_000;
export const PRINT_STATUS_UNKNOWN_AFTER_MS = 60_000;

export interface PrintStatusView {
  // Letzter guter Stand; `null`, solange keiner da ist.
  readonly status: PrintingStatusResponse | null;
  // Seit wann der Stand nicht abrufbar ist (ISO, UTC); `null`, solange er frisch genug ist.
  readonly unknownSince: string | null;
}

// Was Detailblatt und Ebenen über den Drucker wissen dürfen: Ist der Stand unbekannt, nichts — sie versprechen dann
// nichts und nennen keinen veralteten Zustand.
export function knownPrintStatus(view: PrintStatusView | undefined): PrintingStatusResponse | null {
  return view === undefined || view.unknownSince !== null ? null : view.status;
}

export interface PrintStatusOptions {
  readonly onSessionExpired?: (() => void) | undefined;
  // Ohne Verbindung (Verbindungszustand der App) wird nicht gefragt.
  readonly offline?: boolean | undefined;
  // Die Hülle zeigt gerade keinen Hinweis zum Druck.
  readonly paused?: boolean | undefined;
  // Uhr in Millisekunden; hereingereicht, damit Tests sie führen.
  readonly now?: (() => number) | undefined;
}

const ROUTE = '/api/printing/status';

interface PollControl {
  // Wieder hingesehen (`paused` vorbei): Frist neu, sofort fragen.
  readonly resume: () => void;
  // Verbindung zurück: sofort fragen, nach einer noch laufenden Abfrage noch einmal.
  readonly reconnect: () => void;
}

export function usePrintStatus(
  api: PrintingStatusApi | undefined,
  options: PrintStatusOptions = {},
): PrintStatusView {
  const { onSessionExpired, offline = false, paused = false, now = Date.now } = options;
  const [view, setView] = useState<PrintStatusView>({ status: null, unknownSince: null });
  const onExpiredRef = useRef(onSessionExpired);
  const nowRef = useRef(now);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
    nowRef.current = now;
  });
  const offlineRef = useRef(offline);
  const pausedRef = useRef(paused);
  // Steuerung der laufenden Abfrage: der Effekt unten legt sie an, die Wechsel von `paused` und `offline` stoßen sie an.
  const controlRef = useRef<PollControl | null>(null);

  useEffect(() => {
    if (api === undefined) return undefined;
    let active = true;
    let inFlight = false;
    // Kam die Verbindung zurück, während eine Abfrage lief, sagt deren Ausgang wenig: danach gleich noch einmal.
    let askAgain = false;
    let lastOkAt = nowRef.current();
    // Beginn der Frist bis „unbekannt“: die letzte gelungene Abfrage oder die Rückkehr aus einer Pause.
    let deadlineFrom = lastOkAt;

    const resting = () => pausedRef.current || document.visibilityState === 'hidden';
    const checkStale = () => {
      if (resting() || nowRef.current() - deadlineFrom < PRINT_STATUS_UNKNOWN_AFTER_MS) return;
      const since = new Date(lastOkAt).toISOString();
      setView((prev) => (prev.unknownSince === since ? prev : { ...prev, unknownSince: since }));
    };

    const poll = async () => {
      if (!active || resting()) return;
      if (inFlight || offlineRef.current) {
        checkStale();
        return;
      }
      inFlight = true;
      try {
        const result = await api.getPrintingStatus();
        if (!active) return;
        if (result.status === 'ok') {
          lastOkAt = nowRef.current();
          deadlineFrom = lastOkAt;
          setView({ status: result.printing, unknownSince: null });
        } else if (result.status === 'session_expired') {
          stop();
          onExpiredRef.current?.();
        } else {
          checkStale();
        }
      } catch (error) {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, ist das ein Fehler auf unserer Seite (ADR 0060).
        reportClientError('client.unexpected', { error, route: ROUTE });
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

    const timer = setInterval(pollSafely, PRINT_STATUS_POLL_MS);
    document.addEventListener('visibilitychange', onVisibility);
    controlRef.current = {
      resume,
      reconnect: () => {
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
  }, [api]);

  // Wieder aktiv (Verbindung zurück, Hinweis wieder zu sehen): sofort fragen, nicht erst im nächsten Takt.
  useEffect(() => {
    const wasPaused = pausedRef.current;
    const wasOffline = offlineRef.current;
    pausedRef.current = paused;
    offlineRef.current = offline;
    if (wasPaused && !paused) controlRef.current?.resume();
    else if (wasOffline && !offline) controlRef.current?.reconnect();
  }, [paused, offline]);

  return view;
}
