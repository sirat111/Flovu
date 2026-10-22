import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { SessionInfo } from '@fluvo/schemas';
import type {
  DayOrdersApi,
  DaySearchApi,
  OrderHistoryApi,
  OrdersApi,
  TodaySheetApi,
} from './api/orders';
import { ComingSoon } from './ComingSoon';
import { Brand, PlusIcon } from './icons';
import { NavBar } from './NavBar';
import { ORDER_TYPE_LABEL, formatBusinessDay, formatClock } from './orders/format';
import { urlWithOrderAt } from './orders/order-url';
import { OrdersView } from './orders/OrdersView';
import { TodayView } from './today/TodayView';
import { pathForView, viewFromPath, type ShellView } from './view-url';

// Angemeldete Hülle der Annahme (Prototyp annahme-uebersicht, `header.top`): Kopf mit Wortmarke,
// Restaurant · Geschäftstag · Uhrzeit und rechts „Neue Bestellung“; im Hauptbereich die Übersicht (`/`)
// oder die Seite „Heute“ (`/heute`); unten die Navigationsleiste mit der angemeldeten Person (sie öffnet
// den Personenwechsel). Alle Werte aus der Sitzung des Servers. Die Uhrzeit ist der Stand beim Laden der
// Sitzung, nicht die Uhr des Geräts. Meldet eine Ansicht eine abgelaufene Sitzung, gibt die Hülle das
// nach oben; die App zeigt dann die Anmeldung mit Hinweis.
//
// Ansicht und Adresse ohne Router (ADR 0034): die Ansicht folgt dem Pfad, ein Wechsel schreibt ihn per
// `pushState` (kein Neuladen), die Zurück-/Vor-Taste (`popstate`) führt zurück. Nur die aktive Ansicht
// ist eingehängt, damit „Heute“ die Listen der Übersicht nicht abruft und umgekehrt. Nach jedem Wechsel
// steht der Fokus auf der Hauptüberschrift der neuen Ansicht, damit Vorleser ihn ansagen.

// Bestellung von Hand ist noch nicht gebaut; die Reihenfolge folgt dem Prototyp.
const NEW_ORDER_TYPES = ['delivery', 'pickup', 'takeaway'] as const;

export interface ShellProps {
  readonly session: SessionInfo;
  readonly ordersApi: OrdersApi;
  readonly dayOrdersApi: DayOrdersApi;
  // Suche nach dem Ende der Rufnummer auf „Heute“; ohne sie sucht die Seite nur in der Liste.
  readonly daySearchApi?: DaySearchApi;
  // Verlauf für das Detailblatt auf „Heute“; ohne ihn ist dort keine Zeile antippbar.
  readonly orderHistoryApi?: OrderHistoryApi;
  readonly onSwitchPerson: () => void;
  readonly onSessionExpired: () => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
}

