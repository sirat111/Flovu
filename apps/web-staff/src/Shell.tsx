import { useState, type RefObject } from 'react';
import type { SessionInfo } from '@fluvo/schemas';
import type { OrdersApi } from './api/orders';
import { ComingSoon } from './ComingSoon';
import { Brand, PlusIcon } from './icons';
import { NavBar } from './NavBar';
import { ORDER_TYPE_LABEL, formatBusinessDay, formatClock } from './orders/format';
import { OrdersView } from './orders/OrdersView';

// Angemeldete Hülle der Annahme (Prototyp annahme-uebersicht, `header.top`): Kopf mit Wortmarke,
// Restaurant · Geschäftstag · Uhrzeit und rechts „Neue Bestellung“; im Hauptbereich die Übersicht;
// unten die Navigationsleiste mit der angemeldeten Person (sie öffnet den Personenwechsel). Alle Werte aus der Sitzung des Servers. Die
// Uhrzeit ist der Stand beim Laden der Sitzung, nicht die Uhr des Geräts. Meldet die Übersicht eine
// abgelaufene Sitzung, gibt die Hülle das nach oben; die App zeigt dann die Anmeldung mit Hinweis.

// Bestellung von Hand ist noch nicht gebaut; die Reihenfolge folgt dem Prototyp.
const NEW_ORDER_TYPES = ['delivery', 'pickup', 'takeaway'] as const;

export interface ShellProps {
  readonly session: SessionInfo;
  readonly ordersApi: OrdersApi;
  readonly onSwitchPerson: () => void;
  readonly onSessionExpired: () => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
}

export function Shell({
  session,
  ordersApi,
  onSwitchPerson,
  onSessionExpired,
  headingRef,
}: ShellProps) {
  // Blatt oder Rückfrage offen: Kopf und Leiste sind dann inert, damit Tastatur und Vorleser in der
  // obersten Ebene bleiben.
  const [covered, setCovered] = useState(false);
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
      <main className="overview">
        <h1 ref={headingRef} tabIndex={-1} className="visually-hidden">
          Offene Bestellungen
        </h1>
        <OrdersView
          api={ordersApi}
          timezone={session.timezone}
          businessDay={session.business_day}
          onSessionExpired={onSessionExpired}
          onCoverChange={setCovered}
        />
      </main>
      <NavBar
        current="orders"
        person={{
          name: session.user.display_name,
          sinceLabel: formatClock(session.signed_in_at, session.timezone),
        }}
        onSwitchPerson={onSwitchPerson}
        inert={covered}
      />
    </div>
  );
}
