import { useEffect, useRef } from 'react';

// Kurze Bestätigung nach einem Befehl (Baustein Toast), ohne „Rückgängig" (Regel 4). Steht in der
// dauerhaften Live-Region des Aufrufers und verschwindet nach kurzer Zeit; der Zeitgeber wird beim
// Abbau aufgeräumt.

export const TOAST_MS = 6000;

export function Toast({
  text,
  onDone,
  ms = TOAST_MS,
}: {
  readonly text: string;
  readonly onDone: () => void;
  readonly ms?: number;
}) {
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);
  useEffect(() => {
    const timer = setTimeout(() => onDoneRef.current(), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return <p className="toast">{text}</p>;
}
