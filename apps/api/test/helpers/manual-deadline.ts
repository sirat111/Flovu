// Eine Frist, die der Test ablaufen laesst, sobald die Arbeit an der Stelle angekommen ist, die er pruefen will: ohne
// Uhr und ohne Wartezeit. Laeuft keine, tut `expire` nichts, und der Test haengt: Ein Fehler hier landete im Server, und der
// antwortet darauf wie auf eine abgelaufene Frist.
export function manualDeadline(): {
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  expire(): void;
} {
  const pending: Array<() => void> = [];
  return {
    sleep: () =>
      new Promise<void>((resolve) => {
        pending.push(resolve);
      }),
    expire: () => {
      for (const resolve of pending.splice(0)) resolve();
    },
  };
}
