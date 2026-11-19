import {
  OUTAGE_SNAPSHOT_VERSION,
  type OutageOrder,
  type OutageOrdersResponse,
  type OutageSnapshot,
  type SessionInfo,
} from '@fluvo/schemas';
import type { RemovalMarker, SnapshotStorage } from './snapshot-store';

// Erfundene Testdaten des Stands für den Internetausfall und ein Speicher-Doppelgänger. Echte Persistenz in
// IndexedDB belegt der Ende-zu-Ende-Test, jsdom kennt sie nicht.

export const BINDING = 'a'.repeat(64);
export const TENANT_ID = '0d0d0d0d-0000-4000-8000-00000000a092';
export const CAPTURED_AT = '2026-10-06T16:00:00.000Z';
export const SIGNED_IN_AT = '2026-10-06T10:00:00.000Z';
export const DAY_ENDS_AT = '2026-10-07T03:00:00.000Z';

export const SESSION: SessionInfo = {
  user: {
    user_id: '11111111-1111-4111-8111-1111111111d1',
    display_name: 'Aushilfe Alex (erfunden)',
    role: 'annahme',
  },
  signed_in_at: SIGNED_IN_AT,
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T15:00:00.000Z',
};

export const DELIVERY: OutageOrder = {
  id: '44444444-4444-4444-8444-444444444444',
  order_number: '0419',
  order_type: 'delivery',
  acknowledged: true,
  business_date: '2026-10-06',
  received_at: '2026-10-06T15:41:00.000Z',
  total_cents: 2340,
  manual_total: false,
  delivery_address: {
    street: 'Musterstraße (erfunden)',
    house_number: '12',
    city_district: 'Testviertel-Nord (erfunden)',
  },
  delivery_address_pending: false,
  note: 'Hinterhaus, bitte klingeln (erfunden)',
  positions: [
    {
      position_no: 1,
      quantity: 2,
      item_number: '23',
      item_name: 'Pizza Funghi (erfunden)',
      variant_name: 'groß',
      choices: ['Dünner Teig (erfunden)'],
      extras: ['Extra Käse (erfunden)'],
      included_extras: [],
      removals: ['Zwiebeln (erfunden)'],
      note: 'gut durchgebacken (erfunden)',
      offer_name: null,
    },
  ],
  combo_groups: [],
};

export const PICKUP: OutageOrder = {
  id: '55555555-5555-4555-8555-555555555555',
  order_number: '0420',
  order_type: 'pickup',
  acknowledged: true,
  business_date: '2026-10-05',
  received_at: '2026-10-05T19:12:00.000Z',
  total_cents: 1234,
  manual_total: true,
  delivery_address: null,
  delivery_address_pending: false,
  note: null,
  positions: [
    {
      position_no: 1,
      quantity: 1,
      item_number: null,
      item_name: 'Limonade (erfunden)',
      variant_name: null,
      choices: [],
      extras: [],
      included_extras: [],
      removals: [],
      note: null,
      offer_name: null,
    },
  ],
  combo_groups: [],
};

export const UNACKNOWLEDGED: OutageOrder = {
  ...PICKUP,
  id: '66666666-6666-4666-8666-666666666666',
  order_number: '0421',
  business_date: '2026-10-06',
  acknowledged: false,
  manual_total: false,
};

export const RESPONSE: OutageOrdersResponse = {
  tenant_id: TENANT_ID,
  business_date: '2026-10-06',
  business_day_ends_at: DAY_ENDS_AT,
  orders: [DELIVERY, PICKUP],
  incomplete: [],
  truncated: false,
};

export const SNAPSHOT: OutageSnapshot = {
  version: OUTAGE_SNAPSHOT_VERSION,
  device_binding: BINDING,
  capturedAt: CAPTURED_AT,
  signed_in_at: SIGNED_IN_AT,
  timezone: 'Europe/Berlin',
  ...RESPONSE,
};

// Merker „Löschen offen“ wie in localStorage: überlebt eine neue Instanz des Speichers (Neustart).
export interface FakeMarker extends RemovalMarker {
  owed: boolean;
  // Der Speicher nimmt keine Schreibvorgänge an (Setzen, Entfernen, Prüfschlüssel); Lesen geht weiter.
  readOnly: boolean;
  // Nur das Entfernen scheitert.
  clearFails: boolean;
}

export function fakeMarker(): FakeMarker {
  const marker: FakeMarker = {
    owed: false,
    readOnly: false,
    clearFails: false,
    set() {
      if (marker.readOnly) return false;
      marker.owed = true;
      return true;
    },
    clear() {
      if (marker.readOnly || marker.clearFails) return false;
      marker.owed = false;
      return true;
    },
    isSet: () => marker.owed,
    writable: () => !marker.readOnly,
  };
  return marker;
}

export interface FakeStorage extends SnapshotStorage {
  value: unknown;
  writes: number;
  removes: number;
  failNext: { read: boolean; write: boolean; remove: boolean };
  // Hält den nächsten Schreibvorgang an, bis `release` kommt.
  holdWrites(): () => void;
}

export function fakeStorage(initial: unknown = undefined): FakeStorage {
  let hold: Promise<void> | null = null;
  const storage: FakeStorage = {
    value: initial,
    writes: 0,
    removes: 0,
    failNext: { read: false, write: false, remove: false },
    holdWrites() {
      let release = (): void => undefined;
      hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        hold = null;
        release();
      };
    },
    async read() {
      if (storage.failNext.read) {
        storage.failNext.read = false;
        throw new DOMException('kaputt', 'InvalidStateError');
      }
      return storage.value;
    },
    async write(value) {
      if (hold !== null) await hold;
      if (storage.failNext.write) {
        storage.failNext.write = false;
        throw new DOMException('voll', 'QuotaExceededError');
      }
      storage.writes += 1;
      storage.value = value;
    },
    async remove() {
      if (storage.failNext.remove) {
        storage.failNext.remove = false;
        throw new DOMException('kaputt', 'InvalidStateError');
      }
      storage.removes += 1;
      storage.value = undefined;
    },
  };
  return storage;
}
