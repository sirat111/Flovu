import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { DaySummaryResponse, OrderingMenu, OwnerLogEntry } from '@fluvo/schemas';
import type { GetMenuResult } from '../api/new-order';
import type { OwnerDayApi } from '../api/owner-day';
import type { OwnerLogApi } from '../api/owner-log';
import type { OwnerStaffApi } from '../api/owner-staff';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';
import {
  BookIcon,
  CalendarIcon,
  ChevronIcon,
  ClockIcon,
  LogIcon,
  ShieldIcon,
  NoteIcon,
  OfflineIcon,
  PhoneIcon,
  PinIcon,
  TagIcon,
  UsersIcon,
} from '../icons';
import { withoutReload } from '../link-click';
import { formatBusinessDay, formatCents, formatClock } from '../orders/format';
import { pathForOwnerOrder, pathForOwnerView, type OwnerView } from '../view-url';
import { openingNowText } from './opening-now';
import { IncompleteOrdersNotes } from './IncompleteOrdersNotes';
import {
  orderFocusKey,
  ownerLogDay,
  ownerLogOrderId,
  ownerLogText,
  ownerLogWho,
} from './owner-log-text';
import { UnclosedEarlierNote } from './UnclosedEarlierNote';
import { BlockedNoticeArea } from './BlockedNoticeArea';
import { useWriteLock } from '../operator/write-lock';
import { focusAfterReview, useIncompleteReview } from './use-incomplete-review';

// Übersicht des Inhaberbereichs (Prototyp inhaber-uebersicht), Handy zuerst: Läuft der Betrieb, wie läuft der Tag,
// wo stelle ich etwas ein. Die eine große Sache ist der Stand des Betriebs, heute nur aus den Öffnungszeiten (der
// Annahmestopp hat noch kein Backend, den Zustand der KI zeigt ihre eigene Seite). Die Tageszahlen sind Anzahlen und
// die Summe laut Bons, die der Server rechnet; fluvo kassiert nicht (ADR 0033), deshalb der Hinweis darunter. Es steht
// nur da, was der Server kennt.

export interface OwnerOverviewProps {
  readonly dayApi: OwnerDayApi;
  readonly menuApi: { getMenu(): Promise<GetMenuResult> };
  readonly staffApi: Pick<OwnerStaffApi, 'listPeople' | 'listDevices'>;
  readonly logApi: OwnerLogApi;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  // Uhr für „Stand von“ und „heute/morgen“; hereingereicht, damit Tests nicht an der Uhrzeit hängen.
  readonly now?: () => Date;
  readonly onShowMenu: () => void;
  // `null`: heute; sonst ein nicht abgeschlossener Vortag.
  readonly onShowClosing: (day: string | null) => void;
  readonly onShowOffers: () => void;
  readonly onShowZones: () => void;
  readonly onShowHours: () => void;
  readonly onShowStaff: () => void;
  readonly onShowLog: () => void;
  readonly onShowCustomers: () => void;
  readonly onShowAi: () => void;
  // Öffnet eine Bestellung aus „Was die Annahme geändert hat“ zum Lesen.
  readonly onShowOrder: (orderId: string) => void;
  // Zurück aus dieser Bestellung: Der Fokus geht auf ihre Zeile im Abschnitt der Annahme, einmal.
  readonly returnToOrderId?: string | null;
  readonly onReturnFocusDone?: () => void;
  readonly onSessionExpired: () => void;
}

type DayState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | {
      readonly kind: 'ready';
      readonly summary: DaySummaryResponse;
      readonly loadedAt: Date;
      // Das letzte Neuladen ist gescheitert; der Stand ist der von `loadedAt`.
      readonly reloadFailed: boolean;
    };

const WAVE = (
  <svg className="wave" viewBox="52 77 104 30" aria-hidden="true" focusable="false">
    <path d="M60 92 Q82 70 104 92 T148 92" fill="none" strokeWidth="6" strokeLinecap="round" />
    <circle cx="60" cy="92" r="6" />
    <circle cx="104" cy="92" r="6" />
    <circle cx="148" cy="92" r="6" />
  </svg>
);

// Wenige Zeilen: Die ganze Liste steht im Protokoll.
const ANNAHME_CHANGES_LIMIT = 3;

