import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { normalizeSearchText } from '@fluvo/schemas';
import type { DayOrdersApi, DaySearchApi, TodaySheetApi } from '../api/orders';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { OfflineIcon } from '../icons';
import { formatBusinessDay } from '../orders/format';
import { LoadFailure, LoadingState, StaleListNote } from '../orders/OverviewNotes';
import { urlWithOrderAt } from '../orders/order-url';
import { pathForView } from '../view-url';
import { DayBody } from './DayBody';
import { DayFilterBar, activeFilterLabels } from './DayFilterBar';
import { countText, staleText, viewOf } from './day-view';
import type { DayFilters } from './day-filters';
import { DayNotes } from './DayNotes';
import { DaySearchField } from './DaySearchField';
import { SearchNotes } from './SearchNotes';
import { TodaySheet } from './TodaySheet';
import { useDayOrders } from './use-day-orders';
import { useDaySearch } from './use-day-search';
import { useDayAnnouncer } from './use-day-announcer';
import { useTodaySheet } from './use-today-sheet';

// Seite „Heute“ (Prototyp annahme-heute): alle Bestellungen des Geschäftstags, auch erledigte, mit
// Anzahlen als Filter, Suche und der Bestellart. Bearbeitet wird in der Übersicht; hier wird nur
// gezeigt. Keine Tagessumme für die Annahme (ADR 0033): Beträge stehen nur je Zeile. Der Kopf nennt den
// Geschäftstag der Antwort, nicht den der Sitzung — eine Sitzung über die Tagesgrenze sieht so, wozu die
// Liste gehört. Die Hauptüberschrift steht in jedem Zustand, damit die Hülle den Fokus nach einem
// Wechsel dorthin setzen kann. Was die Live-Region ansagt, regelt `useDayAnnouncer`; ein Zeilentipp
// öffnet das Detailblatt (`useTodaySheet`), und solange es offen ist, ist der Rest der Seite inert.

const OUTAGE_TITLE: Readonly<Record<'offline' | 'degraded', string>> = {
  offline: 'Keine Verbindung.',
  degraded: 'Server gestört.',
};
const OUTAGE_TEXT =
  'Angezeigt ist der letzte geladene Stand. Neue Bestellungen auf Papier aufnehmen.';

export interface TodayViewProps {
  readonly api: DayOrdersApi;
  // Ohne sie sucht die Seite nur Nummer, Name und Straße (kein Ende der Rufnummer).
  readonly searchApi?: DaySearchApi | undefined;
  // Ohne sie ist keine Zeile antippbar (kein Detailblatt).
  readonly sheetApi?: TodaySheetApi | undefined;
  // Ein Blatt ist offen: die Hülle macht Kopf und Leiste inert.
  readonly onCoverChange?: ((covered: boolean) => void) | undefined;
  // „In der Übersicht bearbeiten“: die Hülle wechselt in die Übersicht mit dieser Bestellung.
  readonly onEditInOverview?: ((orderId: string) => void) | undefined;
  readonly timezone: string;
  readonly onSessionExpired: () => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  // Uhr für „Stand von“ (hereingereicht, damit testbar).
  readonly now?: () => Date;
  // Verbindung laut Hülle: offline oder gestört steht der Hinweis auf Papier (ADR 0013, ADR 0045).
  readonly connection?: ConnectionStatus | undefined;
}

const ALL: DayFilters = { status: 'all', type: 'all' };
// Ohne Hülle: in die Übersicht mit dieser Bestellung, mit Neuladen.
function editByNavigation(orderId: string): void {
  window.location.assign(urlWithOrderAt(pathForView('orders'), orderId));
}

export function TodayView({
  api,
  searchApi,
  sheetApi,
  onCoverChange,
  onEditInOverview,
  timezone,
  onSessionExpired,
  headingRef,
  now,
  connection = 'online',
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
  const errorHeadingRef = useRef<HTMLHeadingElement>(null);
  const ownHeadingRef = useRef<HTMLHeadingElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const titleRef = headingRef ?? ownHeadingRef;
  const sheet = useTodaySheet(sheetApi !== undefined, onCoverChange, titleRef);
  const sheetOpen = sheet.selected !== null;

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
  const announcer = useDayAnnouncer({ state, view, search, hasQuery, timezone });
  const searching = search.status.kind === 'searching';

  const changeFilters = (next: DayFilters) => {
    setFilters(next);
    // Läuft die Rufnummernsuche noch, wäre die Zahl gleich überholt: wie beim Tippen warten.
    if (searching) announcer.queueSearch();
    else if (state.kind === 'ready') {
      announcer.say(countText(viewOf(state, search, next), state, search, hasQuery));
    }
  };
  const changeQuery = (next: string) => {
    search.setQuery(next);
    announcer.queueSearch();
  };
  const clearSearch = () => {
    search.clear();
    announcer.cancelSearch();
    searchInputRef.current?.focus();
    announcer.say('Suche geleert');
  };
  const reloadByHand = () => {
    announcer.sayReload();
    reload(true);
  };

  return (
    <>
      {/* Mit offenem Blatt ist alles darunter inert: Tastatur und Vorleser bleiben im Blatt. */}
      <div className="day__content" inert={sheetOpen}>
        <div className="day__head">
          <div className="day__heading">
            <h1 ref={titleRef} tabIndex={-1} className="day__title">
              Bestellungen heute
            </h1>
            {state.kind === 'ready' ? (
              <p className="day__date">
                Geschäftstag {formatBusinessDay(state.list.business_date)}
              </p>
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
        {connection === 'offline' || connection === 'degraded' ? (
          // Nicht angesagt: den Wechsel sagt die Hülle an.
          <div className="notes">
            <div className="note note--error">
              <OfflineIcon />
              <div>
                <b>{OUTAGE_TITLE[connection]}</b>
                <span>{OUTAGE_TEXT}</span>
              </div>
            </div>
          </div>
        ) : null}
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
            {/* Im Ausfall nennt allein der Hinweis oben den letzten Stand (keine zweite rote Box). */}
            {state.reloadFailure !== null && connection === 'online' ? (
              <StaleListNote title={staleText(state, state.reloadFailure, timezone)} />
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
              phoneUnsearched={
                search.status.kind === 'offline' || search.status.kind === 'rate_limited'
              }
              onOpen={sheetApi === undefined ? undefined : sheet.open}
            />
          </>
        ) : null}
      </div>
      {sheetApi !== undefined && sheet.selected !== null ? (
        <TodaySheet
          key={sheet.selected.id}
          api={sheetApi}
          orderId={sheet.selected.id}
          orderNumber={sheet.selected.orderNumber}
          timezone={timezone}
          onClose={sheet.close}
          onSessionExpired={reportExpired}
          onEditInOverview={onEditInOverview ?? editByNavigation}
        />
      ) : null}
      <p className="visually-hidden" role="status">
        {announcer.announcement}
      </p>
    </>
  );
}
