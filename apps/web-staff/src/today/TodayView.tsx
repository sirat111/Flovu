import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { normalizeSearchText } from '@fluvo/schemas';
import type { DayOrdersApi, DaySearchApi } from '../api/orders';
import { NoteIcon } from '../icons';
import { formatBusinessDay } from '../orders/format';
import { LoadFailure, LoadingState } from '../orders/OverviewNotes';
import { DayBody } from './DayBody';
import { DayFilterBar, activeFilterLabels } from './DayFilterBar';
import { countText, outcomeText, staleText, viewOf } from './day-view';
import type { DayFilters } from './day-filters';
import { DayNotes } from './DayNotes';
import { DaySearchField } from './DaySearchField';
import { SearchNotes } from './SearchNotes';
import { useDayOrders } from './use-day-orders';
import { useDaySearch } from './use-day-search';

// Seite „Heute“ (Prototyp annahme-heute): alle Bestellungen des Geschäftstags, auch erledigte, mit
// Anzahlen als Filter, Suche und der Bestellart. Bearbeitet wird in der Übersicht; hier wird nur
// gezeigt. Keine Tagessumme für die Annahme (ADR 0033): Beträge stehen nur je Zeile. Der Kopf nennt den
// Geschäftstag der Antwort, nicht den der Sitzung — eine Sitzung über die Tagesgrenze sieht so, wozu die
// Liste gehört. Die Hauptüberschrift steht in jedem Zustand, damit die Hülle den Fokus nach einem
// Wechsel dorthin setzen kann.
//
// Die Live-Region sagt an: die Trefferzahl samt Hinweisen sofort nach einem Filterwechsel und erst
// SEARCH_ANNOUNCE_MS nach dem letzten Tastendruck (wie im Prototyp, damit Vorleser nicht jede Taste
// zählen); „Suche geleert“; das Ergebnis von „Neu laden“. Nie den Suchbegriff. Der Text wird beim
// Ereignis festgehalten, damit ein Neuladen im Hintergrund nichts erneut ansagt.

export interface TodayViewProps {
  readonly api: DayOrdersApi;
  // Ohne sie sucht die Seite nur Nummer, Name und Straße (kein Ende der Rufnummer).
  readonly searchApi?: DaySearchApi | undefined;
  readonly timezone: string;
  readonly onSessionExpired: () => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  // Uhr für „Stand von“ (hereingereicht, damit testbar).
  readonly now?: () => Date;
}

const ALL: DayFilters = { status: 'all', type: 'all' };
const SEARCH_ANNOUNCE_MS = 400;

type Spoken =
  | { readonly kind: 'text'; readonly text: string; readonly seq: number }
  | { readonly kind: 'reload'; readonly seq: number };

