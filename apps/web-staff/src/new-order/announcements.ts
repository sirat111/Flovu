import {
  SEARCH_INVALID_TEXT,
  SEARCH_LIMITED_TEXT,
  hitsAnnouncement,
  searchFailedText,
} from './ItemSearch';
import { unavailableText, type OutageCause } from '../connectivity/outage-cause';
import { menuAnnouncement, type MenuState } from './MenuPanel';
import { PLACES_FAILED_TEXT, placesOfflineText } from './DeliveryFields';
import type { MenuSearchState } from './use-menu-search';

// Ansagen der Seite „Neue Bestellung“ für Vorleser: was in welcher Lage gesagt wird, als reine
// Funktionen. Zustand und Effekte dazu stehen in `use-draft-announcements.ts`.

export function searchOutageText(cause: OutageCause): string {
  return `${unavailableText('Artikelsuche', cause)}. Suche leeren und über die Kategorien wählen.`;
}

export const SEARCH_OFFLINE_TEXT = searchOutageText('offline');

// Eine Ansage in der Region für Handgriffe. Jede Ansage ist ein neuer Textknoten (`key`), damit auch
// eine Wiederholung angesagt wird.
export interface Said {
  readonly text: string;
  readonly key: number;
}

export function nextSaid(text: string): (last: Said | null) => Said {
  return (last) => ({ text, key: (last?.key ?? 0) + 1 });
}

// Zuletzt gesagter Satz zum Stand einer Lieferung. `adoptVersion`: beim Einhängen noch ohne Antwort
// — die erste Antwort zu dieser Fassung wird still übernommen.
export interface StatusSaid {
  readonly text: string | null;
  readonly adoptVersion: string | null;
}

export const NOTHING_SAID_STATUS: StatusSaid = { text: null, adoptVersion: null };

export function nextStatus(
  last: StatusSaid,
  text: string | null,
  forgotten: boolean,
  versionKey: string,
  // Still übernommen wird nur eine Summe (`ready`); ein Fehler als erste Antwort wird angesagt.
  answered: boolean,
): { readonly next: StatusSaid; readonly announce: boolean } {
  if (forgotten) {
    return {
      next: last.text === null && last.adoptVersion === null ? last : NOTHING_SAID_STATUS,
      announce: false,
    };
  }
  // Ändert sich die Fassung vor der ersten Antwort (Zettel geändert), wird sie angesagt.
  const sameVersion = last.adoptVersion !== null && last.adoptVersion === versionKey;
  if (text === null || text === last.text) {
    const next = sameVersion || last.adoptVersion === null ? last : { ...last, adoptVersion: null };
    return { next, announce: false };
  }
  return { next: { text, adoptVersion: null }, announce: !(sameVersion && answered) };
}

// Zuletzt angesagter Stand der Suche, je Begriff. `offline_unsaid`: beim Wechsel nach offline stehender
// Begriff, noch ohne Ansage; `resumed`: nach der Rückkehr stehender Begriff, dessen wiederholte Suche
// nicht noch einmal angesagt wird.
export interface SearchSaid {
  readonly term: string;
  readonly kind:
    | Exclude<MenuSearchState['kind'], 'idle' | 'pending' | 'expired'>
    | 'offline'
    | 'offline_unsaid'
    | 'resumed';
}

// Nächster Stand der Suchansage und ggf. der Text dazu (`null`: nichts sagen).
export function nextSearchSaid(
  last: SearchSaid | null,
  term: string,
  state: MenuSearchState,
  offline: boolean,
  switched: boolean,
  cause: OutageCause,
): { readonly said: SearchSaid | null; readonly text: string | null } {
  if (term === '') return { said: null, text: null };
  if (offline) return nextOfflineSearchSaid(last, term, switched, cause);
  if (switched) return { said: { term, kind: 'resumed' }, text: null };
  if (state.kind === 'idle' || state.kind === 'pending' || state.kind === 'expired') {
    return { said: last, text: null };
  }
  if (last !== null && last.term === term && last.kind === state.kind) {
    return { said: last, text: null };
  }
  const said = { term, kind: state.kind };
  // Die wiederholte Suche nach der Rückkehr: Treffer wie vorher, nicht noch einmal ansagen.
  if (last?.kind === 'resumed' && last.term === term && state.kind === 'ready') {
    return { said, text: null };
  }
  return { said, text: searchStateText(state) };
}

function nextOfflineSearchSaid(
  last: SearchSaid | null,
  term: string,
  switched: boolean,
  cause: OutageCause,
): { readonly said: SearchSaid | null; readonly text: string | null } {
  if (switched) return { said: { term, kind: 'offline_unsaid' }, text: null };
  if (last?.kind === 'offline') return { said: last, text: null };
  if (last?.kind === 'offline_unsaid' && last.term === term) return { said: last, text: null };
  // Offline einmal sagen, warum es keine Treffer gibt — nie still „kein Treffer“.
  return { said: { term, kind: 'offline' }, text: searchOutageText(cause) };
}

function searchStateText(
  state: Extract<
    MenuSearchState,
    { readonly kind: 'ready' | 'rate_limited' | 'invalid' | 'failed' }
  >,
): string {
  switch (state.kind) {
    case 'ready':
      return hitsAnnouncement(state.suggestions.length);
    case 'rate_limited':
      return SEARCH_LIMITED_TEXT;
    case 'invalid':
      return SEARCH_INVALID_TEXT;
    case 'failed':
      return searchFailedText(state);
  }
}

// Offline hilft „Erneut laden“ nicht; nach der Rückkehr lädt die Seite selbst neu.
export function placesFailedText(offline: boolean, withPaper: boolean, cause: OutageCause): string {
  if (offline) return placesOfflineText(withPaper, cause);
  return `${PLACES_FAILED_TEXT} Erneut laden${withPaper ? ' oder auf Papier aufnehmen' : ''}.`;
}

// Stand der Karte; lädt sie nach der Rückkehr still neu, wird nichts gesagt.
export function menuSaidText(
  state: MenuState,
  quietLoading: boolean,
  offline: boolean,
  withPaper: boolean,
  cause: OutageCause,
): string {
  return state.kind === 'loading' && quietLoading
    ? ''
    : menuAnnouncement(state, offline, withPaper, cause);
}
