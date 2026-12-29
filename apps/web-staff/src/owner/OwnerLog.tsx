import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { OwnerLogArea, OwnerLogCursor, OwnerLogEntry } from '@fluvo/schemas';
import { OWNER_LOG_AREA } from '@fluvo/schemas';
import type { OwnerLogApi, OwnerLogRequest } from '../api/owner-log';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';
import {
  BackIcon,
  BookIcon,
  CalendarIcon,
  ChevronIcon,
  ClockIcon,
  ListIcon,
  OfflineIcon,
  PhoneIcon,
  ShieldIcon,
  TickIcon,
  UsersIcon,
} from '../icons';
import { withoutReload } from '../link-click';
import { formatBusinessDay, formatClock } from '../orders/format';
import { pathForOwnerOrder, pathForOwnerView } from '../view-url';
import { useBlockedNotice } from './blocked-notice';
import { pushSaid, type Said } from './said';
import { BlockedNoticeArea } from './BlockedNoticeArea';
import {
  orderFocusKey,
  ownerLogDay,
  ownerLogOrderId,
  ownerLogText,
  ownerLogWho,
} from './owner-log-text';
import './owner.css';
import './owner-log.css';
import { LoadOutageNote } from './LoadOutageNote';

const LOAD_SUBJECT = { name: 'Das Protokoll', plural: false, pronoun: 'Es' } as const;

// Protokoll des Inhabers (Prototyp inhaber-protokoll, FA-12, FA-18, FA-13, FA-23): wer wann was an Karte, Zeiten,
// Zonen und Personen geändert hat, vor allem die Annahme mit ihren Betriebsrechten, und was an Bestellungen geschah
// (Storno, Änderung, nicht abgeholt, Preis von Hand), dazu alles, was der Betreiber im Betrieb getan hat (ADR 0075
// Punkt 4). Nur lesen; eine Bestell-Zeile öffnet die Bestellung zum Lesen.
// Ältere Änderungen kommen seitenweise über „Mehr laden“.

// Gewählter Bereich der Seite; der Rahmen merkt ihn sich für den Weg zurück aus einer Bestellung. „Betreiber“ geht quer
// über die Bereiche: alles, was er getan hat, samt Beginn und Ende seiner Zugriffe.
export type OwnerLogAreaChoice = 'all' | 'operator' | Exclude<OwnerLogArea, 'operator_access'>;
type AreaChoice = OwnerLogAreaChoice;

const AREAS: readonly { readonly id: AreaChoice; readonly label: string }[] = [
  { id: 'all', label: 'Alles' },
  { id: 'orders', label: 'Bestellungen' },
  { id: 'menu', label: 'Speisekarte' },
  { id: 'hours_zones', label: 'Zeiten und Zonen' },
  { id: 'ki_stop', label: 'KI und Stopp' },
  { id: 'business_day', label: 'Tagesabschluss' },
  { id: 'people', label: 'Personen und Geräte' },
  { id: 'operator', label: 'Betreiber' },
];

function filterOf(choice: AreaChoice): Pick<OwnerLogRequest, 'area' | 'actor'> {
  if (choice === 'all') return {};
  return choice === 'operator' ? { actor: 'operator' } : { area: choice };
}

const AREA_ICON: Readonly<Record<OwnerLogArea, ReactNode>> = {
  orders: <ListIcon />,
  menu: <BookIcon />,
  hours_zones: <ClockIcon />,
  ki_stop: <PhoneIcon />,
  business_day: <CalendarIcon />,
  people: <UsersIcon />,
  operator_access: <ShieldIcon />,
};

const OFFLINE_WHY = 'Keine Verbindung: Älteres lädt erst wieder mit Verbindung.';
const DEGRADED_WHY = 'Server gestört: Älteres lädt erst wieder, wenn der Server antwortet.';

