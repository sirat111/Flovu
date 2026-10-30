import { useEffect, useLayoutEffect, useReducer, useRef } from 'react';
import type { HealthApi, HealthCheckResult } from '../api/health';
import {
  initialTrackedConnectivity,
  trackedConnectivityReducer,
  type ConnectionStatus,
  type ConnectivityEvent,
} from './connectivity';
import type { TransportEvent, TransportSignal } from './transport-signal';

// Verbindungszustand auf App-Ebene: hört auf `offline`/`online` des Fensters, auf Fokus und Rückkehr in
// den Tab, auf den Takt und auf die Meldungen der Anfragen (Transport-Signal). Fällig gewordene Prüfungen
// startet der Hook über die hereingereichte Health-Prüfung, genau eine zur Zeit — je Eintritt in „fällig“
// eine (Prüf-Zähler), auch wenn dazwischen nicht gezeichnet wurde. Welche Anlässe eine Prüfung auslösen,
// entscheidet der Reducer; der Takt läuft nur, solange offline oder gestört.

// Takt der Prüfungen: ruft `onTick` regelmäßig, liefert ein Ende. Hereingereicht, damit Tests ihn schlagen.
export type ConnectivityTicker = (onTick: () => void) => () => void;

// Offline alle 10 s erneut prüfen: kurz genug, dass die Annahme die Rückkehr bald merkt, lang genug,
// dass ein Tablet im Funkloch den Server nicht dauernd anfragt.
export const CONNECTIVITY_RETRY_MS = 10_000;

const defaultTicker: ConnectivityTicker = (onTick) => {
  const timer = setInterval(onTick, CONNECTIVITY_RETRY_MS);
  return () => clearInterval(timer);
};

export interface UseConnectivityOptions {
  readonly health: HealthApi;
  readonly transport: TransportSignal;
  readonly ticker?: ConnectivityTicker | undefined;
}

const UNREACHABLE: HealthCheckResult = { status: 'unreachable' };

function eventOfTransport(event: TransportEvent): ConnectivityEvent {
  // Ein 5xx ist wie ein Netzfehler ein Anlass zur Prüfung; was er bedeutet, entscheidet die Prüfung.
  return event === 'answered' ? { type: 'request_answered' } : { type: 'request_failed' };
}

function eventOfProbe(result: HealthCheckResult): ConnectivityEvent {
  switch (result.status) {
    case 'reachable':
      return { type: 'probe_succeeded' };
    case 'server_error':
      return { type: 'probe_degraded' };
    case 'unreachable':
      return { type: 'probe_failed' };
  }
}

export function useConnectivity({
  health,
  transport,
  ticker = defaultTicker,
}: UseConnectivityOptions): ConnectionStatus {
  const [{ state, probeSeq }, dispatch] = useReducer(trackedConnectivityReducer, undefined, () =>
    initialTrackedConnectivity(navigator.onLine),
  );

  useEffect(() => {
    const send = (event: ConnectivityEvent) => () => dispatch(event);
    const onOffline = send({ type: 'browser_offline' });
    const onOnline = send({ type: 'browser_online' });
    const onFocus = send({ type: 'focus' });
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden') dispatch({ type: 'visible' });
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    const stopTransport = transport.subscribe((event) => dispatch(eventOfTransport(event)));
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      stopTransport();
    };
  }, [transport]);

  // Der Takt läuft nur, solange offline oder gestört; online wird nie regelmäßig geprüft.
  const cut = state.status === 'offline' || state.status === 'degraded';
  useEffect(() => {
    if (!cut) return;
    return ticker(() => dispatch({ type: 'tick' }));
  }, [cut, ticker]);

  const healthRef = useRef(health);
  useEffect(() => {
    healthRef.current = health;
  }, [health]);
  const due = state.probe === 'due';
  const dueRef = useRef(due);
  useLayoutEffect(() => {
    dueRef.current = due;
  });
  // Je Prüf-Zähler eine Prüfung. Nur ihr eigenes Ergebnis zählt, solange sie nicht verworfen ist; wird sie
  // vor ihrem Ergebnis verworfen (neuer Zähler, Aushängen), wird eine neue fällig — nie bleibt „läuft“
  // ohne Prüfung stehen.
  useEffect(() => {
    if (!dueRef.current) return;
    let live = true;
    let settled = false;
    dispatch({ type: 'probe_started' });
    void (async () => {
      let result: HealthCheckResult;
      try {
        result = await healthRef.current.check();
      } catch {
        // Die Prüfung wirft vertragsgemäß nicht; tut sie es doch, gilt der Server als nicht erreichbar.
        result = UNREACHABLE;
      }
      settled = true;
      if (live) dispatch(eventOfProbe(result));
    })();
    return () => {
      live = false;
      if (!settled) dispatch({ type: 'probe_abandoned' });
    };
  }, [probeSeq]);

  return state.status;
}
