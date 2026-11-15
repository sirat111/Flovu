import { describe, expect, it } from 'vitest';
import {
  MAX_REVIEW_INCOMPLETE_ORDERS,
  OrderEventTypeSchema,
  OWNER_LOG_AREA,
  OwnerLogChangeSchema,
  OwnerLogEntrySchema,
  OwnerLogEventTypeSchema,
  ReviewIncompleteOrdersBodySchema,
  ReviewIncompleteOrdersInputSchema,
  ReviewIncompleteOrdersResultSchema,
} from '@fluvo/schemas';

// „Gesehen“ an einem Hinweis auf unvollständig gespeicherte, schon beendete Bestellungen (ADR 0041, ADR 0052): je
// Bestellung ein eigenes Ereignis `order.incomplete_reviewed`, das nur IDs trägt. Der Body der Route kennt nur die
// Bestell-IDs; Rolle und Akteur setzt der Server aus der Sitzung. Im Protokoll steht es im Bereich „Bestellungen“.
// Erfundene IDs.

const ID_1 = 'aaaaaaaa-0000-4000-8000-000000000101';
const ID_2 = 'aaaaaaaa-0000-4000-8000-000000000102';
const OWNER = 'user:aaaaaaaa-0000-4000-8000-0000000000f1';

function idsOf(count: number): string[] {
  return Array.from(
    { length: count },
    (_, i) => `aaaaaaaa-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
  );
}

describe('order.incomplete_reviewed as an event type', () => {
  it('is a known type of the event log', () => {
    expect(OrderEventTypeSchema.safeParse('order.incomplete_reviewed').success).toBe(true);
  });

  it('stands in the owner log, in the area of orders', () => {
    expect(OwnerLogEventTypeSchema.safeParse('order.incomplete_reviewed').success).toBe(true);
    expect(OWNER_LOG_AREA['order.incomplete_reviewed']).toBe('orders');
  });

  it('is a row of the owner log with the order only by ID and number', () => {
    const change = { type: 'order.incomplete_reviewed', order: { id: ID_1, number: '0412' } };
    expect(OwnerLogChangeSchema.safeParse(change).success).toBe(true);
    expect(
      OwnerLogChangeSchema.safeParse({ ...change, order: { id: ID_1, number: null } }).success,
    ).toBe(true);
    // Nie mehr als die Bestellung: kein Name, keine Problemart, kein Betrag.
    expect(
      OwnerLogChangeSchema.safeParse({ ...change, contact_name: 'Gast (erfunden)' }).success,
    ).toBe(false);
    expect(
      OwnerLogEntrySchema.safeParse({
        id: ID_2,
        at: '2026-10-06T10:00:00.000Z',
        area: 'orders',
        actor: { kind: 'staff', name: 'Sven (erfunden)', role: 'owner' },
        warning_confirmed: false,
        change,
      }).success,
    ).toBe(true);
  });
});

describe('ReviewIncompleteOrdersBodySchema', () => {
  it('takes the order IDs of one note', () => {
    expect(ReviewIncompleteOrdersBodySchema.parse({ order_ids: [ID_1, ID_2] })).toEqual({
      order_ids: [ID_1, ID_2],
    });
  });

  it('refuses an empty list, a list over the limit and the same order twice', () => {
    expect(ReviewIncompleteOrdersBodySchema.safeParse({ order_ids: [] }).success).toBe(false);
    expect(
      ReviewIncompleteOrdersBodySchema.safeParse({ order_ids: idsOf(MAX_REVIEW_INCOMPLETE_ORDERS) })
        .success,
    ).toBe(true);
    expect(
      ReviewIncompleteOrdersBodySchema.safeParse({
        order_ids: idsOf(MAX_REVIEW_INCOMPLETE_ORDERS + 1),
      }).success,
    ).toBe(false);
    expect(ReviewIncompleteOrdersBodySchema.safeParse({ order_ids: [ID_1, ID_1] }).success).toBe(
      false,
    );
  });

  it('refuses what is not an order ID', () => {
    expect(ReviewIncompleteOrdersBodySchema.safeParse({ order_ids: ['0412'] }).success).toBe(false);
    expect(ReviewIncompleteOrdersBodySchema.safeParse({}).success).toBe(false);
  });

  it('never takes role, actor or tenant from the client', () => {
    for (const extra of [
      { role: 'owner' },
      { actor: OWNER },
      { tenant_id: 'aaaaaaaa-0000-4000-8000-0000000000aa' },
    ]) {
      expect(
        ReviewIncompleteOrdersBodySchema.safeParse({ order_ids: [ID_1], ...extra }).success,
      ).toBe(false);
    }
  });
});

describe('ReviewIncompleteOrdersInputSchema', () => {
  it('carries the IDs, the role and the actor the server sets', () => {
    const input = { order_ids: [ID_1], role: 'owner', actor: OWNER };
    expect(ReviewIncompleteOrdersInputSchema.parse(input)).toEqual(input);
    expect(
      ReviewIncompleteOrdersInputSchema.safeParse({ ...input, note: 'frei (erfunden)' }).success,
    ).toBe(false);
  });
});

describe('ReviewIncompleteOrdersResultSchema', () => {
  it('knows success with or without a change and the expected refusals', () => {
    for (const result of [
      { ok: true, changed: true },
      { ok: true, changed: false },
      { ok: false, error: 'forbidden' },
      { ok: false, error: 'not_found' },
      { ok: false, error: 'still_open' },
      { ok: false, error: 'not_incomplete' },
      { ok: false, error: 'invalid_input' },
    ]) {
      expect(
        ReviewIncompleteOrdersResultSchema.safeParse(result).success,
        JSON.stringify(result),
      ).toBe(true);
    }
  });

  it('refuses an unknown refusal and extra fields', () => {
    expect(ReviewIncompleteOrdersResultSchema.safeParse({ ok: false, error: 'gone' }).success).toBe(
      false,
    );
    expect(
      ReviewIncompleteOrdersResultSchema.safeParse({ ok: true, changed: true, count: 2 }).success,
    ).toBe(false);
  });
});
