import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { DayOrderListItem, DayOrdersResponse } from '@fluvo/schemas';
import type { DayOrdersApi } from '../api/orders';
import { NoteIcon } from '../icons';
import { formatBusinessDay, formatClock } from '../orders/format';
import { LoadFailure, LoadingState, type LoadFailureKind } from '../orders/OverviewNotes';
import { countWords } from './count-words';
import { DayFilterBar, activeFilterLabels } from './DayFilterBar';
import { applyFilters, countByFilter, type DayFilters } from './day-filters';
import { DayNotes } from './DayNotes';
import { TodayTable } from './TodayTable';
import { useDayOrders, type DayViewState } from './use-day-orders';

// Seite „Heute“ (Prototyp annahme-heute): alle Bestellungen des Geschäftstags, auch erledigte, mit
// Anzahlen als Filter und der Bestellart. Bearbeitet wird in der Übersicht; hier wird nur gezeigt. Keine
// Tagessumme für die Annahme (ADR 0033): Beträge stehen nur je Zeile. Der Kopf nennt den Geschäftstag
// der Antwort, nicht den der Sitzung — eine Sitzung über die Tagesgrenze sieht so, wozu die Liste gehört.
// Die Hauptüberschrift steht in jedem Zustand, damit die Hülle den Fokus nach einem Wechsel dorthin
// setzen kann. Eine Live-Region sagt Filterwechsel und das Ergebnis von „Neu laden“ an.

export interface TodayViewProps {
  readonly api: DayOrdersApi;
  readonly timezone: string;
  readonly onSessionExpired: () => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  // Uhr für „Stand von“ (hereingereicht, damit testbar).
  readonly now?: () => Date;
}

const ALL: DayFilters = { status: 'all', type: 'all' };

const RELOAD_FAILURE_TITLE: Readonly<Record<LoadFailureKind, string>> = {
  network: 'Keine Verbindung',
  timeout: 'Das hat zu lange gedauert',
  error: 'Neu laden fehlgeschlagen',
};

type ReadyState = Extract<DayViewState, { kind: 'ready' }>;

// „Stand von“ nennt die Uhrzeit des Geräts beim letzten erfolgreichen Laden: die Tagesliste trägt keinen
// Zeitstempel des Servers. Der Kopf zeigt dagegen die Serverzeit beim Laden der Sitzung — die beiden
// Uhrzeiten können bewusst voneinander abweichen.
function staleText(state: ReadyState, failure: LoadFailureKind, timezone: string): string {
  const at = formatClock(state.loadedAt.toISOString(), timezone);
  return `${RELOAD_FAILURE_TITLE[failure]} — Stand von ${at}`;
}

// Ergebnis von „Neu laden“ als ein Satz; nur Anzahl und Nummern, keine Personendaten.
function outcomeText(state: ReadyState, filters: DayFilters, timezone: string): string {
  if (state.reloadFailure !== null) return staleText(state, state.reloadFailure, timezone);
  const shown = applyFilters(state.list.orders, filters).length;
  const parts = [`Liste aktualisiert, ${countWords(shown)}.`];
  if (state.list.truncated) parts.push('Liste gekürzt.');
  for (const item of state.list.incomplete) {
    parts.push(`Bitte ansehen: Bestellung ${item.order_number}.`);
  }
  return parts.join(' ');
}

interface FilterAnnouncement {
  readonly text: string;
  readonly id: number;
}

export function TodayView({ api, timezone, onSessionExpired, headingRef, now }: TodayViewProps) {
  const { state, reload } = useDayOrders(api, onSessionExpired, now);
  const [filters, setFilters] = useState<DayFilters>(ALL);
  const [filterAnnouncement, setFilterAnnouncement] = useState<FilterAnnouncement | null>(null);
  // Was zuletzt angesagt wird: der Filterwechsel oder das Ergebnis des angestoßenen Neuladens.
  const [announceSource, setAnnounceSource] = useState<'filter' | 'reload' | null>(null);
  const errorHeadingRef = useRef<HTMLHeadingElement>(null);
  const ownHeadingRef = useRef<HTMLHeadingElement>(null);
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

  const changeFilters = (list: DayOrdersResponse, next: DayFilters) => {
    setFilters(next);
    setAnnounceSource('filter');
    setFilterAnnouncement((prev) => ({
      text: countWords(applyFilters(list.orders, next).length),
      id: (prev?.id ?? 0) + 1,
    }));
  };

  const reloadByHand = () => {
    setAnnounceSource('reload');
    reload(true);
  };

  let announcement: ReactNode = null;
  if (announceSource === 'filter' && filterAnnouncement !== null) {
    announcement = <span key={`f${filterAnnouncement.id}`}>{filterAnnouncement.text}</span>;
  } else if (
    announceSource === 'reload' &&
    state.kind === 'ready' &&
    // Während ein Neuladen läuft, gehört das alte Ergebnis nicht in die Region; sonst sagt sie es beim
    // erneuten Einhängen sofort noch einmal an.
    !state.reloading &&
    state.outcome?.announce === true
  ) {
    announcement = (
      <span key={`r${state.outcome.id}`}>{outcomeText(state, filters, timezone)}</span>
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
      {state.kind === 'ready' ? (
        <DayContent
          state={state}
          timezone={timezone}
          filters={filters}
          onFilters={(next) => changeFilters(state.list, next)}
        />
      ) : null}
      <p className="visually-hidden" role="status">
        {announcement}
      </p>
    </>
  );
}

function DayBody({
  list,
  shown,
  timezone,
  filters,
}: {
  readonly list: DayOrdersResponse;
  readonly shown: readonly DayOrderListItem[];
  readonly timezone: string;
  readonly filters: DayFilters;
}) {
  if (list.orders.length === 0 && list.incomplete.length === 0) {
    return (
      <p className="day__none">
        Noch keine Bestellung heute. Sobald die erste kommt, steht sie hier, auch nachdem sie
        geliefert oder abgeholt ist.
      </p>
    );
  }
  // Es gibt Bestellungen, aber nur unvollständige: die stehen oben als „Bitte ansehen“.
  if (list.orders.length === 0) {
    return <p className="day__none">Keine vollständige Bestellung in der Liste.</p>;
  }
  if (shown.length === 0) return <p className="day__none">Keine Bestellung mit diesem Filter.</p>;
  return (
    <TodayTable
      orders={shown}
      timezone={timezone}
      businessDate={list.business_date}
      activeFilters={activeFilterLabels(filters)}
    />
  );
}

function DayContent({
  state,
  timezone,
  filters,
  onFilters,
}: {
  readonly state: ReadyState;
  readonly timezone: string;
  readonly filters: DayFilters;
  readonly onFilters: (next: DayFilters) => void;
}) {
  const { list } = state;
  // Die Anzahlen folgen der gewählten Bestellart, nicht dem gewählten Stand.
  const counts = countByFilter(applyFilters(list.orders, { status: 'all', type: filters.type }));
  return (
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
      <DayNotes truncated={list.truncated} incomplete={list.incomplete} />
      <DayFilterBar
        counts={counts}
        status={filters.status}
        type={filters.type}
        onStatus={(status) => onFilters({ ...filters, status })}
        onType={(type) => onFilters({ ...filters, type })}
      />
      <DayBody
        list={list}
        shown={applyFilters(list.orders, filters)}
        timezone={timezone}
        filters={filters}
      />
    </>
  );
}
