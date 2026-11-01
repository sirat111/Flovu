import { useEffect, useState, type ReactNode } from 'react';
import { countText, outcomeText, type DayView, type ReadyState } from './day-view';
import type { DayViewState } from './use-day-orders';
import type { DaySearch } from './use-day-search';

// Was die Live-Region der Seite „Heute“ ansagt: die Trefferzahl samt Hinweisen sofort nach einem
// Filterwechsel und erst SEARCH_ANNOUNCE_MS nach dem letzten Tastendruck (wie im Prototyp, damit
// Vorleser nicht jede Taste zählen); „Suche geleert“; das Ergebnis von „Neu laden“. Nie den Suchbegriff.
// Der Text wird beim Ereignis festgehalten, damit ein Neuladen im Hintergrund nichts erneut ansagt.

const SEARCH_ANNOUNCE_MS = 400;

type Spoken =
  | {
      readonly kind: 'text';
      readonly text: string;
      readonly seq: number;
      // Die Ansage nennt die Bremse der Suche; endet die Bremse, ist sie überholt und verschwindet.
      readonly aboutLimit: boolean;
    }
  | { readonly kind: 'reload'; readonly seq: number };

export interface DayAnnouncer {
  readonly announcement: ReactNode;
  readonly say: (text: string) => void;
  // Eine Änderung am Begriff (oder ein Filterwechsel während der Rufnummernsuche) wartet auf Ruhe.
  readonly queueSearch: () => void;
  readonly cancelSearch: () => void;
  readonly sayReload: () => void;
}

export function useDayAnnouncer({
  state,
  view,
  search,
  hasQuery,
  timezone,
  failureSpeaks = true,
}: {
  readonly state: DayViewState;
  readonly view: DayView | null;
  readonly search: DaySearch;
  readonly hasQuery: boolean;
  readonly timezone: string;
  // Ein gescheitertes Neuladen sagt die Seite nur an, wenn die Hülle dazu schweigt.
  readonly failureSpeaks?: boolean;
}): DayAnnouncer {
  const [spoken, setSpoken] = useState<Spoken | null>(null);
  // Zähler, damit jede Eingabe neu wartet.
  const [searchToSpeak, setSearchToSpeak] = useState(0);
  const ready: ReadyState | null = state.kind === 'ready' ? state : null;
  const searchText =
    ready !== null && view !== null ? countText(view, ready, search, hasQuery) : null;
  const aboutLimit = search.limitHitNow;
  const searching = search.status.kind === 'searching';

  // Ansage nach dem Tippen: erst nach Ruhe und erst, wenn keine Antwort des Servers mehr aussteht; eine
  // gleiche Ansage wie zuletzt entfällt.
  useEffect(() => {
    if (searchToSpeak === 0 || searching || searchText === null) return;
    const timer = setTimeout(() => {
      setSearchToSpeak(0);
      setSpoken((prev) =>
        prev?.kind === 'text' && prev.text === searchText
          ? prev
          : { kind: 'text', text: searchText, seq: (prev?.seq ?? 0) + 1, aboutLimit },
      );
    }, SEARCH_ANNOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchToSpeak, searching, searchText, aboutLimit]);

  let announcement: ReactNode = null;
  if (spoken?.kind === 'text' && !(spoken.aboutLimit && search.status.kind !== 'rate_limited')) {
    announcement = <span key={`t${spoken.seq}`}>{spoken.text}</span>;
  } else if (
    spoken?.kind === 'reload' &&
    ready !== null &&
    view !== null &&
    // Während ein Neuladen läuft, gehört das alte Ergebnis nicht in die Region; sonst sagt sie es beim
    // erneuten Einhängen sofort noch einmal an.
    !ready.reloading &&
    ready.outcome?.announce === true &&
    (ready.outcome.kind !== 'failed' || failureSpeaks)
  ) {
    announcement = (
      <span key={`r${ready.outcome.id}`}>{outcomeText(ready, view.shown.length, timezone)}</span>
    );
  }

  return {
    announcement,
    say: (text) =>
      setSpoken((prev) => ({ kind: 'text', text, seq: (prev?.seq ?? 0) + 1, aboutLimit })),
    queueSearch: () => setSearchToSpeak((n) => n + 1),
    cancelSearch: () => setSearchToSpeak(0),
    sayReload: () => setSpoken((prev) => ({ kind: 'reload', seq: (prev?.seq ?? 0) + 1 })),
  };
}
