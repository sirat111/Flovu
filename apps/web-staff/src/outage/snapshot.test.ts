import { describe, expect, it } from 'vitest';
import { OutageSnapshotSchema } from '@fluvo/schemas';
import { BINDING, CAPTURED_AT, DELIVERY, PICKUP, RESPONSE, SESSION } from './fixtures.test-support';
import { snapshotFromResponse } from './snapshot';

// Aus der Antwort des Servers wird der Datensatz auf dem Gerät. Die Projektion wählt jedes Feld einzeln aus:
// was nicht genannt ist, kommt nicht aufs Tablet, auch wenn der Server es einmal mitschicken sollte. Das
// Tablet rechnet nichts. Erfundene Testdaten.

const context = { session: SESSION, capturedAt: CAPTURED_AT, deviceBinding: BINDING };

describe('snapshotFromResponse', () => {
  it('builds a snapshot that passes the strict form', () => {
    const snapshot = snapshotFromResponse(RESPONSE, context);

    expect(OutageSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.capturedAt).toBe(CAPTURED_AT);
    expect(snapshot.signed_in_at).toBe(SESSION.signed_in_at);
    expect(snapshot.timezone).toBe(SESSION.timezone);
    expect(snapshot.business_date).toBe(RESPONSE.business_date);
    expect(snapshot.business_day_ends_at).toBe(RESPONSE.business_day_ends_at);
    expect(snapshot.device_binding).toBe(BINDING);
  });

  it('keeps every dish complete, with its note', () => {
    const snapshot = snapshotFromResponse(RESPONSE, context);

    expect(snapshot.orders[0]?.positions).toEqual(DELIVERY.positions);
    expect(snapshot.orders[0]?.positions[0]?.note).toBe('gut durchgebacken (erfunden)');
    expect(snapshot.orders[1]?.positions).toEqual(PICKUP.positions);
  });

  it('keeps the frozen offer name of a dish, and nothing more of the offer', () => {
    const offered = {
      ...RESPONSE,
      orders: [
        {
          ...DELIVERY,
          positions: DELIVERY.positions.map((position) => ({
            ...position,
            offer_name: 'Pizzatag (erfunden)',
            list_price_cents: 950,
          })),
        },
      ],
    };

    const snapshot = snapshotFromResponse(offered, context);

    expect(snapshot.orders[0]?.positions.map((position) => position.offer_name)).toEqual([
      'Pizzatag (erfunden)',
    ]);
    expect(JSON.stringify(snapshot)).not.toContain('list_price');
    expect(OutageSnapshotSchema.safeParse(snapshot).success).toBe(true);
  });

  it('keeps the order note', () => {
    const snapshot = snapshotFromResponse(RESPONSE, context);

    expect(snapshot.orders.map((order) => order.note)).toEqual([DELIVERY.note, null]);
  });

  it('takes the amount and the manual mark from the server word for word', () => {
    const snapshot = snapshotFromResponse(RESPONSE, context);

    expect(snapshot.orders.map((order) => [order.total_cents, order.manual_total])).toEqual([
      [DELIVERY.total_cents, false],
      [PICKUP.total_cents, true],
    ]);
  });

  it('never stores a name or a phone number, even if an answer carried them', () => {
    const carrying = {
      ...RESPONSE,
      contact_name: 'Erika (erfunden)',
      orders: [
        {
          ...DELIVERY,
          contact_name: 'Erika (erfunden)',
          contact_phone: '+49 30 23125 999',
          customer: { contact_name: 'Erika (erfunden)' },
          positions: DELIVERY.positions.map((position) => ({
            ...position,
            contact_name: 'Erika (erfunden)',
          })),
        },
      ],
    };

    const text = JSON.stringify(snapshotFromResponse(carrying, context));

    expect(text).not.toContain('Erika');
    expect(text).not.toContain('23125');
    expect(text).not.toContain('contact_');
    expect(text).not.toContain(SESSION.user.display_name);
    expect(text).not.toContain(SESSION.restaurant.name);
  });

  it('keeps incomplete orders and the truncation', () => {
    const incomplete = [
      {
        id: '77777777-7777-4777-8777-777777777777',
        order_number: '0422',
        business_date: '2026-10-06',
        problem: 'invalid_list_row',
      },
    ] as const;

    const snapshot = snapshotFromResponse(
      { ...RESPONSE, incomplete: [...incomplete], truncated: true },
      context,
    );

    expect(snapshot.incomplete).toEqual(incomplete);
    expect(snapshot.truncated).toBe(true);
  });

  it('writes an empty list as an empty snapshot', () => {
    const snapshot = snapshotFromResponse({ ...RESPONSE, orders: [] }, context);

    expect(snapshot.orders).toEqual([]);
    expect(OutageSnapshotSchema.safeParse(snapshot).success).toBe(true);
  });

  it('survives a round trip through the stored form', () => {
    const snapshot = snapshotFromResponse(RESPONSE, context);

    expect(OutageSnapshotSchema.parse(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
  });
});
