import { useCallback, useEffect, useState } from 'react';

// Sichtbare PIN-Sperre (ADR 0025 Punkt 4: 5 Fehlversuche, 5 Minuten). Entscheiden tut der Server: erst seine
// Antwort „gesperrt“ setzt die Sperre hier, und nach dem Neuladen weiß die Oberfläche nichts mehr davon, bis er
// sie erneut meldet. Sie hängt an der Person und übersteht den Umweg über die Wahl.
//
// Der Vergleich mit der Uhr kommt zum Zeitgeber dazu: ein schlafendes Tablet löst den Zeitgeber spät aus, und
// die Ziffern dürfen danach nicht tot bleiben.

export const LOCK_MS = 5 * 60 * 1000;

export interface LockClock {
  now(): number;
  after(ms: number, run: () => void): () => void;
}

export const systemLockClock: LockClock = {
  now: () => Date.now(),
  after(ms, run) {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

export interface SignInLocks {
  readonly isLocked: (userId: string) => boolean;
  readonly lock: (userId: string) => void;
}

export function useSignInLocks(clock: LockClock): SignInLocks {
  const [locks, setLocks] = useState<ReadonlyMap<string, number>>(() => new Map());

  const lock = useCallback(
    (userId: string) => {
      setLocks((current) => new Map(current).set(userId, clock.now() + LOCK_MS));
    },
    [clock],
  );

  const isLocked = useCallback(
    (userId: string) => {
      const until = locks.get(userId);
      return until !== undefined && clock.now() < until;
    },
    [locks, clock],
  );

  useEffect(() => {
    if (locks.size === 0) return undefined;
    const soonest = Math.min(...locks.values());
    return clock.after(Math.max(0, soonest - clock.now()), () => {
      const now = clock.now();
      setLocks((current) => new Map([...current].filter(([, until]) => now < until)));
    });
  }, [locks, clock]);

  return { isLocked, lock };
}
