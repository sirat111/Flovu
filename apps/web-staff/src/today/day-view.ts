import { cannotShowHitsText, cannotShowText } from '../orders/cannot-show-text';
import { failureTitle, type LoadFailureKind } from '../orders/OverviewNotes';
import { formatClock } from '../orders/format';
import { countWords } from './count-words';
import { applyFilters, countByFilter, type DayFilters } from './day-filters';
import { searchDay, type DaySearchHits } from './day-search';
import type { DayViewState } from './use-day-orders';
import type { DaySearch } from './use-day-search';

// Was die Seite „Heute“ aus Liste, Suche und Filtern zeigt und ansagt — rein, ohne Zustand. Ansagen
// enthalten nur Zahlen und Bestellnummern, nie den Suchbegriff.

const RELOAD_FAILURE_TITLE: Readonly<Record<LoadFailureKind, string>> = {
  network: 'Keine Verbindung',
  timeout: 'Das hat zu lange gedauert',
  error: 'Neu laden fehlgeschlagen',
};

export type ReadyState = Extract<DayViewState, { kind: 'ready' }>;

// „Stand von“ nennt die Uhrzeit des Geräts beim letzten erfolgreichen Laden: die Tagesliste trägt keinen
// Zeitstempel des Servers. Der Kopf zeigt dagegen die Serverzeit beim Laden der Sitzung — die beiden
// Uhrzeiten können bewusst voneinander abweichen.
export function staleText(state: ReadyState, failure: LoadFailureKind, timezone: string): string {
  const at = formatClock(state.loadedAt.toISOString(), timezone);
  return `${RELOAD_FAILURE_TITLE[failure]} — Stand von ${at}`;
}

// Ergebnis von „Neu laden“ als ein Satz; nur Anzahl und Nummern, keine Personendaten.
export function outcomeText(state: ReadyState, shown: number, timezone: string): string {
  if (state.reloadFailure !== null) return staleText(state, state.reloadFailure, timezone);
  const parts = [`Liste aktualisiert, ${countWords(shown)}.`];
  if (state.list.truncated) parts.push('Liste gekürzt.');
  // Nicht anzeigbare Bestellungen nur, wenn sich ihre Anzahl seit dem letzten Laden geändert hat.
  const incomplete = state.list.incomplete.length;
  if (incomplete > 0 && incomplete !== state.incompleteBefore)
    parts.push(cannotShowText(incomplete));
  return parts.join(' ');
}

export interface DayView {
  readonly hits: DaySearchHits;
  readonly shown: ReturnType<typeof applyFilters>;
  readonly counts: ReturnType<typeof countByFilter>;
}

// Die geladene Liste nach Suche und Filtern: daraus folgen Tabelle, Anzahlen und Ansage.
export function viewOf(state: ReadyState, search: DaySearch, filters: DayFilters): DayView {
  const hits = searchDay(state.list, search.query, search.serverIds, search.serverIdsFresh);
  return {
    hits,
    shown: applyFilters(hits.orders, filters),
    // Die Anzahlen folgen der Suche und der gewählten Bestellart, nicht dem gewählten Stand.
    counts: countByFilter(applyFilters(hits.orders, { status: 'all', type: filters.type })),
  };
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLocaleLowerCase('de-DE') + text.slice(1);
}

// Die Trefferzahl als Ansage, mit den Hinweisen zur Suche — nur Zahlen und Nummern, nie der Begriff.
export function countText(
  view: DayView,
  state: ReadyState,
  search: DaySearch,
  active: boolean,
): string {
  const extras: string[] = [];
  if (active) {
    if (search.status.kind === 'offline') {
      extras.push(
        `Rufnummer konnte nicht durchsucht werden, ${lowerFirst(failureTitle(search.status.failure))}.`,
      );
    }
    // Die Bremse ist ein Ereignis: angesagt nur in der Ansage zu der Eingabe, deren Anfrage gebremst
    // wurde — zu jenem Zeitpunkt —, nicht bei jeder weiteren Eingabe in der Wartezeit.
    if (search.status.kind === 'rate_limited' && search.limitHitNow) {
      extras.push(
        `Suche nach Rufnummer kurz gebremst, in ${search.status.retryAfterSeconds} Sekunden erneut.`,
      );
    }
    if (state.list.truncated || search.truncated) extras.push('Liste gekürzt.');
    if (view.hits.unknownServerHits > 0)
      extras.push('Treffer ist neuer als die Liste, bitte neu laden.');
    if (view.hits.incomplete > 0) extras.push(cannotShowHitsText(view.hits.incomplete));
    // Ohne Zeile, aber mit nicht anzeigbaren Bestellungen: „0 Bestellungen“ allein wäre eine Behauptung.
    else if (view.shown.length === 0 && state.list.incomplete.length > 0)
      extras.push(cannotShowText(state.list.incomplete.length));
  }
  const count = countWords(view.shown.length);
  return extras.length === 0 ? count : `${count}. ${extras.join(' ')}`;
}