export function Shell({
  session,
  ordersApi,
  dayOrdersApi,
  daySearchApi,
  orderHistoryApi,
  onSwitchPerson,
  onSessionExpired,
  headingRef,
}: ShellProps) {
  const [view, setView] = useState<ShellView>(() => viewFromPath(window.location.pathname));
  // Blatt oder Rückfrage der Übersicht offen: Kopf und Leiste sind dann inert, damit Tastatur und
  // Vorleser in der obersten Ebene bleiben.
  const [covered, setCovered] = useState(false);
  // Die Referenz der App, sonst eine eigene: beide Ansichten hängen sie an ihre Hauptüberschrift.
  const ownHeadingRef = useRef<HTMLHeadingElement>(null);
  const activeHeadingRef = headingRef ?? ownHeadingRef;

  // Verlässt die Übersicht die Hülle, meldet sie das Schließen eines offenen Blatts nicht mehr (etwa
  // bei der Vor-Taste mit offenem Blatt); deshalb setzt der Wechsel „verdeckt“ selbst zurück.
  const enter = useCallback((next: ShellView) => {
    setView(next);
    if (next !== 'orders') setCovered(false);
  }, []);

  const show = useCallback(
    (next: ShellView) => {
      const path = pathForView(next);
      if (window.location.pathname !== path || window.location.search !== '') {
        window.history.pushState(null, '', path);
      }
      enter(next);
    },
    [enter],
  );

  // „In der Übersicht bearbeiten“ auf „Heute“: in die Übersicht mit der Bestellung in der Adresse; dort
  // öffnet die Übersicht ihr Blatt (mit Befehlen) aus der Adresse.
  const editInOverview = useCallback(
    (orderId: string) => {
      window.history.pushState(null, '', urlWithOrderAt(pathForView('orders'), orderId));
      enter('orders');
    },
    [enter],
  );

  // Das Lese-Blatt auf „Heute“ braucht vom Übersichts-API nur das Detail.
  const todaySheetApi = useMemo<TodaySheetApi | undefined>(
    () =>
      orderHistoryApi === undefined
        ? undefined
        : {
            getOrderDetail: (id) => ordersApi.getOrderDetail(id),
            getOrderHistory: (id) => orderHistoryApi.getOrderHistory(id),
          },
    [ordersApi, orderHistoryApi],
  );

  useEffect(() => {
    const onPopState = () => enter(viewFromPath(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [enter]);

  // Der Titel des Tabs nennt die Ansicht (WCAG 2.4.2); ohne Hülle gilt wieder der Name der App.
  useEffect(() => {
    document.title = view === 'today' ? 'Heute · fluvo' : 'Bestellungen · fluvo';
  }, [view]);
  useEffect(
    () => () => {
      document.title = 'fluvo';
    },
    [],
  );

  // Fokus nur nach einem Wechsel; beim ersten Anzeigen setzt ihn die App.
  const shownViewRef = useRef(view);
  useEffect(() => {
    if (shownViewRef.current === view) return;
    shownViewRef.current = view;
    // Öffnet die neue Ansicht ein Blatt (Adresse mit Bestellung), hat dessen Überschrift den Fokus schon;
    // die Hauptüberschrift darf ihn ihr nicht nehmen.
    if (document.activeElement?.closest('[role="dialog"]')) return;
    activeHeadingRef.current?.focus();
  }, [view, activeHeadingRef]);

  return (
    <div className="app-shell has-nav">
      <header className="top" inert={covered}>
        <Brand />
        <p className="top__meta">
          <b>{session.restaurant.name}</b> · {formatBusinessDay(session.business_day)} ·{' '}
          {formatClock(session.server_time, session.timezone)}
        </p>
        <div className="top__right">
          <div className="seg seg--new" role="group" aria-label="Neue Bestellung">
            {NEW_ORDER_TYPES.map((type) => (
              <ComingSoon key={type} label={ORDER_TYPE_LABEL[type]} icon={<PlusIcon />} />
            ))}
          </div>
        </div>
      </header>
      {view === 'today' ? (
        <main className="day">
          <TodayView
            api={dayOrdersApi}
            searchApi={daySearchApi}
            sheetApi={todaySheetApi}
            onCoverChange={setCovered}
            onEditInOverview={editInOverview}
            timezone={session.timezone}
            onSessionExpired={onSessionExpired}
            headingRef={activeHeadingRef}
          />
        </main>
      ) : (
        <main className="overview">
          <h1 ref={activeHeadingRef} tabIndex={-1} className="visually-hidden">
            Offene Bestellungen
          </h1>
          <OrdersView
            api={ordersApi}
            timezone={session.timezone}
            businessDay={session.business_day}
            onSessionExpired={onSessionExpired}
            onCoverChange={setCovered}
            onShowToday={() => show('today')}
          />
        </main>
      )}
      <NavBar
        current={view}
        person={{
          name: session.user.display_name,
          sinceLabel: formatClock(session.signed_in_at, session.timezone),
        }}
        onSwitchPerson={onSwitchPerson}
        onShowOrders={() => show('orders')}
        onShowToday={() => show('today')}
        inert={covered}
      />
    </div>
  );
}
