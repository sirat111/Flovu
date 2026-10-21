import { useCallback, useRef, useState } from 'react';
import { BUSY_TEXT, type CommandLock, type StaleCommand } from './end-actions';

// Sperre und Toast der Befehle. Ein laufender Befehl sperrt jeden weiteren (Doppeltipp): der Ref gilt
// sofort, noch im selben Tipp; der Zustand trägt die Sperre in die Knöpfe. Ein gesperrter Knopf
// verpufft nicht still, er sagt per Toast, warum nichts geschieht.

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
}

export function useCommandLock() {
  const busyRef = useRef(false);
  const [pending, setPending] = useState<PendingCommand | null>(null);
  const toastIdRef = useRef(0);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const isBusy = useCallback(() => busyRef.current, []);

  const acquire = useCallback((next: PendingCommand): boolean => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setPending(next);
    return true;
  }, []);

  const release = useCallback(() => {
    busyRef.current = false;
    setPending(null);
    setToast((current) => (current?.wait === true ? null : current));
  }, []);

  const show = useCallback((text: string, wait: boolean) => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, wait });
  }, []);

  const showBusy = useCallback(() => show(BUSY_TEXT, true), [show]);
  const showToast = useCallback((text: string) => show(text, false), [show]);
  const dismissToast = useCallback(() => setToast(null), []);

  const lock: CommandLock = {
    locked: pending !== null,
    acknowledgingId: pending?.command === 'acknowledge' ? pending.orderId : null,
  };

  return { lock, toast, isBusy, acquire, release, showBusy, showToast, dismissToast };
}
