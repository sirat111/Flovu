import { useEffect, useRef } from 'react';
import { reportClientError } from '../error-report/client-error-report';

// Der Bildschirm bleibt an, solange die Hülle steht und der Tab zu sehen ist (ADR 0076 Punkt 5): Ist er gesperrt, ist
// Ton im Browser nicht verlässlich. Verbirgt jemand den Tab, gibt das System die Sperre frei; nach der Rückkehr wird neu
// gefragt. Eine Ablehnung (etwa schwacher Akku) stört die App nicht, wird aber je Hülle einmal gemeldet (ADR 0060).

// Ohne Sperre bei sichtbarem Tab: so lange bis zum nächsten Versuch, etwa weil der Akku wieder lädt.
export const WAKE_LOCK_RETRY_MS = 30_000;

// Was die App von `navigator.wakeLock` braucht.
export interface WakeLockSentinelLike {
  addEventListener(type: 'release', listener: () => void): void;
  release(): Promise<void>;
}
export interface WakeLockDevice {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

// `null`: Der Browser kann es nicht. `undefined`: nicht gewünscht.
export function useWakeLock(device: WakeLockDevice | null | undefined): void {
  const reportedRef = useRef(false);
  useEffect(() => {
    if (device === undefined) return undefined;
    const reportOnce = (error?: unknown) => {
      if (reportedRef.current) return;
      reportedRef.current = true;
      reportClientError('client.wake_lock_failed', error === undefined ? {} : { error });
    };
    if (device === null) {
      reportOnce();
      return undefined;
    }
    let active = true;
    let asking = false;
    let held: WakeLockSentinelLike | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const askLater = () => {
      clearTimeout(retry);
      if (active) retry = setTimeout(() => void ask(), WAKE_LOCK_RETRY_MS);
    };
    const letGo = (sentinel: WakeLockSentinelLike) => {
      // Schon freigegeben oder nicht mehr freizugeben: Dann ist nichts mehr zu tun.
      sentinel.release().catch(() => undefined);
    };
    const ask = async () => {
      if (!active || asking || held !== null || document.visibilityState !== 'visible') return;
      asking = true;
      try {
        const sentinel = await device.request('screen');
        if (!active) {
          letGo(sentinel);
          return;
        }
        held = sentinel;
        sentinel.addEventListener('release', () => {
          if (held !== sentinel) return;
          held = null;
          askLater();
        });
      } catch (error) {
        // Ging der Tab während der Frage weg, ist die Ablehnung der Normalfall.
        if (active && document.visibilityState === 'visible') reportOnce(error);
        askLater();
      } finally {
        asking = false;
      }
    };
    const onVisibility = () => void ask();
    document.addEventListener('visibilitychange', onVisibility);
    void ask();
    return () => {
      active = false;
      clearTimeout(retry);
      document.removeEventListener('visibilitychange', onVisibility);
      if (held !== null) letGo(held);
      held = null;
    };
  }, [device]);
}
