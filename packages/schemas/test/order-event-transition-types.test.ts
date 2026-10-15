import { describe, expect, it } from 'vitest';
// Die `OrderEventType`-Union kennt die vier End-/Storno-Ereignisse der Zustandsmaschine (K3):
// `order.delivered`, `order.handed_over`, `order.ended_unpaid`, `order.cancelled`.
// Verhaltenstest: diese vier sind gueltige Ereignisarten; `order.created` bleibt gueltig.
import { OrderEventInputSchema, OrderEventTypeSchema } from '@fluvo/schemas';

const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000001';

const TRANSITION_TYPES = [
  'order.delivered',
  'order.handed_over',
  'order.ended_unpaid',
  'order.cancelled',
] as const;

describe('OrderEventTypeSchema — transition events', () => {
  it.each(TRANSITION_TYPES)('accepts %s', (type) => {
    expect(OrderEventTypeSchema.safeParse(type).success).toBe(true);
  });

  it('still accepts order.created', () => {
    expect(OrderEventTypeSchema.safeParse('order.created').success).toBe(true);
  });

  it('rejects an unknown transition event type', () => {
    expect(OrderEventTypeSchema.safeParse('order.undelivered').success).toBe(false);
  });
});

describe('OrderEventInputSchema — transition events carry from/to in the payload', () => {
  it.each(TRANSITION_TYPES)('accepts a %s event bound to an order with from/to', (type) => {
    const result = OrderEventInputSchema.safeParse({
      type,
      order_id: ORDER_ID,
      actor: ACTOR,
      payload: { from: 'received', to: type.replace('order.', '') },
    });
    expect(result.success).toBe(true);
  });
});
