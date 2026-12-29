import { fireEvent, render } from '@testing-library/react';
import { vi } from 'vitest';
import type {
  BusinessDayClosingResponse,
  CustomerDataReport,
  DeliveryZonesResponse,
  OpeningHoursResponse,
  SessionInfo,
  StaffDevice,
  StaffPerson,
} from '@fluvo/schemas';
import { ACTIVE, fakeAiIntakeApi, ok } from '../ai-intake/ai-intake.test-support';
import type { OwnerZonesApi } from '../api/owner-zones';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { ownerAreaEntry, pathForOwnerView, type OwnerView } from '../view-url';
import { menuServer } from './owner-menu-server.test-support';
import { FAMILIENKOMBI_COMBO, comboApi, comboRead } from './owner-combos.test-support';
import { fakeApi as offersApi } from './owner-offers.test-support';
import { OwnerArea, type OwnerAreaProps } from './OwnerArea';
import { OwnerPages } from './OwnerPages';

// Der ganze Inhaber-Bereich mit Rahmen, Seiten und Verlauf, jede Schnittstelle als Server im Speicher. Für alles, was
// erst Rahmen und Seite zusammen zeigen (Zurück-Taste, offene Blätter). Erfundene Testdaten.

const SIGNED_IN_AT = '2026-10-06T10:00:00.000Z';

export const SESSION: SessionInfo = {
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a077',
  user: {
    user_id: '0a0a0a0a-0a0a-4a0a-8a0a-000000000001',
    display_name: 'Sven (erfunden)',
    role: 'owner',
  },
  restaurant: { name: 'Pizzeria Beispiel (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
  signed_in_at: SIGNED_IN_AT,
};

export const ZONE_NAME = 'Neudorf/Nord (erfunden)';
export const PERSON_NAME = 'Jana (erfunden)';
export const DEVICE_NAME = 'Tablet Tresen (erfunden)';

const ZONES: DeliveryZonesResponse = {
  zones: [
    {
      id: '33333333-3333-4333-8333-333333333331',
      name: ZONE_NAME,
      postal_code: '99901',
      delivery_time_minutes: 30,
      delivery_fee_cents: 250,
      min_order_cents: 1500,
      has_streets: true,
    },
  ],
  incomplete: [],
  pickup_time_minutes: 20,
  delivery_raster_minutes: [15, 30, 45, 60],
  pickup_raster_minutes: [10, 20, 30],
};

const HOURS: OpeningHoursResponse = {
  business_day_cutoff: '04:00',
  week: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    windows: [
      { id: `77777777-7777-4777-8777-77777777777${weekday}`, open: '12:00', close: '22:00' },
    ],
  })),
  closures: [],
};

const PEOPLE: StaffPerson[] = [
  {
    id: SESSION.user.user_id,
    display_name: SESSION.user.display_name,
    role: 'owner',
    active: true,
    has_pin: true,
  },
  {
    id: '0a0a0a0a-0a0a-4a0a-8a0a-000000000002',
    display_name: PERSON_NAME,
    role: 'annahme',
    active: true,
    has_pin: true,
  },
];

const DEVICES: StaffDevice[] = [
  {
    id: '0b0b0b0b-0b0b-4b0b-8b0b-000000000001',
    kind: 'annahme_tablet',
    label: DEVICE_NAME,
    registered_at: '2026-10-02T08:00:00.000Z',
    revoked_at: null,
    current: false,
  },
];

export const CLOSING: BusinessDayClosingResponse = {
  business_date: '2026-10-06',
  is_today: true,
  closed: null,
  open_until: null,
  open_orders: [
    {
      id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000417',
      order_number: '0417',
      order_type: 'pickup',
      received_at: '2026-10-06T19:05:00.000Z',
      contact_name: null,
    },
  ],
  open_orders_truncated: false,
  counts: { orders: 7, open: 1, cancelled: 0, ended_unpaid: 0 },
  completed_total_cents: 6890,
  by_person: [],
  unclosed_earlier: null,
  incomplete: { orders: [], truncated: false, unchecked: [] },
};

const REPORT: CustomerDataReport = {
  customer: {
    phone_display: '+49 30 23125 017',
    name: 'Testkunde A (erfunden)',
    street: null,
    house_number: null,
    postal_code: null,
    city_district: null,
    floor: null,
    created_at: '2026-03-14T18:00:00.000Z',
    last_order_at: '2026-10-05T17:02:00.000Z',
  },
  orders: [],
};

const unused = () => Promise.reject(new Error('not used in the owner area'));

export type OwnerAreaApis = Omit<
  OwnerAreaProps,
  'session' | 'leave' | 'load' | 'connection' | 'onLeave' | 'onSessionExpired' | 'banner'
>;

export function zonesApi(overrides: Partial<OwnerZonesApi> = {}): OwnerZonesApi {
  return {
    getZones: () => Promise.resolve({ status: 'ok', zones: ZONES }),
    createZone: () =>
      Promise.resolve({ status: 'ok', zoneId: '33333333-3333-4333-8333-333333333339' }),
    updateZone: () => Promise.resolve({ status: 'ok', changed: true }),
    archiveZone: () => Promise.resolve({ status: 'ok', changed: true }),
    setPickupTime: () => Promise.resolve({ status: 'ok', changed: true }),
    ...overrides,
  };
}