// Kachel, die zu einer Seite des Bereichs führt; ein gewöhnlicher Klick wechselt ohne Neuladen.
function LinkTile({
  view,
  icon,
  title,
  sub,
  onShow,
}: {
  readonly view: OwnerView;
  readonly icon: ReactNode;
  readonly title: string;
  readonly sub: string;
  readonly onShow: () => void;
}) {
  return (
    <a className="tile" href={pathForOwnerView(view)} onClick={withoutReload(onShow)}>
      {icon}
      <span className="tile__text">
        <b>{title}</b>
        <span>{sub}</span>
      </span>
      <ChevronIcon className="icon" />
    </a>
  );
}

// Nur wer aktiv ist bzw. was nicht gesperrt ist; Namen stehen hier nie.
function staffSummary(counts: StaffCounts): string {
  const people = counts.people === 1 ? '1 Person' : `${counts.people} Personen`;
  const devices = counts.devices === 1 ? '1 Gerät' : `${counts.devices} Geräte`;
  return `${people} · ${devices}`;
}

interface StaffCounts {
  readonly people: number;
  readonly devices: number;
}

// `null`: Eine der Listen kam nicht, die Kachel bleibt beim allgemeinen Text.
async function readStaffCounts(
  api: Pick<OwnerStaffApi, 'listPeople' | 'listDevices'>,
): Promise<StaffCounts | 'session_expired' | null> {
  const [people, devices] = await Promise.all([api.listPeople(), api.listDevices()]);
  if (people.status === 'session_expired' || devices.status === 'session_expired') {
    return 'session_expired';
  }
  if (people.status !== 'ok' || devices.status !== 'ok') return null;
  return {
    people: people.people.filter((p) => p.active).length,
    devices: devices.devices.filter((d) => d.revoked_at === null).length,
  };
}

// Uhrzeit, an einem anderen Tag mit dem Tag davor.
function changeWhen(entry: OwnerLogEntry, timezone: string, today: string): string {
  const clock = formatClock(entry.at, timezone);
  const day = ownerLogDay(entry.at, timezone);
  return day === today ? clock : `${formatBusinessDay(day)} · ${clock}`;
}

// Der angezeigte Stand ist nicht frisch: ohne Verbindung oder weil das letzte Neuladen gescheitert ist.
function StaleStandNote({
  connection,
  loadedAt,
  reloadFailed,
  timezone,
}: {
  readonly connection: ConnectionStatus;
  readonly loadedAt: Date;
  readonly reloadFailed: boolean;
  readonly timezone: string;
}) {
  const stand = `Angezeigt ist der Stand von ${formatClock(loadedAt.toISOString(), timezone)}.`;
  if (isOffline(connection)) {
    return (
      <div className="note note--error" role="status">
        <OfflineIcon />
        <div>
          <b>{connection === 'offline' ? 'Keine Verbindung' : 'Server gestört'}</b>
          <span>{stand}</span>
        </div>
      </div>
    );
  }
  return reloadFailed ? (
    <div className="note note--warning" role="status">
      <NoteIcon />
      <div>
        <b>Neu laden hat nicht geklappt</b>
        <span>{stand}</span>
      </div>
    </div>
  ) : null;
}

function menuSummary(menu: OrderingMenu): string {
  const items = menu.categories.flatMap((category) => category.items);
  const off = items.filter((item) => !item.available).length;
  return `${items.length} Artikel · ${off} momentan aus`;
}