export function TodayView({
  api,
  searchApi,
  timezone,
  onSessionExpired,
  headingRef,
  now,
}: TodayViewProps) {
  // Liste und Suche können dieselbe abgelaufene Sitzung melden; nach oben geht sie nur einmal.
  const expiredRef = useRef(false);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);
  const reportExpired = useCallback(() => {
    if (expiredRef.current) return;
    expiredRef.current = true;
    onExpiredRef.current();
  }, []);

  const { state, reload } = useDayOrders(api, reportExpired, now);
  const search = useDaySearch(
    searchApi,
    reportExpired,
    state.kind === 'ready' ? state.generation : 0,
  );
  const [filters, setFilters] = useState<DayFilters>(ALL);
  const [spoken, setSpoken] = useState<Spoken | null>(null);
  // Eine Änderung am Suchbegriff wartet auf ihre Ansage (Zähler, damit jede Eingabe neu wartet).
  const [searchToSpeak, setSearchToSpeak] = useState(0);
  const errorHeadingRef = useRef<HTMLHeadingElement>(null);
  const ownHeadingRef = useRef<HTMLHeadingElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const titleRef = headingRef ?? ownHeadingRef;

  // Fehlerfläche erscheint statt der Liste: Fokus auf ihre Überschrift, damit sie angesagt wird. Weicht
  // sie („Erneut versuchen“), verschwindet der fokussierte Knopf; der Fokus geht an die Hauptüberschrift.
  const failure = state.kind === 'failed' ? state.failure : null;
  // Nur wenn der Fokus zuletzt in der Fehlerfläche lag: ein Neuladen ohne Zutun (Rückkehr in den Tab)
  // darf den Fokus nicht von anderswo wegziehen. Verschwindet das fokussierte Element, kommt ein `blur`
  // ohne neues Ziel; das zählt nicht als Verlassen der Fläche.
  const focusInFailureRef = useRef(false);
  useEffect(() => {
    if (failure !== null) {
      errorHeadingRef.current?.focus();
    } else if (focusInFailureRef.current) {
      focusInFailureRef.current = false;
      titleRef.current?.focus();
    }
  }, [failure, titleRef]);

  const hasQuery = normalizeSearchText(search.query) !== '';
  const view = state.kind === 'ready' ? viewOf(state, search, filters) : null;
  const searchText =
    state.kind === 'ready' && view !== null ? countText(view, state, search, hasQuery) : null;

  const say = (text: string) =>
    setSpoken((prev) => ({ kind: 'text', text, seq: (prev?.seq ?? 0) + 1 }));

  // Ansage nach dem Tippen: erst nach Ruhe und erst, wenn keine Antwort des Servers mehr aussteht; eine
  // gleiche Ansage wie zuletzt entfällt.
  const searching = search.status.kind === 'searching';
  useEffect(() => {
    if (searchToSpeak === 0 || searching || searchText === null) return;
    const timer = setTimeout(() => {
      setSearchToSpeak(0);
      setSpoken((prev) =>
        prev?.kind === 'text' && prev.text === searchText
          ? prev
          : { kind: 'text', text: searchText, seq: (prev?.seq ?? 0) + 1 },
      );
    }, SEARCH_ANNOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchToSpeak, searching, searchText]);

  const changeFilters = (next: DayFilters) => {
    setFilters(next);
    // Läuft die Rufnummernsuche noch, wäre die Zahl gleich überholt: wie beim Tippen warten.
    if (searching) setSearchToSpeak((n) => n + 1);
    else if (state.kind === 'ready') {
      say(countText(viewOf(state, search, next), state, search, hasQuery));
    }
  };
  const changeQuery = (next: string) => {
    search.setQuery(next);
    setSearchToSpeak((n) => n + 1);
  };
  const clearSearch = () => {
    search.clear();
    setSearchToSpeak(0);
    searchInputRef.current?.focus();
    say('Suche geleert');
  };
  const reloadByHand = () => {
    setSpoken((prev) => ({ kind: 'reload', seq: (prev?.seq ?? 0) + 1 }));
    reload(true);
  };

  let announcement: ReactNode = null;
  if (spoken?.kind === 'text') {
    announcement = <span key={`t${spoken.seq}`}>{spoken.text}</span>;
  } else if (
    spoken?.kind === 'reload' &&
    state.kind === 'ready' &&
    view !== null &&
    // Während ein Neuladen läuft, gehört das alte Ergebnis nicht in die Region; sonst sagt sie es beim
    // erneuten Einhängen sofort noch einmal an.
    !state.reloading &&
    state.outcome?.announce === true
  ) {
    announcement = (
      <span key={`r${state.outcome.id}`}>{outcomeText(state, view.shown.length, timezone)}</span>
    );
  }

  return (
    <>
      <div className="day__head">
        <div className="day__heading">
          <h1 ref={titleRef} tabIndex={-1} className="day__title">
            Bestellungen heute
          </h1>
          {state.kind === 'ready' ? (
            <p className="day__date">Geschäftstag {formatBusinessDay(state.list.business_date)}</p>
          ) : null}
        </div>
        {state.kind === 'ready' ? (
          // Nie stumm deaktiviert: während des Ladens sagt die Beschriftung, was passiert.
          <button
            type="button"
            className="btn day__reload"
            aria-disabled={state.reloading}
            onClick={state.reloading ? undefined : reloadByHand}
          >
            {state.reloading ? 'Lädt …' : 'Neu laden'}
          </button>
        ) : null}
      </div>
      {state.kind === 'loading' ? <LoadingState /> : null}
      {state.kind === 'failed' ? (
        <div
          onFocus={() => {
            focusInFailureRef.current = true;
          }}
          onBlur={(event) => {
            if (event.relatedTarget !== null) focusInFailureRef.current = false;
          }}
        >
          <LoadFailure
            failure={state.failure}
            headingRef={errorHeadingRef}
            onRetry={() => reload(false)}
          />
        </div>
      ) : null}
      {state.kind === 'ready' && view !== null ? (
        <>
          {state.reloadFailure !== null ? (
            <div className="notes">
              <div className="note note--error">
                <NoteIcon />
                <div>
                  <b>{staleText(state, state.reloadFailure, timezone)}</b>
                  <span>Die Liste ließ sich nicht neu laden; angezeigt ist der letzte Stand.</span>
                </div>
              </div>
            </div>
          ) : null}
          {/* Mit Suche fasst „Liste gekürzt — Suche unvollständig“ die Kürzung zusammen. */}
          <DayNotes
            truncated={state.list.truncated && !hasQuery}
            incomplete={state.list.incomplete}
          />
          <DayFilterBar
            counts={view.counts}
            status={filters.status}
            type={filters.type}
            onStatus={(status) => changeFilters({ ...filters, status })}
            onType={(type) => changeFilters({ ...filters, type })}
            search={
              <DaySearchField
                query={search.query}
                inputRef={searchInputRef}
                onChange={changeQuery}
                onClear={clearSearch}
              />
            }
          />
          {hasQuery ? (
            <SearchNotes
              incompleteHits={view.hits.incomplete}
              unknownServerHits={view.hits.unknownServerHits}
              truncated={state.list.truncated || search.truncated}
              status={search.status}
              hasHits={view.shown.length > 0}
            />
          ) : null}
          <DayBody
            list={state.list}
            shown={view.shown}
            timezone={timezone}
            captionParts={[...(hasQuery ? ['Suchergebnis'] : []), ...activeFilterLabels(filters)]}
            query={hasQuery ? search.query.trim() : null}
            searching={searching}
            phoneUnsearched={search.status.kind === 'offline'}
          />
        </>
      ) : null}
      <p className="visually-hidden" role="status">
        {announcement}
      </p>
    </>
  );
}