function offersWithCombo() {
  const api = offersApi();
  const combos = comboApi(comboRead([FAMILIENKOMBI_COMBO]));
  return { ...api, getCombos: combos.getCombos, comboToppings: combos.comboToppings };
}

export function ownerApis(overrides: Partial<OwnerAreaApis> = {}): OwnerAreaApis {
  return {
    api: menuServer().api,
    dayApi: {
      getDaySummary: () => Promise.resolve({ status: 'failed' }),
      reviewIncompleteOrders: () => Promise.resolve({ status: 'unclear' }),
    },
    closingApi: {
      getClosing: () => Promise.resolve({ status: 'ok', closing: CLOSING }),
      closeDay: () => Promise.resolve({ status: 'closed', changed: true }),
      reopenDay: () => Promise.resolve({ status: 'unclear' }),
    },
    ordersApi: {
      listOrders: unused,
      getOrderDetail: unused,
      acknowledgeOrder: unused,
      completeDeliveryAddress: unused,
      advanceOrder: () => Promise.resolve({ status: 'ok', changed: true }),
      cancelOrder: () => Promise.resolve({ status: 'ok', changed: true }),
    },
    offersApi: offersWithCombo(),
    zonesApi: zonesApi(),
    hoursApi: {
      getHours: () => Promise.resolve({ status: 'ok', hours: HOURS }),
      setDay: () => Promise.resolve({ status: 'ok', changed: true }),
      addClosure: () =>
        Promise.resolve({ status: 'ok', closureId: '66666666-6666-4666-8666-666666666669' }),
      removeClosure: () => Promise.resolve({ status: 'ok', changed: true }),
    },
    staffApi: {
      listPeople: () => Promise.resolve({ status: 'ok', people: PEOPLE }),
      listDevices: () => Promise.resolve({ status: 'ok', devices: DEVICES }),
      createPerson: () => Promise.resolve({ status: 'unclear' }),
      setPin: () => Promise.resolve({ status: 'unclear' }),
      deactivate: () => Promise.resolve({ status: 'unclear' }),
      revokeDevice: () => Promise.resolve({ status: 'unclear' }),
      registerDevice: () => Promise.resolve({ status: 'unclear' }),
    },
    logApi: { readLog: () => Promise.resolve({ status: 'failed' }) },
    customerDataApi: {
      search: () => Promise.resolve({ status: 'ok', report: REPORT }),
      erase: () => Promise.resolve({ status: 'unclear' }),
    },
    retentionApi: {
      read: () =>
        Promise.resolve({
          status: 'ok',
          settings: { customer_entry_months: 24, order_customer_data_months: 24 },
        }),
      save: () => Promise.resolve({ status: 'ok', changed: true }),
    },
    aiIntakeApi: fakeAiIntakeApi([ok(ACTIVE)]),
    orderApi: { readOrder: () => Promise.resolve({ status: 'failed' }) },
    ...overrides,
  };
}

// Der Bereich an dieser Seite, mit der Übersicht der Annahme als Eintrag davor (wie nach dem Anmelden per PIN).
export function renderOwnerArea(view: OwnerView, apis: OwnerAreaApis = ownerApis()) {
  window.history.pushState(null, '', '/');
  window.history.pushState(ownerAreaEntry(SIGNED_IN_AT), '', pathForOwnerView(view));
  return mountOwnerArea(view, apis);
}

// Ohne neue Einträge, wie nach einem Neuladen.
export function mountOwnerArea(view: OwnerView, apis: OwnerAreaApis = ownerApis()) {
  const onLeave = vi.fn();
  const onSessionExpired = vi.fn();
  const holds = createWorkHolds();
  const area = (connection: OwnerAreaProps['connection']) => (
    <WorkHoldsProvider value={holds}>
      <OwnerArea
        session={SESSION}
        leave="idle"
        load={() => Promise.resolve({ default: OwnerPages })}
        connection={connection}
        onLeave={onLeave}
        onSessionExpired={onSessionExpired}
        {...apis}
      />
    </WorkHoldsProvider>
  );
  const { unmount, rerender } = render(area('online'));
  // Verbindung weg und wieder da: Die Seite lädt still neu.
  const reconnect = () => {
    rerender(area('offline'));
    rerender(area('online'));
  };
  return { onLeave, onSessionExpired, unmount, holds, reconnect, path: pathForOwnerView(view) };
}

export function pressEscape(): void {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
}

// Ein Tipp neben das oberste Blatt, wie ihn ein Finger macht: Zeiger auf den Schleier, dann der Klick.
export function tapBeside(): void {
  const scrims = document.querySelectorAll('.scrim');
  const top = scrims[scrims.length - 1];
  if (top === undefined) throw new Error('kein Schleier');
  fireEvent.pointerDown(top);
  fireEvent.click(top, { detail: 1 });
}
