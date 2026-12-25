// Ein Teil der App, der erst nach dem Start lädt, damit der Start klein bleibt. Anders als `React.lazy` steht der Teil
// nach dem Laden im selben Zug bereit: „Neue Bestellung“ zeichnet im Tipp und setzt sofort den Fokus, sonst öffnete Android
// die Tastatur nicht. Und ein Scheitern ist kein Endzustand: Der nächste Ruf versucht es neu.

// So lange darf ein Teil laden, bis die Ansicht etwas sagt: Ein hängendes WLAN beendet einen Import sonst erst nach
// Minuten, und am Telefon wartet jemand.
export const PART_LIMIT_MS = 15_000;

export function inTime<T>(part: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const limit = setTimeout(
      () => reject(new DOMException('Teil der App lädt zu lange', 'TimeoutError')),
      PART_LIMIT_MS,
    );
    part.then(resolve, reject).finally(() => clearTimeout(limit));
  });
}

export type LateState<T> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly module: T };

export interface LateModule<T> {
  readonly getState: () => LateState<T>;
  readonly subscribe: (listener: () => void) => () => void;
  // Lädt, was noch fehlt; ein laufender Versuch zählt. Wirft nie, das Ergebnis steht im Zustand.
  readonly load: () => Promise<void>;
}

export function createLateModule<T>(
  importModule: () => Promise<T>,
  reportError: (error: unknown) => void,
): LateModule<T> {
  let state: LateState<T> = { kind: 'loading' };
  let running: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  // Ein geladener Teil bleibt geladen, auch wenn ein zweiter Versuch danach scheitert.
  const become = (next: LateState<T>) => {
    if (state.kind === 'ready' || next.kind === state.kind) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const attempt = async (): Promise<void> => {
    become({ kind: 'loading' });
    // Einen Zug später: Ein Lader, der sofort wirft, ist sonst fertig, bevor `running` ihn hält.
    const part = Promise.resolve().then(importModule);
    const arrive = (module: T) => become({ kind: 'ready', module });
    try {
      const module = await inTime(part);
      running = null;
      arrive(module);
    } catch (error) {
      running = null;
      reportError(error);
      become({ kind: 'failed' });
      // Nach der Frist kommt er vielleicht doch noch; sein Scheitern ist hier schon gemeldet.
      part.then(arrive, () => undefined);
    }
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load: () => {
      if (state.kind === 'ready') return Promise.resolve();
      running ??= attempt();
      return running;
    },
  };
}
