import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { normalizeSearchText } from '@fluvo/schemas';
import type { OrderReprintApi } from '../api/order-reprint';
import type { OrderChangedBonApi } from '../api/order-changed-bon';
import type { DayOrdersApi, DaySearchApi, TodaySheetApi } from '../api/orders';
import type { OrderPrintCopiesApi } from '../api/printing';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { pageOutageNoticeOf } from '../connectivity/outage-notice';
import { useInOperatorAccess } from '../operator/write-lock';
import { OutageNote } from '../connectivity/OutageNote';
import {
  firstLoadFailureView,
  pageSpeaks,
  stampOf,
  useOutageChanges,
  useReloadOnReturn,
} from '../connectivity/page-reload';
import { formatClock } from '../orders/format';
import { LoadFailure, LoadingState } from '../orders/OverviewNotes';
import { urlWithOrderAt } from '../orders/order-url';
import { PrintStatusNotes } from '../printing/PrintStatusNotes';
import { knownPrintStatus, type PrintStatusView } from '../printing/use-print-status';
import { pathForView } from '../view-url';
import { DayBody } from './DayBody';
import { DayHead } from './DayHead';
import { DayFilterBar, activeFilterLabels } from './DayFilterBar';
import { countText, staleText, viewOf } from './day-view';
import type { DayFilters } from './day-filters';
import { DayNotes, ReloadFailedNote } from './DayNotes';
import { DaySearchField } from './DaySearchField';
import { useWorkHold } from '../pwa/work-holds';
import { SearchNotes } from './SearchNotes';
import { useReprintKeys } from './reprint-keys';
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
//
// Offline oder gestört steht der Papier-Hinweis über der Liste (ADR 0013, ADR 0045), ohne Live-Region:
// den Wechsel sagt die Hülle an. Scheitert das erste Laden dabei, steht nur dieser Hinweis, keine zweite
// Fehlerfläche; zurück online lädt die Seite dann selbst. Ein Neuladen per Hand sagt sein Scheitern nur
// an, wenn die Hülle nicht schon einen Verbindungswechsel ansagt.

export interface TodayViewProps {
  readonly api: DayOrdersApi;
  // Ohne sie sucht die Seite nur Nummer, Name und Straße (kein Ende der Rufnummer).
  readonly searchApi?: DaySearchApi | undefined;
  // Ohne sie ist keine Zeile antippbar (kein Detailblatt).
  readonly sheetApi?: TodaySheetApi | undefined;
  // Nachdruck im Detailblatt; ohne sie zeigt das Blatt keinen Abschnitt „Ausdrucken“.
  readonly reprintApi?: OrderReprintApi | undefined;
  // Wahl im Pflicht-Hinweis des Blatts protokollieren (ADR 0022 Punkt 9).
  readonly changedBonApi?: OrderChangedBonApi | undefined;
  // Stand je Bon-Exemplar im Detailblatt; ohne Angabe nennt das Blatt keinen Druckstand.
  readonly printingApi?: OrderPrintCopiesApi | undefined;
  // Druckzustand der Hülle (eine Abfrage für alle Seiten): Hinweis oben; ohne Angabe steht keiner da.
  readonly printStatus?: PrintStatusView | undefined;
  // Ein Blatt ist offen: die Hülle macht Kopf und Leiste inert.
  readonly onCoverChange?: ((covered: boolean) => void) | undefined;
  // „In der Übersicht bearbeiten“: die Hülle wechselt in die Übersicht mit dieser Bestellung.
  readonly onEditInOverview?: ((orderId: string) => void) | undefined;
  readonly timezone: string;
  readonly onSessionExpired: () => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  // Uhr für „Stand von“ (hereingereicht, damit testbar).
  readonly now?: () => Date;
  // Verbindungszustand der App; ohne Angabe online.
  readonly connection?: ConnectionStatus;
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
  reprintApi,
  changedBonApi,
  printingApi,
  printStatus: printView,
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

