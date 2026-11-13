import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  SEARCH_INVALID_TEXT,
  SEARCH_LIMITED_TEXT,
  hitsAnnouncement,
  searchFailedText,
} from '../new-order/ItemSearch';
import type { MenuSearchState } from '../new-order/use-menu-search';

// Eine Ansage der Ansicht „Bestellung ändern“; ein neuer Schlüssel sagt auch denselben Text noch einmal.
export interface AmendSaid {
  readonly text: string;
  readonly key: number;
}

type ReadySearch = Extract<MenuSearchState, { readonly kind: 'ready' }>;

// Der Stand der Suche einmal, nie mit dem Begriff. Dazu die letzte Antwort, die stehen bleibt, solange eine neue
// Suche läuft.
export function useAmendSearchSaid(
  searchState: MenuSearchState,
  query: string,
  offline: boolean,
  setSaid: Dispatch<SetStateAction<AmendSaid | null>>,
) {
  const searchTerm = query.trim();
  const searchSaidRef = useRef<string | null>(null);
  useEffect(() => {
    if (searchTerm === '' || offline) {
      searchSaidRef.current = null;
      return;
    }
    if (searchState.kind === 'idle' || searchState.kind === 'pending') return;
    if (searchState.kind === 'expired') return;
    const mark = `${searchTerm}|${searchState.kind}`;
    if (searchSaidRef.current === mark) return;
    searchSaidRef.current = mark;
    const text =
      searchState.kind === 'ready'
        ? hitsAnnouncement(searchState.suggestions.length)
        : searchState.kind === 'rate_limited'
          ? SEARCH_LIMITED_TEXT
          : searchState.kind === 'invalid'
            ? SEARCH_INVALID_TEXT
            : searchFailedText(searchState);
    setSaid((last) => ({ text, key: (last?.key ?? 0) + 1 }));
  }, [searchState, searchTerm, offline, setSaid]);
  const [lastReady, setLastReady] = useState<ReadySearch | null>(null);
  if (searchState.kind === 'ready' && searchState !== lastReady) setLastReady(searchState);
  if (searchState.kind === 'idle' && lastReady !== null) setLastReady(null);
  return { lastReady, searchSaidRef };
}