export interface OwnerLogProps {
  readonly api: OwnerLogApi;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  // Uhr für „Stand von“; hereingereicht, damit Tests nicht an der Uhrzeit hängen.
  readonly now?: () => Date;
  readonly onSessionExpired: () => void;
  // Gesetzt: oben steht der Weg zurück zur Übersicht des Bereichs.
  readonly onShowOverview?: () => void;
  // Öffnet eine Bestellung zum Lesen; ohne sie bleiben auch Bestell-Zeilen reine Zeilen.
  readonly onShowOrder?: (orderId: string) => void;
  // Bereich beim Öffnen (Standard: alles); jede Wahl geht an `onAreaChange`.
  readonly initialArea?: AreaChoice;
  readonly onAreaChange?: (area: AreaChoice) => void;
  // Zurück aus dieser Bestellung: Der Fokus geht auf ihre Zeile, fehlt sie, auf die Überschrift der Liste.
  readonly returnToOrderId?: string | null;
  // Der Rückweg ist verbraucht (nach dem ersten Abruf, auch wenn er scheiterte); danach springt der Fokus nie mehr.
  readonly onReturnFocusDone?: () => void;
}

type LogState =
  | { readonly kind: 'loading'; readonly area: AreaChoice }
  | { readonly kind: 'failed'; readonly area: AreaChoice }
  | {
      readonly kind: 'ready';
      readonly area: AreaChoice;
      readonly entries: readonly OwnerLogEntry[];
      readonly next: OwnerLogCursor | null;
      readonly loadedAt: Date;
    };

interface Day {
  readonly day: string;
  readonly entries: readonly OwnerLogEntry[];
}