  const printStatus = printView?.status ?? null;
  // Ist der Druckzustand unbekannt, weiß das Blatt nichts über den Drucker und verspricht nach dem Anfordern nichts.
  const sheetPrintStatus = knownPrintStatus(printView);
  const changes = useOutageChanges(connection);
  const { state, reload } = useDayOrders(api, reportExpired, now, stampOf(changes));
  // Zurück online nach einem Ausfall und nach einer Wahl zum Pflicht-Hinweis: einmal still neu laden
  // (`connectivity/page-reload`).
  const reloadAfterOutage = useCallback(() => reload(false, true), [reload]);
  const returnPending = useReloadOnReturn(state.stamp, changes, reloadAfterOutage);
  const generation = state.kind === 'ready' ? state.generation : 0;
  const search = useDaySearch(searchApi, reportExpired, generation);
  const [filters, setFilters] = useState<DayFilters>(ALL);
  const errorHeadingRef = useRef<HTMLHeadingElement>(null);
  const ownHeadingRef = useRef<HTMLHeadingElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const titleRef = headingRef ?? ownHeadingRef;
  const sheet = useTodaySheet(sheetApi !== undefined, onCoverChange, titleRef);
  // Behaltene Nachdruck-Schlüssel überstehen Schließen und Öffnen der Blätter, solange die Seite steht.
  const reprintKeys = useReprintKeys();

  // Fehlerfläche erscheint statt der Liste: Fokus auf ihre Überschrift, damit sie angesagt wird. Weicht
  // sie („Erneut versuchen“), verschwindet der fokussierte Knopf; der Fokus geht an die Hauptüberschrift.
  // Die Fehlerfläche nur online: offline oder gestört sagt der Papier-Hinweis, was los ist; während der
  // Prüfung und bei der Rückkehr steht weiter der Ladehinweis — nie eine leere Fläche.
  const failureView =
    state.kind === 'failed' ? firstLoadFailureView(connection, returnPending) : null;
  const failure = state.kind === 'failed' && failureView === 'failure' ? state.failure : null;
  const showsLoading = state.kind === 'loading' || failureView === 'loading';
  // Steht eine Liste, nennt der Papier-Hinweis ihren Stand (ein Kasten statt zwei).
  const shownAt =
    state.kind === 'ready' ? formatClock(state.loadedAt.toISOString(), timezone) : null;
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

  const inAccess = useInOperatorAccess();
  const hasQuery = normalizeSearchText(search.query) !== '';
  // Der Begriff steht bewusst nur im Arbeitsspeicher (Regel 8); ein Neuladen nähme ihn mitten in der Suche.
  useWorkHold(hasQuery);
  const view = state.kind === 'ready' ? viewOf(state, search, filters) : null;
  const outcome = state.kind === 'ready' ? state.outcome : null;
  const failureSpeaks = outcome?.kind !== 'failed' || pageSpeaks(outcome.stamp, changes);
  const announcer = useDayAnnouncer({ state, view, search, hasQuery, timezone, failureSpeaks });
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
      <div className="day__content" inert={sheet.selected !== null}>
        <DayHead state={state} titleRef={titleRef} onReload={reloadByHand} />
        {printView === undefined ? null : (
          <PrintStatusNotes
            status={printStatus}
            unknownSince={printView.unknownSince}
            timezone={timezone}
            onOpen={sheet.open}
            fallbackFocusRef={titleRef}
          />
        )}
        {isOffline(connection) ? (
          <div className="notes">
            <OutageNote
              connection={connection}
              noticeOf={(status) => pageOutageNoticeOf(status, shownAt, !inAccess)}
            />
          </div>
        ) : null}
        {showsLoading ? <LoadingState /> : null}
        {state.kind === 'failed' && failure !== null ? (
          <div
            onFocus={() => {
              focusInFailureRef.current = true;
            }}
            onBlur={(event) => {
              if (event.relatedTarget !== null) focusInFailureRef.current = false;
            }}
          >
            <LoadFailure
              failure={failure}
              headingRef={errorHeadingRef}
              onRetry={() => reload(false)}
            />
          </div>
        ) : null}
        {state.kind === 'ready' && view !== null ? (
          <>
            {state.reloadFailure !== null && !isOffline(connection) ? (
              <ReloadFailedNote title={staleText(state, state.reloadFailure, timezone)} />
            ) : null}
            {/* Mit Suche fasst „Liste gekürzt — Suche unvollständig“ die Kürzung zusammen. */}
            <DayNotes
              truncated={state.list.truncated && !hasQuery}
              incompleteCount={state.list.incomplete.length}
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
              incompleteHits={view.hits.incomplete}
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
          connection={connection}
          reprintApi={reprintApi}
          reprintKeys={reprintKeys}
          printingApi={printingApi}
          printStatus={sheetPrintStatus}
          changedBonApi={changedBonApi}
          onNoticeSettled={reloadAfterOutage}
        />
      ) : null}
      <p className="visually-hidden" role="status">
        {announcer.announcement}
      </p>
    </>
  );
}
