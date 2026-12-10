import { describe, expect, it } from 'vitest';
import type { OpenOrderListItem, OrderDetail } from '@fluvo/schemas';
import { needsAcknowledgement } from './needs-ack';

// Wer quittiert werden muss, entscheidet allein das Merkmal `acknowledged` vom Server (ADR 0010): der
// Eingang legt Bestellungen von Hand schon quittiert an, der Kanal spielt in der App deshalb keine
// Rolle mehr. Die Regel steht an genau dieser einen Stelle; Leiste, Spalten und Blatt fragen nur sie.

function listItem(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000001',
    order_number: '0501',
    order_type: 'delivery',
    channel: 'voice',
    acknowledged: false,
    is_preorder: false,
    business_date: '2026-10-06',
    received_at: '2026-10-06T16:05:00.000Z',
    due_at: null,
    contact_name: 'Erika Beispiel (erfunden)',
    total_cents: 2340,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: { street: 'Musterweg', house_number: '12', city_district: null },
    ...overrides,
  };
}

function detail(overrides: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000002',
    order_number: '0502',
    order_type: 'pickup',
    status: 'received',
    channel: 'voice',
    acknowledged: false,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: '2026-10-06',
    received_at: '2026-10-06T16:10:00.000Z',
    due_at: null,
    subtotal_cents: 895,
    total_cents: 895,
    manual_total: null,
    combo_groups: [],
    positions: [],
    customer: null,
    delivery: null,
    ended_at: null,
    reason_code: null,
    ...overrides,
  };
}

describe('needsAcknowledgement', () => {
  it('verlangt das Quittieren bei einer unquittierten KI-Bestellung', () => {
    expect(needsAcknowledgement(listItem({ channel: 'voice', acknowledged: false }))).toBe(true);
  });

  it('verlangt es nicht bei einer quittierten KI-Bestellung', () => {
    expect(needsAcknowledgement(listItem({ channel: 'voice', acknowledged: true }))).toBe(false);
  });

  it('richtet sich nur nach dem Merkmal, nicht nach dem Kanal', () => {
    expect(needsAcknowledgement(listItem({ channel: 'manual', acknowledged: false }))).toBe(true);
    expect(needsAcknowledgement(listItem({ channel: 'manual', acknowledged: true }))).toBe(false);
  });

  it('gilt gleich für Listenzeile und Detail', () => {
    expect(needsAcknowledgement(detail({ acknowledged: false }))).toBe(true);
    expect(needsAcknowledgement(detail({ acknowledged: true }))).toBe(false);
  });

  it('gilt für jede Bestellart', () => {
    for (const order_type of ['delivery', 'pickup', 'takeaway'] as const) {
      expect(needsAcknowledgement(detail({ order_type, acknowledged: false }))).toBe(true);
    }
  });
});
