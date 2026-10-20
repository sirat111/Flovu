import { describe, expect, it } from 'vitest';
// Eingabe/Ergebnis von `closeBusinessDay` und die Ereignisart `business_day.closed`
// (FA-16 Schritt b, K3-T23/T24, ADR 0023 Punkt 5/6).
import {
  BusinessDateSchema,
  CloseBusinessDayErrorSchema,
  CloseBusinessDayInputSchema,
  CloseBusinessDayResultSchema,
  OrderEventInputSchema,
  OrderEventTypeSchema,
} from '@fluvo/schemas';

const CLOSING_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb501';
const ORDER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb001';
const SHIFT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbf01';
const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbba01';
const OWNER = 'user:0a11ce00-0000-4000-8000-0000000000b1';

const base = {
  business_date: '2026-10-08',
  role: 'owner',
  actor: OWNER,
  closed_by: USER_ID,
} as const;

describe('BusinessDateSchema', () => {
  it('accepts an ISO date', () => {
    expect(BusinessDateSchema.safeParse('2026-10-08').success).toBe(true);
    expect(BusinessDateSchema.safeParse('2026-10-20').success).toBe(true);
  });

  it('rejects a non-date string', () => {
    expect(BusinessDateSchema.safeParse('08.10.2026').success).toBe(false);
  });

  it('rejects a well-formed string that is not a real calendar date', () => {
    expect(BusinessDateSchema.safeParse('2026-13-45').success).toBe(false);
    expect(BusinessDateSchema.safeParse('2026-02-30').success).toBe(false);
  });
});

describe('CloseBusinessDayInputSchema — accepts the valid shape', () => {
  it('accepts an owner closing a business date', () => {
    expect(CloseBusinessDayInputSchema.safeParse(base).success).toBe(true);
  });
});

describe('CloseBusinessDayInputSchema — rejects invalid shapes (strict)', () => {
  it('rejects an unknown field', () => {
    expect(CloseBusinessDayInputSchema.safeParse({ ...base, surprise: true }).success).toBe(false);
  });

  it('rejects an invalid role', () => {
    expect(CloseBusinessDayInputSchema.safeParse({ ...base, role: 'driver' }).success).toBe(false);
  });
});

describe('CloseBusinessDayErrorSchema / ResultSchema', () => {
  it('accepts the fixed error set', () => {
    for (const error of ['forbidden', 'day_not_closable', 'invalid_input'] as const) {
      expect(CloseBusinessDayErrorSchema.safeParse(error).success).toBe(true);
    }
  });

  it('accepts an ok result with closing_id and changed', () => {
    expect(
      CloseBusinessDayResultSchema.safeParse({
        ok: true,
        business_date: '2026-10-08',
        closing_id: CLOSING_ID,
        changed: true,
      }).success,
    ).toBe(true);
  });

  it('accepts a day_not_closable result carrying only open_due_orders (non-empty, personenfrei IDs)', () => {
    expect(
      CloseBusinessDayResultSchema.safeParse({
        ok: false,
        error: 'day_not_closable',
        open_due_orders: [ORDER_ID],
      }).success,
    ).toBe(true);
  });

  it('rejects a day_not_closable result carrying an extra list (strict: only open_due_orders, ADR 0033)', () => {
    expect(
      CloseBusinessDayResultSchema.safeParse({
        ok: false,
        error: 'day_not_closable',
        open_due_orders: [ORDER_ID],
        unsettled_shifts: [SHIFT_ID],
      }).success,
    ).toBe(false);
  });

  it('rejects a day_not_closable result with EMPTY open_due_orders (min(1): mindestens eine offene Bestellung)', () => {
    expect(
      CloseBusinessDayResultSchema.safeParse({
        ok: false,
        error: 'day_not_closable',
        open_due_orders: [],
      }).success,
    ).toBe(false);
  });
});

describe('OrderEventTypeSchema — business_day.closed', () => {
  it('accepts business_day.closed', () => {
    expect(OrderEventTypeSchema.safeParse('business_day.closed').success).toBe(true);
  });

  it('accepts the closing event without an order_id (order_id null), payload personenfrei', () => {
    const result = OrderEventInputSchema.safeParse({
      type: 'business_day.closed',
      actor: OWNER,
      payload: { business_date: '2026-10-08', closing_id: CLOSING_ID },
    });
    expect(result.success).toBe(true);
  });
});
