import type { Ticker } from '../../src/dispatch-loop.js';

// Takt, den der Test von Hand weiterschaltet: kein echter Zeitgeber, keine Wartezeit. Der Verteiler-Takt
// plant ueber `schedule` jeweils den naechsten Durchlauf; der Test loest ihn mit `fire` aus und wartet,
// bis der Durchlauf fertig ist.
export interface ManualTicker {
  readonly ticker: Ticker;
  // Verzoegerungen der geplanten, noch nicht ausgeloesten Takte, in Planungsreihenfolge.
  scheduled(): readonly number[];
  // Loest den aeltesten geplanten Takt aus und wartet, bis er zu Ende gelaufen ist.
  fire(): Promise<void>;
}

interface Entry {
  readonly tick: () => Promise<void>;
  readonly delayMs: number;
}

export function manualTicker(): ManualTicker {
  let entries: Entry[] = [];
  return {
    ticker: {
      schedule(tick, delayMs) {
        const entry: Entry = { tick, delayMs };
        entries.push(entry);
        return () => {
          entries = entries.filter((candidate) => candidate !== entry);
        };
      },
    },
    scheduled: () => entries.map((entry) => entry.delayMs),
    async fire() {
      const [next, ...rest] = entries;
      if (next === undefined) throw new Error('manualTicker: nothing scheduled');
      entries = rest;
      await next.tick();
    },
  };
}
