import type { DayOrderListItem, OrderStatus, OrderType } from '@fluvo/schemas';

// Filter der Seite „Heute“: jeder Stand gehört zu genau einem der vier Anzahlen-Filter, dazu kommt die
// Bestellart. Reine Darstellung über die Liste des Servers — hier wird kein Stand entschieden, nur
// zugeordnet (Regel 5).

export type DayFilterKey = 'open' | 'done' | 'cancelled' | 'unpaid';
export type StatusFilter = 'all' | DayFilterKey;
export type TypeFilter = 'all' | OrderType;

export interface DayFilters {
  readonly status: StatusFilter;
  readonly type: TypeFilter;
}

// `Record` über die Status-Union: kommt ein Zustand dazu, meldet der Typprüfer, dass er noch keinem
// Filter zugeordnet ist.
const FILTER_OF: Readonly<Record<OrderStatus, DayFilterKey>> = {
  received: 'open',
  delivered: 'done',
  handed_over: 'done',
  cancelled: 'cancelled',
  ended_unpaid: 'unpaid',
};

export function filterKeyOf(status: OrderStatus): DayFilterKey {
  return FILTER_OF[status];
}

export function countByFilter(
  orders: readonly DayOrderListItem[],
): Readonly<Record<StatusFilter, number>> {
  const counts: Record<StatusFilter, number> = {
    all: 0,
    open: 0,
    done: 0,
    cancelled: 0,
    unpaid: 0,
  };
  for (const order of orders) {
    counts.all += 1;
    counts[filterKeyOf(order.status)] += 1;
  }
  return counts;
}

export function applyFilters(
  orders: readonly DayOrderListItem[],
  filters: DayFilters,
): readonly DayOrderListItem[] {
  return orders.filter(
    (order) =>
      (filters.type === 'all' || order.order_type === filters.type) &&
      (filters.status === 'all' || filterKeyOf(order.status) === filters.status),
  );
}
