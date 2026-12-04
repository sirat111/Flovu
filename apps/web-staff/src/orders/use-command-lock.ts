import { useCallback, useRef, useState } from 'react';
import { useWorkHolds } from '../pwa/work-holds';
import { BUSY_TEXT, type CommandLock, type StaleCommand } from './end-actions';
import type { StandingText } from './StandingNote';

// Sperre und Toast der Befehle. Ein laufender Befehl sperrt jeden weiteren (Doppeltipp): der Ref gilt
// sofort, noch im selben Tipp; der Zustand trägt die Sperre in die Knöpfe. Ein gesperrter Knopf
// verpufft nicht still, er sagt per Toast, warum nichts geschieht. Ein laufender Befehl hält auch eine neue
// App-Fassung auf: synchron wie der Ref und ohne Abbau beim Aushängen, denn die Anfrage läuft auch dann weiter,
// wenn die Ansicht wechselt; erst ihr Ende gibt frei. Was die Küche wissen muss (Bon schon gedruckt), steht nicht im
// Toast, sondern als eigene Zeile (`standing`): Spätere Toasts ersetzen sie nicht, sie bleibt bis zum Schließen.

interface PendingCommand {
  readonly orderId: string;
  readonly command: StaleCommand;
}

interface ToastMessage {
  // Schlüssel in der Live-Region: eine neue ID baut den Toast neu auf, so wird auch ein gleicher Text
  // erneut angesagt.
  readonly id: number;
  readonly text: string;
  // „Bitte warten" gilt nur, solange der Befehl läuft.
  readonly wait: boolean;
  // Der Grund einer Sperre gilt nur, solange genau diese Sperre besteht.
  readonly blocked: boolean;
}

export function useCommandLock() {
  const busyRef = useRef(false);
  const holds = useWorkHolds();
  const releaseHoldRef = useRef<(() => void) | null>(null);
  const [pending, setPending] = useState<PendingCommand | null>(null);
  const toastIdRef = useRef(0);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [standing, setStanding] = useState<StandingText | null>(null);

  const isBusy = useCallback(() => busyRef.current, []);

  const acquire = useCallback(
    (next: PendingCommand): boolean => {
      if (busyRef.current) return false;
      busyRef.current = true;
      releaseHoldRef.current = holds.hold();
      setPending(next);
      return true;
    },
    [holds],
  );

  const release = useCallback(() => {
    busyRef.current = false;
    releaseHoldRef.current?.();
    releaseHoldRef.current = null;
    setPending(null);
    setToast((current) => (current?.wait === true ? null : current));
  }, []);

  const show = useCallback((text: string, wait: boolean, blocked: boolean) => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, wait, blocked });
  }, []);

  const showBusy = useCallback(() => show(BUSY_TEXT, true, false), [show]);
  // `stays`: Die Meldung bleibt als eigene Zeile stehen, bis sie geschlossen wird.
  const showToast = useCallback(
    (text: string, stays = false) => {
      if (!stays) return show(text, false, false);
      toastIdRef.current += 1;
      setStanding({ id: toastIdRef.current, text });
    },
    [show],
  );
  const dismissStanding = useCallback(() => setStanding(null), []);
  const showBlocked = useCallback((text: string) => show(text, false, true), [show]);
  // Räumt nur einen Sperr-Toast, dessen Grund nicht mehr gilt; andere Toasts bleiben.
  const dropStaleBlocked = useCallback((reason: string | null) => {
    setToast((current) => (current?.blocked === true && current.text !== reason ? null : current));
  }, []);
  const dismissToast = useCallback(() => setToast(null), []);

  const lock: CommandLock = {
    locked: pending !== null,
    acknowledgingId: pending?.command === 'acknowledge' ? pending.orderId : null,
  };

  // Was die Ansicht zeigt: Toast und stehende Zeile.
  const messages = { toast, dismissToast, standing, dismissStanding };
  return {
    lock,
    ...messages,
    messages,
    isBusy,
    acquire,
    release,
    showBusy,
    showToast,
    showBlocked,
    dropStaleBlocked,
  };
}
