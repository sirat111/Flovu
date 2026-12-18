import {
  OpenOrderListItemSchema,
  OrderEventTypeSchema,
  RecordUnacknowledgedPrintInputSchema,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Druck ohne Quittieren (FA-06 2a): die Ereignisart, die Eingabe des Kern-Befehls und das Merkmal der offenen Liste. Die
// Eingabe nennt nur die Bestellung; der Akteur ist immer das System. Das Merkmal ist `true` oder fehlt. Erfundene Daten.

const ORDER_ID = '55555555-5555-4555-8555-5555555552f9';

const LISTED = {
  id: ORDER_ID,
  order_number: '0229',
  order_type: 'pickup',
  channel: 'voice',
  acknowledged: false,
  is_preorder: false,
  business_date: '2026-10-06',
  received_at: '2026-10-06T10:00:00.000Z',
  due_at: null,
  contact_name: 'Testkunde Frist (erfunden)',
  total_cents: 1500,
  manual_total: false,
  delivery_address: null,
  delivery_address_pending: false,
} as const;

describe('the print of an unacknowledged order', () => {
  it('has its own event type', () => {
    expect(OrderEventTypeSchema.safeParse('order.printed_unacknowledged').success).toBe(true);
  });

  it('the input is the order alone; an actor, a role or a key is rejected', () => {
    const input = { order_id: ORDER_ID };
    expect(RecordUnacknowledgedPrintInputSchema.safeParse(input).success).toBe(true);
    for (const extra of [
      { actor: 'system' },
      { role: 'annahme' },
      { idempotency_key: 'frist-1' },
      { channel: 'voice' },
    ]) {
      expect(RecordUnacknowledgedPrintInputSchema.safeParse({ ...input, ...extra }).success).toBe(
        false,
      );
    }
    for (const broken of [{}, { order_id: 'not-a-uuid' }, null]) {
      expect(RecordUnacknowledgedPrintInputSchema.safeParse(broken).success).toBe(false);
    }
  });

  it('an open order carries the flag as true or not at all', () => {
    expect(OpenOrderListItemSchema.safeParse(LISTED).success).toBe(true);
    expect(
      OpenOrderListItemSchema.safeParse({ ...LISTED, printed_unacknowledged: true }).success,
    ).toBe(true);
    for (const value of [false, null, 'true']) {
      expect(
        OpenOrderListItemSchema.safeParse({ ...LISTED, printed_unacknowledged: value }).success,
      ).toBe(false);
    }
  });
});
