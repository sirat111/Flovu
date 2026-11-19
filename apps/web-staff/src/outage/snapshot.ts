import {
  OUTAGE_SNAPSHOT_VERSION,
  type OutageOrder,
  type OutageOrdersResponse,
  type OutagePosition,
  type OutageSnapshot,
  type SessionInfo,
} from '@fluvo/schemas';

// Aus der Antwort des Servers wird der Datensatz auf dem Gerät. Jedes Feld ist einzeln genannt: was hier nicht
// steht, kommt nicht aufs Tablet, auch wenn der Server es einmal mitschicken sollte. Beträge wandern unverändert
// durch, das Tablet rechnet nichts (Regel 5).

function positionOf(position: OutagePosition): OutagePosition {
  return {
    position_no: position.position_no,
    quantity: position.quantity,
    item_number: position.item_number,
    item_name: position.item_name,
    variant_name: position.variant_name,
    choices: position.choices,
    extras: position.extras,
    included_extras: position.included_extras,
    removals: position.removals,
    note: position.note,
    offer_name: position.offer_name,
  };
}

function orderOf({
  id,
  order_number,
  order_type,
  acknowledged,
  business_date,
  received_at,
  total_cents,
  manual_total,
  delivery_address,
  delivery_address_pending,
  note,
  positions,
  combo_groups,
}: OutageOrder): OutageOrder {
  return {
    id,
    order_number,
    order_type,
    acknowledged,
    business_date,
    received_at,
    total_cents,
    manual_total,
    delivery_address:
      delivery_address === null
        ? null
        : {
            street: delivery_address.street,
            house_number: delivery_address.house_number,
            city_district: delivery_address.city_district,
          },
    delivery_address_pending,
    note,
    positions: positions.map(positionOf),
    combo_groups: combo_groups.map((group) => ({
      group_no: group.group_no,
      name: group.name,
      position_nos: group.position_nos,
    })),
  };
}

export interface SnapshotContext {
  // Von der Sitzung nur, was der Stand braucht: Name und Restaurant der Sitzung bleiben außen vor.
  readonly session: Pick<SessionInfo, 'signed_in_at' | 'timezone'>;
  readonly capturedAt: string;
  readonly deviceBinding: string;
}

export function snapshotFromResponse(
  response: OutageOrdersResponse,
  { session, capturedAt, deviceBinding }: SnapshotContext,
): OutageSnapshot {
  return {
    version: OUTAGE_SNAPSHOT_VERSION,
    tenant_id: response.tenant_id,
    device_binding: deviceBinding,
    capturedAt,
    signed_in_at: session.signed_in_at,
    timezone: session.timezone,
    business_date: response.business_date,
    business_day_ends_at: response.business_day_ends_at,
    orders: response.orders.map(orderOf),
    incomplete: response.incomplete.map((item) => ({
      id: item.id,
      order_number: item.order_number,
      business_date: item.business_date,
      problem: item.problem,
    })),
    truncated: response.truncated,
  };
}
