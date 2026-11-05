import { describe, expect, it } from 'vitest';
import {
  OrderStatusSchema,
  OrderTypeSchema,
  type DayOrderListItem,
  type OrderStatus,
  type OrderType,
} from '@fluvo/schemas';
import { applyFilters, countByFilter, filterKeyOf, type DayFilterKey } from './day-filters';

// Filter der Seite „Heute" (Prototyp annahme-heute): jeder Stand gehört zu genau einem der vier
// Anzahlen-Filter — Offen, Erledigt, Storniert, Nicht abgeholt oder zugestellt —, dazu der Art-Filter.
// Reine Darstellung über die Liste des Servers (Regel 5 unberührt): kein Stand wird hier entschieden,
// nur zugeordnet. Erfundene Testdaten.

// Die erwartete Zuordnung je Zustand. Kommt ein Zustand dazu, fehlt er hier, und der Erschöpfungstest
// unten schlägt fehl, bis entschieden ist, unter welchem Filter er steht.
const EXPECTED: Readonly<Record<OrderStatus, DayFilterKey>> = {
  received: 'open',
  delivered: 'done',
  handed_over: 'done',
  cancelled: 'cancelled',
  ended_unpaid: 'unpaid',
};

const FILTER_KEYS: readonly DayFilterKey[] = ['open', 'done', 'cancelled', 'unpaid'];

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0f0f0f0f-0f0f-4f0f-8f0f-${String(idCounter).padStart(12, '0')}`;
}

function endOf(status: OrderStatus): Pick<DayOrderListItem, 'ended_at' | 'reason_code'> {
  if (status === 'received') return { ended_at: null, reason_code: null };
  if (status === 'cancelled') {
    return { ended_at: '2026-10-06T17:00:00.000Z', reason_code: 'kunde_abgesagt' };
  }
  if (status === 'ended_unpaid') {
    return { ended_at: '2026-10-06T17:00:00.000Z', reason_code: 'nicht_abgeholt' };
  }
  return { ended_at: '2026-10-06T17:00:00.000Z', reason_code: null };
}

function order(
  orderNumber: string,
  status: OrderStatus,
  orderType: OrderType = 'pickup',
): DayOrderListItem {
  return {
    id: nextId(),
    order_number: orderNumber,
    order_type: orderType,
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: '2026-10-06',
    received_at: '2026-10-06T16:00:00.000Z',
    due_at: null,
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address:
      orderType === 'delivery'
        ? { street: 'Musterweg', house_number: '12', city_district: null }
        : null,
    status,
    ...endOf(status),
  };
}

const numbers = (orders: readonly DayOrderListItem[]) => orders.map((o) => o.order_number);

describe('day-filters: filterKeyOf', () => {
  it('ordnet jeden Zustand des Schemas genau einem der vier Filter zu', () => {
    for (const status of OrderStatusSchema.options) {
      expect(EXPECTED[status], `Erwartung für ${status} fehlt`).toBeDefined();
      expect(filterKeyOf(status), status).toBe(EXPECTED[status]);
      expect(FILTER_KEYS).toContain(filterKeyOf(status));
    }
  });

  it('stellt offen, geliefert/übergeben, storniert und nicht abgeholt in getrennte Filter', () => {
    expect(filterKeyOf('received')).toBe('open');
    expect(filterKeyOf('delivered')).toBe('done');
    expect(filterKeyOf('handed_over')).toBe('done');
    expect(filterKeyOf('cancelled')).toBe('cancelled');
    expect(filterKeyOf('ended_unpaid')).toBe('unpaid');
  });
});

describe('day-filters: countByFilter', () => {
  it('zählt je Filter und unter „all" jede Bestellung genau einmal', () => {
    const orders = [
      order('1', 'received'),
      order('2', 'received'),
      order('3', 'delivered', 'delivery'),
      order('4', 'handed_over'),
      order('5', 'cancelled'),
      order('6', 'ended_unpaid'),
    ];

    expect(countByFilter(orders)).toEqual({
      all: 6,
      open: 2,
      done: 2,
      cancelled: 1,
      unpaid: 1,
    });
  });

  it('zählt eine leere Liste als lauter Nullen', () => {
    expect(countByFilter([])).toEqual({ all: 0, open: 0, done: 0, cancelled: 0, unpaid: 0 });
  });

  it('summiert die vier Filter immer zu „all", für jeden Zustand', () => {
    const orders = OrderStatusSchema.options.map((status, i) => order(String(i), status));
    const counts = countByFilter(orders);
    const sum = FILTER_KEYS.reduce((acc, key) => acc + counts[key], 0);

    expect(sum).toBe(counts.all);
    expect(counts.all).toBe(OrderStatusSchema.options.length);
  });
});

describe('day-filters: applyFilters', () => {
  const orders = [
    order('9006', 'received', 'delivery'),
    order('9005', 'cancelled', 'pickup'),
    order('9004', 'delivered', 'delivery'),
    order('9003', 'handed_over', 'takeaway'),
    order('9002', 'ended_unpaid', 'pickup'),
    order('9001', 'received', 'takeaway'),
  ];

  it('lässt mit „all" und „all" alles in der gegebenen Reihenfolge stehen', () => {
    expect(numbers(applyFilters(orders, { status: 'all', type: 'all' }))).toEqual([
      '9006',
      '9005',
      '9004',
      '9003',
      '9002',
      '9001',
    ]);
  });

  it('filtert nach Stand und behält die Reihenfolge', () => {
    expect(numbers(applyFilters(orders, { status: 'open', type: 'all' }))).toEqual([
      '9006',
      '9001',
    ]);
    expect(numbers(applyFilters(orders, { status: 'done', type: 'all' }))).toEqual([
      '9004',
      '9003',
    ]);
    expect(numbers(applyFilters(orders, { status: 'cancelled', type: 'all' }))).toEqual(['9005']);
    expect(numbers(applyFilters(orders, { status: 'unpaid', type: 'all' }))).toEqual(['9002']);
  });

  it('filtert nach jeder Bestellart', () => {
    const byType: Record<OrderType, readonly string[]> = {
      delivery: ['9006', '9004'],
      pickup: ['9005', '9002'],
      takeaway: ['9003', '9001'],
    };
    for (const type of OrderTypeSchema.options) {
      expect(numbers(applyFilters(orders, { status: 'all', type })), type).toEqual(byType[type]);
    }
  });

  it('kombiniert Stand und Art', () => {
    expect(numbers(applyFilters(orders, { status: 'open', type: 'takeaway' }))).toEqual(['9001']);
    expect(numbers(applyFilters(orders, { status: 'done', type: 'delivery' }))).toEqual(['9004']);
    expect(applyFilters(orders, { status: 'cancelled', type: 'delivery' })).toEqual([]);
  });

  it('verändert die übergebene Liste nicht', () => {
    const copy = [...orders];
    applyFilters(orders, { status: 'open', type: 'delivery' });
    expect(orders).toEqual(copy);
  });
});
