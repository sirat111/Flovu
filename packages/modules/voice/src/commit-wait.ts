// Wie lange das Festschreiben auf eine Sperre warten darf (`allowCommitWait` in `check-port.ts`): die Restzeit des Aufrufs
// ohne den Teil fuer die Antwort, nie kuerzer als `minimumMs`. Auch nach Ablauf der Frist lohnt es sich: Die
// Wiederholung findet, was festgeschrieben ist.
const ANSWER_RESERVE_MS = 100;

export function commitWaitMs(remainingMs: number, minimumMs: number): number {
  return Math.max(minimumMs, Math.floor(remainingMs - ANSWER_RESERVE_MS));
}

// Zaehlt eine Frist ab jetzt herunter, fuer einen Aufrufer ohne eigene Restzeit.
export function countdownFrom(
  deadlineMs: number,
  clock: () => number = () => performance.now(),
): () => number {
  const startedMs = clock();
  return () => deadlineMs - (clock() - startedMs);
}