function OwnerOverviewPage({
  dayApi,
  menuApi,
  staffApi,
  logApi,
  connection,
  timezone,
  now = () => new Date(),
  onShowMenu,
  onShowClosing,
  onShowOffers,
  onShowZones,
  onShowHours,
  onShowStaff,
  onShowLog,
  onShowCustomers,
  onShowAi,
  onShowOrder,
  returnToOrderId = null,
  onReturnFocusDone,
  onSessionExpired,
}: OwnerOverviewProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const todayHeadingRef = useRef<HTMLHeadingElement>(null);
  // Nach „Erneut versuchen“ verschwindet der Knopf; der Fokus geht auf die Überschrift des Abschnitts.
  const retryFocusRef = useRef(false);
  const ids = useId();
  const [day, setDay] = useState<DayState>({ kind: 'loading' });
  const [menu, setMenu] = useState<OrderingMenu | null>(null);
  const loadSeqRef = useRef(0);
  const nowRef = useRef(now);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    nowRef.current = now;
    onSessionExpiredRef.current = onSessionExpired;
  });
  const { backCount } = useOutageChanges(connection);
  // Rückkehr in den Tab und „Neu laden“: Der Stand kann veraltet sein, etwa eine inzwischen unvollständig gespeicherte
  // Bestellung.
  const [reloadCount, setReloadCount] = useState(0);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') setReloadCount((count) => count + 1);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Der neueste Abruf gewinnt; ein Fehler lässt den letzten Stand stehen.
  const loadDay = useCallback(async () => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const result = await dayApi.getDaySummary();
    if (seq !== loadSeqRef.current) return;
    if (result.status === 'ok') {
      setDay({
        kind: 'ready',
        summary: result.summary,
        loadedAt: nowRef.current(),
        reloadFailed: false,
      });
    } else if (result.status === 'session_expired') {
      onSessionExpiredRef.current();
    } else {
      setDay((current) =>
        current.kind === 'ready' ? { ...current, reloadFailed: true } : { kind: 'failed' },
      );
    }
  }, [dayApi]);

  // Nur für die Zeile unter „Speisekarte“: Scheitert sie, steht dort ein allgemeiner Text. Der neueste Abruf gewinnt.
  const menuSeqRef = useRef(0);
  const loadMenu = useCallback(async () => {
    menuSeqRef.current += 1;
    const seq = menuSeqRef.current;
    const result = await menuApi.getMenu();
    if (seq !== menuSeqRef.current) return;
    if (result.status === 'session_expired') onSessionExpiredRef.current();
    setMenu((current) => (result.status === 'ok' ? result.menu : current));
  }, [menuApi]);

  const review = useIncompleteReview({
    dayApi,
    reload: loadDay,
    onSessionExpired: () => onSessionExpiredRef.current(),
    onSettled: (key) => focusAfterReview(rootRef.current, headingRef.current, key),
  });

  // Nur für die Zeile unter „Mitarbeiter und Geräte“; scheitert es, steht dort ein allgemeiner Text.
  const [staff, setStaff] = useState<StaffCounts | null>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (day.kind !== 'ready' || !retryFocusRef.current) return;
    retryFocusRef.current = false;
    todayHeadingRef.current?.focus();
  }, [day]);

  // Beim Öffnen, bei jeder Rückkehr nach online und in den Tab: Der Stand kann veraltet sein.
  useEffect(() => {
    void loadMenu();
    void loadDay();
  }, [backCount, reloadCount, loadDay, loadMenu]);

  // Ebenso, aber ein späterer Abruf ersetzt einen früheren.
  useEffect(() => {
    let current = true;
    void readStaffCounts(staffApi).then((counts) => {
      if (!current) return;
      if (counts === 'session_expired') onSessionExpiredRef.current();
      else if (counts !== null) setStaff(counts);
    });
    return () => {
      current = false;
    };
  }, [backCount, reloadCount, staffApi]);

  // Was die Annahme zuletzt geändert hat. Scheitert es, fehlt der Abschnitt; das Protokoll bleibt über die Kachel.
  const [changes, setChanges] = useState<readonly OwnerLogEntry[]>([]);
  // Zählt die beendeten Abrufe des Abschnitts; der erste verbraucht den Rückweg aus einer Bestellung.
  const [changesRead, setChangesRead] = useState(0);
  useEffect(() => {
    let current = true;
    void logApi.readLog({ role: 'annahme', limit: ANNAHME_CHANGES_LIMIT }).then((result) => {
      if (!current) return;
      if (result.status === 'session_expired') onSessionExpiredRef.current();
      else if (result.status === 'ok') setChanges(result.page.entries);
      setChangesRead((count) => count + 1);
    });
    return () => {
      current = false;
    };
  }, [backCount, reloadCount, logApi]);

  const rootRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef(returnToOrderId);
  const onReturnFocusDoneRef = useRef(onReturnFocusDone);
  useEffect(() => {
    onReturnFocusDoneRef.current = onReturnFocusDone;
  });
  // Einmal nach dem ersten Abruf: auf die Zeile der Bestellung, aus der man kam; fehlt sie, bleibt der Fokus.
  useEffect(() => {
    const orderId = returnFocusRef.current;
    if (changesRead === 0 || orderId === null) return;
    returnFocusRef.current = null;
    onReturnFocusDoneRef.current?.();
    rootRef.current
      ?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(orderFocusKey(orderId))}"]`)
      ?.focus();
  }, [changesRead]);

  const offline = isOffline(connection);
  const opening =
    day.kind === 'ready' ? openingNowText(day.summary.opening, timezone, now().getTime()) : null;
  const nowId = `${ids}-now`;
  const todayId = `${ids}-today`;
  const areasId = `${ids}-areas`;
  const changesId = `${ids}-changes`;
  const today = ownerLogDay(now().toISOString(), timezone);
  const unclosed = day.kind === 'ready' ? day.summary.unclosed_earlier : null;

  return (
    <div className="owner-page" ref={rootRef}>
      <main className="page">
        <div className="page__title">
          <h1 ref={headingRef} tabIndex={-1}>
            Übersicht
          </h1>
          <button
            type="button"
            className="btn page__reload"
            onClick={() => setReloadCount((count) => count + 1)}
          >
            Neu laden
          </button>
        </div>
        {opening === null ? null : (
          <section className="now now--calm" aria-labelledby={nowId}>
            {WAVE}
            <div className="now__what">
              <b id={nowId}>{opening.title}</b>
              <span>{opening.detail}</span>
            </div>
          </section>
        )}
        {day.kind === 'ready' ? (
          <StaleStandNote
            connection={connection}
            loadedAt={day.loadedAt}
            reloadFailed={day.reloadFailed}
            timezone={timezone}
          />
        ) : null}
        {unclosed === null ? null : (
          <UnclosedEarlierNote unclosed={unclosed} onShowDay={onShowClosing} />
        )}
        {day.kind === 'ready' ? (
          <IncompleteOrdersNotes
            incomplete={day.summary.incomplete}
            today={day.summary.business_date}
            review={review}
            onShowDay={onShowClosing}
          />
        ) : null}
        <div className="page__grid page__grid--home">
          <section className="panel owner-today" aria-labelledby={todayId}>
            <h2 id={todayId} ref={todayHeadingRef} tabIndex={-1}>
              {day.kind === 'ready'
                ? `Heute, ${formatBusinessDay(day.summary.business_date)}`
                : 'Heute'}
            </h2>
            {day.kind === 'loading' ? (
              <p className="panel__hint" role="status">
                Einen Moment…
              </p>
            ) : null}
            {day.kind === 'failed' ? (
              offline ? (
                <div className="note note--error" role="status">
                  <NoteIcon />
                  <div>
                    <span>
                      Die Tageszahlen laden ohne Verbindung nicht. Sie kommen, sobald wieder
                      Verbindung da ist.
                    </span>
                  </div>
                </div>
              ) : (
                <>
                  <p role="status">Die Tageszahlen laden gerade nicht.</p>
                  <div>
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={() => {
                        retryFocusRef.current = true;
                        void loadDay();
                      }}
                    >
                      Erneut versuchen
                    </button>
                  </div>
                </>
              )
            ) : null}
            {day.kind === 'ready' ? (
              day.summary.counts.orders === 0 ? (
                <p className="panel__hint">
                  Noch keine Bestellung heute. Neue Bestellungen erscheinen in der Annahme am
                  Tablet.
                </p>
              ) : (
                <>
                  <dl className="stats">
                    <div>
                      <dt>Bestellungen</dt>
                      <dd>{day.summary.counts.orders}</dd>
                    </div>
                    <div>
                      <dt>Noch offen</dt>
                      <dd>{day.summary.counts.open}</dd>
                    </div>
                    <div>
                      <dt>Storniert</dt>
                      <dd>{day.summary.counts.cancelled}</dd>
                    </div>
                    <div>
                      <dt>Nicht abgeholt</dt>
                      <dd>{day.summary.counts.ended_unpaid}</dd>
                    </div>
                  </dl>
                  <p className="sumline">
                    <span>Summe laut Bons, geliefert oder abgeholt</span>
                    <span className="visually-hidden">: </span>
                    <b>{formatCents(day.summary.completed_total_cents)}</b>
                  </p>
                  <p className="panel__hint">Summe der Bons, nicht das Geld in der Kasse.</p>
                </>
              )
            ) : null}
          </section>
          <section className="panel owner-areas" aria-labelledby={areasId}>
            <h2 id={areasId}>Einstellen</h2>
            <div className="tiles">
              <a
                className="tile"
                href={pathForOwnerView('closing')}
                onClick={withoutReload(() => onShowClosing(null))}
              >
                <CalendarIcon />
                <span className="tile__text">
                  <b>Tagesabschluss</b>
                  {unclosed === null ? (
                    <span>am Ende des Tages</span>
                  ) : (
                    <span className="is-warn">Vortag noch offen</span>
                  )}
                </span>
                <ChevronIcon className="icon" />
              </a>
              <LinkTile
                view="menu"
                icon={<BookIcon />}
                title="Speisekarte"
                sub={menu === null ? 'Artikel und Zutaten' : menuSummary(menu)}
                onShow={onShowMenu}
              />
              {/* Ohne Zahl: Die Übersicht liest die Angebote nicht, wie bei Lieferzonen und Öffnungszeiten. */}
              <LinkTile
                view="offers"
                icon={<TagIcon />}
                title="Angebote"
                sub="Tagespreise"
                onShow={onShowOffers}
              />
              <LinkTile
                view="zones"
                icon={<PinIcon />}
                title="Lieferzonen"
                sub="Gebiete, Gebühren, Abholzeit"
                onShow={onShowZones}
              />
              <LinkTile
                view="hours"
                icon={<ClockIcon />}
                title="Öffnungszeiten"
                sub="Woche, Urlaub, Feiertage"
                onShow={onShowHours}
              />
              <LinkTile
                view="staff"
                icon={<UsersIcon />}
                title="Mitarbeiter und Geräte"
                sub={staff === null ? 'Personen und Geräte' : staffSummary(staff)}
                onShow={onShowStaff}
              />
              <LinkTile
                view="ai"
                icon={<PhoneIcon />}
                title="KI und Annahmestopp"
                sub="KI an oder aus"
                onShow={onShowAi}
              />
              <LinkTile
                view="log"
                icon={<LogIcon />}
                title="Protokoll"
                sub="wer was wann geändert hat"
                onShow={onShowLog}
              />
              <LinkTile
                view="customers"
                icon={<ShieldIcon />}
                title="Kundendaten"
                sub="Auskunft und Löschung"
                onShow={onShowCustomers}
              />
            </div>
          </section>
          {changes.length === 0 ? null : (
            <section className="panel owner-changes" aria-labelledby={changesId}>
              <div className="panel__head">
                <h2 id={changesId}>Was die Annahme geändert hat</h2>
                <a
                  className="btn"
                  href={pathForOwnerView('log')}
                  onClick={withoutReload(onShowLog)}
                >
                  Alles ansehen
                </a>
              </div>
              <ul className="setrows">
                {changes.map((entry) => {
                  const content = (
                    <div className="setrow__main">
                      <b>{ownerLogText(entry.change)}</b>
                      <span>
                        {changeWhen(entry, timezone, today)} · {ownerLogWho(entry.actor)}
                        {entry.warning_confirmed ? ' · mit Warnung' : ''}
                      </span>
                    </div>
                  );
                  const orderId = ownerLogOrderId(entry.change);
                  return orderId === null ? (
                    <li key={entry.id} className="setrow">
                      {content}
                    </li>
                  ) : (
                    <li key={entry.id}>
                      <a
                        className="setrow setrow--link"
                        href={pathForOwnerOrder(orderId)}
                        data-focus-key={orderFocusKey(orderId)}
                        onClick={withoutReload(() => onShowOrder(orderId))}
                      >
                        {content}
                        <ChevronIcon className="icon" />
                      </a>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

// Ein Tipp auf ein gesperrtes „Gesehen“ im Betreiber-Zugriff nennt den Grund sichtbar und für Vorleser; die Übersicht
// hat dafür keine eigene Ansage. Außerhalb des Zugriffs sperrt hier nichts mit einer Meldung, dann keine Status-Region.
export function OwnerOverview(props: OwnerOverviewProps) {
  return (
    <BlockedNoticeArea announces={useWriteLock('orders') !== null}>
      <OwnerOverviewPage {...props} />
    </BlockedNoticeArea>
  );
}
