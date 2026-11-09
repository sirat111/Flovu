import type { SessionInfo } from '@fluvo/schemas';
import type { OwnerClosingApi } from '../api/owner-closing';
import type { OwnerDayApi } from '../api/owner-day';
import type { OwnerHoursApi } from '../api/owner-hours';
import type { OwnerLogApi } from '../api/owner-log';
import type { OwnerMenuApi } from '../api/owner-menu';
import type { OrdersApi } from '../api/orders';
import type { OwnerStaffApi } from '../api/owner-staff';
import type { OwnerZonesApi } from '../api/owner-zones';
import type { ConnectionStatus } from '../connectivity/connectivity';
import type { OwnerView } from '../view-url';
import type { OwnerLeave } from './owner-leave';
import { OwnerClosing } from './OwnerClosing';
import { OwnerHours } from './OwnerHours';
import { OwnerLog } from './OwnerLog';
import { OwnerOverview } from './OwnerOverview';
import { OwnerProfile } from './OwnerProfile';
import { OwnerShell } from './OwnerShell';
import { OwnerStaff } from './OwnerStaff';
import { OwnerZones } from './OwnerZones';

// Seiten des Inhaberbereichs, nachgeladen, damit das Tablet schlank bleibt (ADR 0050 Punkt 4). Je Ansicht ist nur
// ihre Seite eingehängt; jede setzt beim Einhängen den Fokus auf ihre Überschrift.

export interface OwnerPagesProps {
  readonly view: OwnerView;
  readonly session: SessionInfo;
  readonly menuApi: OwnerMenuApi;
  readonly dayApi: OwnerDayApi;
  readonly closingApi: OwnerClosingApi;
  // Beenden offener Bestellungen im Tagesabschluss über die Befehle der Annahme.
  readonly ordersApi: OrdersApi;
  // Gezeigter Tag des Tagesabschlusses; `null`: heute.
  readonly closingDay: string | null;
  readonly zonesApi: OwnerZonesApi;
  readonly hoursApi: OwnerHoursApi;
  readonly staffApi: OwnerStaffApi;
  readonly logApi: OwnerLogApi;
  readonly connection: ConnectionStatus;
  readonly leave: OwnerLeave;
  readonly onLeave: () => void;
  readonly onNavigate: (view: OwnerView) => void;
  readonly onShowClosing: (day: string | null) => void;
  readonly onSessionExpired: () => void;
  // Blatt offen: Kopf, Hinweise und Leiste des Rahmens werden inert (Dialog-Muster).
  readonly onSheetChange: (open: boolean) => void;
}

export function OwnerPages({
  view,
  session,
  menuApi,
  dayApi,
  closingApi,
  ordersApi,
  closingDay,
  zonesApi,
  hoursApi,
  staffApi,
  logApi,
  connection,
  leave,
  onLeave,
  onNavigate,
  onShowClosing,
  onSessionExpired,
  onSheetChange,
}: OwnerPagesProps) {
  switch (view) {
    case 'overview':
      return (
        <OwnerOverview
          dayApi={dayApi}
          menuApi={menuApi}
          staffApi={staffApi}
          logApi={logApi}
          connection={connection}
          timezone={session.timezone}
          onShowMenu={() => onNavigate('menu')}
          onShowClosing={onShowClosing}
          onShowZones={() => onNavigate('zones')}
          onShowHours={() => onNavigate('hours')}
          onShowStaff={() => onNavigate('staff')}
          onShowLog={() => onNavigate('log')}
          onSessionExpired={onSessionExpired}
        />
      );
    case 'closing':
      // Je Tag eine eigene Seite: ein Wechsel des Tages beginnt mit leerem Stand und Fokus auf der Überschrift.
      return (
        <OwnerClosing
          key={closingDay ?? 'today'}
          closingApi={closingApi}
          ordersApi={ordersApi}
          day={closingDay}
          connection={connection}
          timezone={session.timezone}
          onShowDay={onShowClosing}
          onShowOverview={() => onNavigate('overview')}
          onSessionExpired={onSessionExpired}
          onSheetChange={onSheetChange}
        />
      );
    case 'menu':
      return (
        <OwnerShell
          api={menuApi}
          connection={connection}
          timezone={session.timezone}
          onSessionExpired={onSessionExpired}
          onSheetChange={onSheetChange}
          onShowOverview={() => onNavigate('overview')}
        />
      );
    case 'zones':
      return (
        <OwnerZones
          api={zonesApi}
          connection={connection}
          timezone={session.timezone}
          onSessionExpired={onSessionExpired}
          onSheetChange={onSheetChange}
          onShowOverview={() => onNavigate('overview')}
        />
      );
    case 'hours':
      return (
        <OwnerHours
          api={hoursApi}
          connection={connection}
          timezone={session.timezone}
          onSessionExpired={onSessionExpired}
          onSheetChange={onSheetChange}
          onShowOverview={() => onNavigate('overview')}
        />
      );
    case 'staff':
      return (
        <OwnerStaff
          api={staffApi}
          connection={connection}
          timezone={session.timezone}
          onSessionExpired={onSessionExpired}
          onSheetChange={onSheetChange}
          onShowOverview={() => onNavigate('overview')}
        />
      );
    case 'log':
      return (
        <OwnerLog
          api={logApi}
          connection={connection}
          timezone={session.timezone}
          onSessionExpired={onSessionExpired}
          onShowOverview={() => onNavigate('overview')}
        />
      );
    case 'profile':
      return (
        <OwnerProfile
          name={session.user.display_name}
          restaurantName={session.restaurant.name}
          leave={leave}
          onLeave={onLeave}
          onShowOverview={() => onNavigate('overview')}
        />
      );
  }
}
