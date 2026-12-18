import type { SessionResponse } from '@fluvo/schemas';
import type { OwnerClosingApi } from '../api/owner-closing';
import type { OwnerCustomerDataApi } from '../api/owner-customer-data';
import type { AiIntakeApi } from '../api/ai-intake';
import type { OwnerRetentionApi } from '../api/owner-retention';
import type { OwnerDayApi } from '../api/owner-day';
import type { OwnerHoursApi } from '../api/owner-hours';
import type { OwnerLogApi } from '../api/owner-log';
import type { OwnerMenuApi } from '../api/owner-menu';
import type { OwnerOffersApi } from '../api/owner-offers';
import type { OwnerOrderApi } from '../api/owner-order';
import type { OrdersApi } from '../api/orders';
import type { OwnerStaffApi } from '../api/owner-staff';
import type { OwnerZonesApi } from '../api/owner-zones';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { displayNameOf, isOperatorSession } from '../operator/session';
import type { OwnerView } from '../view-url';
import type { OwnerLeave } from './owner-leave';
import { OwnerAiIntake } from './OwnerAiIntake';
import { OwnerClosing } from './OwnerClosing';
import { OwnerCustomerData } from './OwnerCustomerData';
import { OwnerHours } from './OwnerHours';
import { OwnerLog, type OwnerLogAreaChoice } from './OwnerLog';
import { OwnerOffers } from './OwnerOffers';
import { OwnerOrder } from './OwnerOrder';
import { OwnerOverview } from './OwnerOverview';
import { OwnerProfile } from './OwnerProfile';
import { OwnerShell } from './OwnerShell';
import { OwnerStaff } from './OwnerStaff';
import { OwnerZones } from './OwnerZones';

// Seiten des Inhaberbereichs, nachgeladen, damit das Tablet schlank bleibt (ADR 0050 Punkt 4). Je Ansicht ist nur
// ihre Seite eingehängt; jede setzt beim Einhängen den Fokus auf ihre Überschrift.

export interface OwnerPagesProps {
  readonly view: OwnerView;
  // Sitzung des Inhabers oder des Betreibers im Betrieb (ADR 0075).
  readonly session: SessionResponse;
  readonly menuApi: OwnerMenuApi;
  readonly dayApi: OwnerDayApi;
  readonly closingApi: OwnerClosingApi;
  // Beenden offener Bestellungen im Tagesabschluss über die Befehle der Annahme.
  readonly ordersApi: OrdersApi;
  // Gezeigter Tag des Tagesabschlusses; `null`: heute.
  readonly closingDay: string | null;
  readonly offersApi: OwnerOffersApi;
  readonly zonesApi: OwnerZonesApi;
  readonly hoursApi: OwnerHoursApi;
  readonly staffApi: OwnerStaffApi;
  readonly logApi: OwnerLogApi;
  readonly customerDataApi: OwnerCustomerDataApi;
  readonly retentionApi: OwnerRetentionApi;
  readonly aiIntakeApi: AiIntakeApi;
  readonly orderApi: OwnerOrderApi;
  // Gezeigte Bestellung der Lese-Ansicht; `null`, solange keine offen ist.
  readonly orderId: string | null;
  // Woher die Bestellung geöffnet wurde und der Weg zurück dorthin.
  readonly orderBackTo: 'log' | 'overview';
  readonly onOrderBack: () => void;
  // Gewählter Bereich des Protokolls und die Bestellung, auf deren Zeile der Fokus beim Zurückkommen geht.
  readonly logArea: OwnerLogAreaChoice;
  readonly onLogAreaChange: (area: OwnerLogAreaChoice) => void;
  readonly returnToOrderId: string | null;
  // Der Rückweg ist verbraucht; ein späteres Zurück/Vor springt nicht erneut.
  readonly onReturnFocusDone: () => void;
  readonly connection: ConnectionStatus;
  readonly leave: OwnerLeave;
  readonly onLeave: () => void;
  readonly onNavigate: (view: OwnerView) => void;
  readonly onShowClosing: (day: string | null) => void;
  readonly onShowOrder: (orderId: string, from: 'log' | 'overview') => void;
  readonly onSessionExpired: () => void;
  // Blatt offen: Kopf, Hinweise und Leiste des Rahmens werden inert (Dialog-Muster).
  readonly onSheetChange: (open: boolean) => void;
}

