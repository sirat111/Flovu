import { createContext, useContext, useLayoutEffect } from 'react';

// Ausdrückliches Signal „hier ist etwas offen, ein Neuladen verlöre es“. Wer Arbeit im Arbeitsspeicher
// hält, sagt das selbst, statt dass eine neue App-Fassung im DOM danach sucht: ein offenes Blatt verrät
// nicht, ob es nur liest (kommt per `?order=` wieder) oder eine Eingabe trägt. Die Liste, was als offen
// zählt, ergibt sich aus den Aufrufen von `useWorkHold`, `useHeldWhile` und `hold`.

export interface WorkHolds {
  // Hält, bis die zurückgegebene Funktion aufgerufen wird; doppeltes Loslassen zählt einmal.
  readonly hold: () => () => void;
  readonly isHeld: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createWorkHolds(): WorkHolds {
  let count = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    hold: () => {
      count += 1;
      notify();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        count -= 1;
        notify();
      };
    },
    isHeld: () => count > 0,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// Ohne Anbieter (Ansichten einzeln im Test) zählt das Halten für niemanden.
const WorkHoldsContext = createContext<WorkHolds>(createWorkHolds());

export const WorkHoldsProvider = WorkHoldsContext.Provider;

export function useWorkHolds(): WorkHolds {
  return useContext(WorkHoldsContext);
}

// Layout-Effekt: das Halten gilt ab dem Zeichnen, nicht erst danach, sonst bliebe ein Spalt für ein Neuladen.
export function useHeldWhile(holds: WorkHolds, active: boolean): void {
  useLayoutEffect(() => (active ? holds.hold() : undefined), [holds, active]);
}

export function useWorkHold(active: boolean): void {
  useHeldWhile(useWorkHolds(), active);
}
