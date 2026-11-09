import type { SessionInfo } from '@fluvo/schemas';
import type { OwnerDayApi } from '../api/owner-day';
import type { OwnerMenuApi } from '../api/owner-menu';
import type { OwnerZonesApi } from '../api/owner-zones';
import type { ConnectionStatus } from '../connectivity/connectivity';
import type { OwnerView } from '../view-url';
import type { OwnerLeave } from './owner-leave';
import { OwnerOverview } from './OwnerOverview';
import { OwnerProfile } from './OwnerProfile';
import { OwnerShell } from './OwnerShell';
import { OwnerZones } from './OwnerZones';

// Seiten des Inhaberbereichs, nachgeladen, damit das Tablet schlank bleibt (ADR 0050 Punkt 4). Je Ansicht ist nur
// ihre Seite eingehängt; jede setzt beim Einhängen den Fokus auf ihre Überschrift.

export interface OwnerPagesProps {
  readonly view: OwnerView;
  readonly session: SessionInfo;
  readonly menuApi: OwnerMenuApi;
  readonly dayApi: OwnerDayApi;
  readonly zonesApi: OwnerZonesApi;
  readonly connection: ConnectionStatus;
  readonly leave: OwnerLeave;
  readonly onLeave: () => void;
  readonly onNavigate: (view: OwnerView) => void;
  readonly onSessionExpired: () => void;
  // Blatt offen: Kopf, Hinweise und Leiste des Rahmens werden inert (Dialog-Muster).
  readonly onSheetChange: (open: boolean) => void;
}

export function OwnerPages({
  view,
  session,
  menuApi,
  dayApi,
  zonesApi,
  connection,
  leave,
  onLeave,
  onNavigate,
  onSessionExpired,
  onSheetChange,
}: OwnerPagesProps) {
  switch (view) {
    case 'overview':
      return (
        <OwnerOverview
          dayApi={dayApi}
          menuApi={menuApi}
          connection={connection}
          timezone={session.timezone}
          onShowMenu={() => onNavigate('menu')}
          onShowZones={() => onNavigate('zones')}
          onSessionExpired={onSessionExpired}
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