// Wer im Profil steht: die Person des Restaurants oder der Betreiber im Betrieb (ADR 0075), dann ohne Abmelden.
function profileOf(session: SessionResponse) {
  return {
    name: displayNameOf(session),
    operator: isOperatorSession(session),
    restaurantName: session.restaurant.name,
  };
}

export function OwnerPages({
  view,
  session,
  menuApi,
  dayApi,
  closingApi,
  ordersApi,
  closingDay,
  offersApi,
  zonesApi,
  hoursApi,
  staffApi,
  logApi,
  customerDataApi,
  retentionApi,
  aiIntakeApi,
  orderApi,
  orderId,
  orderBackTo,
  onOrderBack,
  logArea,
  onLogAreaChange,
  returnToOrderId,
  onReturnFocusDone,
  connection,
  leave,
  onLeave,
  onNavigate,
  onShowClosing,
  onShowOrder,
  onSessionExpired,
  onSheetChange,
}: OwnerPagesProps) {
  // Was die Pflege-Seiten gemeinsam brauchen.
  const settings = {
    connection,
    timezone: session.timezone,
    onSessionExpired,
    onSheetChange,
    onShowOverview: () => onNavigate('overview'),
  };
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
          onShowOffers={() => onNavigate('offers')}
          onShowClosing={onShowClosing}
          onShowZones={() => onNavigate('zones')}
          onShowHours={() => onNavigate('hours')}
          onShowStaff={() => onNavigate('staff')}
          onShowLog={() => onNavigate('log')}
          onShowCustomers={() => onNavigate('customers')}
          onShowAi={() => onNavigate('ai')}
          onShowOrder={(id) => onShowOrder(id, 'overview')}
          returnToOrderId={returnToOrderId}
          onReturnFocusDone={onReturnFocusDone}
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
      return <OwnerShell api={menuApi} {...settings} />;
    case 'offers':
      // Die Gerichte zur Auswahl kommen über die Lesewege der Speisekarte (Regel 9).
      return <OwnerOffers api={offersApi} menuApi={menuApi} {...settings} />;
    case 'zones':
      return <OwnerZones api={zonesApi} {...settings} />;
    case 'hours':
      return <OwnerHours api={hoursApi} {...settings} />;
    case 'staff':
      return <OwnerStaff api={staffApi} {...settings} />;
    case 'log':
      return (
        <OwnerLog
          api={logApi}
          connection={connection}
          timezone={session.timezone}
          onSessionExpired={onSessionExpired}
          onShowOverview={() => onNavigate('overview')}
          onShowOrder={(id) => onShowOrder(id, 'log')}
          initialArea={logArea}
          onAreaChange={onLogAreaChange}
          returnToOrderId={returnToOrderId}
          onReturnFocusDone={onReturnFocusDone}
        />
      );
    case 'customers':
      return (
        <OwnerCustomerData
          api={customerDataApi}
          retentionApi={retentionApi}
          restaurantName={session.restaurant.name}
          {...settings}
        />
      );
    case 'ai':
      return (
        <OwnerAiIntake
          api={aiIntakeApi}
          connection={connection}
          timezone={session.timezone}
          refreshKey={session.server_time}
          onSessionExpired={onSessionExpired}
          onShowOverview={() => onNavigate('overview')}
        />
      );
    case 'order':
      // Je Bestellung eine eigene Seite: ein Wechsel beginnt mit leerem Stand und Fokus auf der Überschrift.
      return orderId === null ? null : (
        <OwnerOrder
          key={orderId}
          api={orderApi}
          orderId={orderId}
          connection={connection}
          timezone={session.timezone}
          onSessionExpired={onSessionExpired}
          backTo={orderBackTo}
          onBack={onOrderBack}
        />
      );
    case 'profile':
      return (
        <OwnerProfile
          {...profileOf(session)}
          leave={leave}
          onLeave={onLeave}
          onShowOverview={() => onNavigate('overview')}
        />
      );
  }
}