// Die Liste kommt neueste zuerst; aufeinanderfolgende Einträge desselben Tags gehören zusammen.
function byDay(entries: readonly OwnerLogEntry[], timezone: string): Day[] {
  const days: { day: string; entries: OwnerLogEntry[] }[] = [];
  for (const entry of entries) {
    const day = ownerLogDay(entry.at, timezone);
    const last = days.at(-1);
    if (last?.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return days;
}

// Zahl zuerst, dann der Bereich, wie die Ansage der Suche auf „Heute“.
function areaCountText(count: number, choice: AreaChoice): string {
  const label = AREAS.find((a) => a.id === choice)?.label ?? '';
  return `${count === 1 ? '1 Änderung' : `${count} Änderungen`}. Bereich ${label}.`;
}

function loadedText(count: number): string {
  return count === 1 ? '1 ältere Änderung geladen.' : `${count} ältere Änderungen geladen.`;
}

// „Mehr laden“: gesperrt antippbar; den Grund sagt die Seite an, die Meldung unten zeigt ihn.
function MoreButton({
  blockedReason,
  busy,
  onPress,
}: {
  readonly blockedReason: string | null;
  readonly busy: boolean;
  readonly onPress: () => void;
}) {
  const notice = useBlockedNotice();
  return (
    <div>
      <button
        type="button"
        className="btn"
        aria-disabled={blockedReason !== null || busy ? true : undefined}
        onClick={() => {
          if (blockedReason !== null) notice(blockedReason);
          onPress();
        }}
      >
        Mehr laden
        {blockedReason === null ? null : (
          <span className="visually-hidden">. Gesperrt. {blockedReason}</span>
        )}
      </button>
    </div>
  );
}

export function OwnerLog(props: OwnerLogProps) {
  return (
    <BlockedNoticeArea>
      <OwnerLogPage {...props} />
    </BlockedNoticeArea>
  );
}

function OwnerLogPage({
  api,
  connection,
  timezone,
  now = () => new Date(),
  onSessionExpired,
  onShowOverview,
  onShowOrder,
  initialArea = 'all',
  onAreaChange,
  returnToOrderId = null,
  onReturnFocusDone,
}: OwnerLogProps) {
  const ids = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const [area, setArea] = useState<AreaChoice>(initialArea);
  const [state, setState] = useState<LogState>({ kind: 'loading', area: initialArea });
  const rootRef = useRef<HTMLDivElement>(null);
  // Einmal nach dem ersten Stand: zurück auf die Zeile der Bestellung, aus der man kam.
  const returnFocusRef = useRef(returnToOrderId);
  const [moreBusy, setMoreBusy] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const retryFocusRef = useRef(false);
  // Gesetzt nach einem Bereichswechsel: Das Ergebnis wird angesagt, beim Öffnen nicht.
  const announceRef = useRef(false);
  // Gesetzt, wenn „Mehr laden“ mit der letzten Seite verschwindet: Der Fokus geht auf die Überschrift der Liste.
  const moreGoneFocusRef = useRef(false);
  const loadSeqRef = useRef(0);
  const nowRef = useRef(now);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    nowRef.current = now;
    onSessionExpiredRef.current = onSessionExpired;
  });
  const { backCount } = useOutageChanges(connection);

  // Die erste Seite eines Bereichs. Der neueste Abruf gewinnt; scheitert er, bleibt ein Stand nur stehen, wenn er
  // zum selben Bereich gehört — sonst zeigte die Liste einen anderen Bereich, als gewählt ist.
  const load = useCallback(
    async (choice: AreaChoice) => {
      loadSeqRef.current += 1;
      const seq = loadSeqRef.current;
      const result = await api.readLog(filterOf(choice));
      if (seq !== loadSeqRef.current) return;
      if (result.status === 'ok') {
        if (announceRef.current) {
          announceRef.current = false;
          pushSaid(setSaid, areaCountText(result.page.entries.length, choice));
        }
        setState({
          kind: 'ready',
          area: choice,
          entries: result.page.entries,
          next: result.page.next,
          loadedAt: nowRef.current(),
        });
      } else if (result.status === 'session_expired') {
        onSessionExpiredRef.current();
      } else {
        setState((current) =>
          current.kind === 'ready' && current.area === choice
            ? current
            : { kind: 'failed', area: choice },
        );
      }
    },
    [api],
  );

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Beim Öffnen, bei jedem Bereich und bei jeder Rückkehr nach online: Der Stand kann veraltet sein.
  useEffect(() => {
    void load(area);
  }, [area, backCount, load]);

  useEffect(() => {
    if (state.kind !== 'ready' || !(retryFocusRef.current || moreGoneFocusRef.current)) return;
    retryFocusRef.current = false;
    moreGoneFocusRef.current = false;
    listHeadingRef.current?.focus();
  }, [state]);

  const onReturnFocusDoneRef = useRef(onReturnFocusDone);
  useEffect(() => {
    onReturnFocusDoneRef.current = onReturnFocusDone;
  });

  useEffect(() => {
    const orderId = returnFocusRef.current;
    if (state.kind === 'loading' || orderId === null) return;
    returnFocusRef.current = null;
    onReturnFocusDoneRef.current?.();
    // Gescheitert: Der Fokus bleibt, wo er ist; ein späterer Abruf springt nicht ungefragt auf die Zeile.
    if (state.kind === 'failed') return;
    const row = rootRef.current?.querySelector<HTMLElement>(
      `[data-focus-key="${CSS.escape(orderFocusKey(orderId))}"]`,
    );
    if (row === null || row === undefined) listHeadingRef.current?.focus();
    else row.focus();
  }, [state]);

  const offline = isOffline(connection);
  const blockedReason =
    connection === 'offline' ? OFFLINE_WHY : connection === 'degraded' ? DEGRADED_WHY : null;

  const loadMore = async () => {
    if (state.kind !== 'ready' || state.next === null) return;
    // Auch während des Ladens: Ist die Verbindung weg, hört der Inhaber, warum nichts geschieht.
    if (blockedReason !== null) {
      pushSaid(setSaid, blockedReason);
      return;
    }
    if (moreBusy) return;
    const seq = loadSeqRef.current;
    const shown = state;
    const before = state.next;
    setMoreBusy(true);
    const result = await api.readLog({ ...filterOf(shown.area), before });
    setMoreBusy(false);
    // Inzwischen anderer Bereich oder neu geladen: Dieses Ergebnis gehört nicht mehr dazu.
    if (seq !== loadSeqRef.current) return;
    if (result.status === 'ok') {
      moreGoneFocusRef.current = result.page.next === null;
      setState({
        ...shown,
        entries: [...shown.entries, ...result.page.entries],
        next: result.page.next,
      });
      pushSaid(setSaid, loadedText(result.page.entries.length));
    } else if (result.status === 'session_expired') {
      onSessionExpiredRef.current();
    } else {
      pushSaid(setSaid, 'Ältere Änderungen laden gerade nicht. Bitte noch einmal versuchen.');
    }
  };

  const chooseArea = (choice: AreaChoice) => {
    if (choice === area) return;
    setSaid(null);
    announceRef.current = true;
    setArea(choice);
    onAreaChange?.(choice);
  };

  const listId = `${ids}-log`;
  const ready = state.kind === 'ready' && state.area === area ? state : null;
  const failed = state.kind === 'failed' && state.area === area;

  const row = (entry: OwnerLogEntry) => {
    const content = (
      <>
        <span className="setrow__ic">{AREA_ICON[OWNER_LOG_AREA[entry.change.type]]}</span>
        <div className="setrow__main">
          <b>{ownerLogText(entry.change)}</b>
          <span>
            {formatClock(entry.at, timezone)} · {ownerLogWho(entry.actor)}
            {entry.warning_confirmed ? ' · mit Warnung' : ''}
          </span>
        </div>
      </>
    );
    const orderId = ownerLogOrderId(entry.change);
    if (orderId === null || onShowOrder === undefined) {
      return (
        <li key={entry.id} className="setrow setrow--icon">
          {content}
        </li>
      );
    }
    // Die ganze Zeile ist der Link, wie die Kacheln der Übersicht.
    return (
      <li key={entry.id}>
        <a
          className="setrow setrow--icon setrow--link"
          href={pathForOwnerOrder(orderId)}
          data-focus-key={orderFocusKey(orderId)}
          onClick={withoutReload(() => onShowOrder(orderId))}
        >
          {content}
          <ChevronIcon className="icon" />
        </a>
      </li>
    );
  };

  return (
    <div className="owner-page owner-log" ref={rootRef}>
      <main className="page">
        <div className="page__title">
          {onShowOverview === undefined ? null : (
            <a
              className="btn page__back"
              href={pathForOwnerView('overview')}
              onClick={withoutReload(onShowOverview)}
            >
              <BackIcon />
              Übersicht
            </a>
          )}
          <h1 ref={headingRef} tabIndex={-1}>
            Protokoll
          </h1>
        </div>
        {offline && ready !== null ? (
          <div className="note note--error" role="status">
            <OfflineIcon />
            <div>
              <b>{connection === 'offline' ? 'Keine Verbindung' : 'Server gestört'}</b>
              <span>
                Angezeigt ist der Stand von {formatClock(ready.loadedAt.toISOString(), timezone)}.
              </span>
            </div>
          </div>
        ) : null}
        <section className="panel" aria-labelledby={listId}>
          <div className="panel__head">
            <h2 id={listId} ref={listHeadingRef} tabIndex={-1}>
              Änderungen
            </h2>
          </div>
          <div className="chips" role="group" aria-label="Bereich wählen">
            {AREAS.map((choice) => {
              const on = choice.id === area;
              return (
                <button
                  key={choice.id}
                  type="button"
                  className="btn"
                  aria-pressed={on}
                  onClick={() => chooseArea(choice.id)}
                >
                  {on ? <TickIcon /> : null}
                  {choice.label}
                </button>
              );
            })}
          </div>
          {ready === null && !failed ? (
            <p className="panel__hint" role="status">
              Einen Moment…
            </p>
          ) : null}
          {failed ? (
            offline ? (
              <LoadOutageNote subject={LOAD_SUBJECT} connection={connection} />
            ) : (
              <>
                <p role="status">Das Protokoll lädt gerade nicht.</p>
                <div>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => {
                      retryFocusRef.current = true;
                      void load(area);
                    }}
                  >
                    Erneut versuchen
                  </button>
                </div>
              </>
            )
          ) : null}
          {ready !== null && ready.entries.length === 0 ? (
            <p className="panel__hint" role="status">
              {area === 'all' ? 'Noch nichts geändert.' : 'In diesem Bereich steht nichts.'}
            </p>
          ) : null}
          {ready === null
            ? null
            : byDay(ready.entries, timezone).map((day) => (
                <div key={day.day} className="owner-log__day">
                  <h3>{formatBusinessDay(day.day)}</h3>
                  <ul className="setrows setrows--cols">{day.entries.map(row)}</ul>
                </div>
              ))}
          {ready !== null && ready.next !== null ? (
            <MoreButton
              blockedReason={blockedReason}
              busy={moreBusy}
              onPress={() => void loadMore()}
            />
          ) : null}
          <p className="visually-hidden" role="status">
            {said === null ? null : <span key={said.id}>{said.text}</span>}
          </p>
        </section>
      </main>
    </div>
  );
}
