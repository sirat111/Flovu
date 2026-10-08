import { describe, expect, it } from 'vitest';
// AP-022, Plan B1: Die `OrderEventType`-Union waechst um die vier End-/Storno-Ereignisse der
// Zustandsmaschine (K3, architect-Entscheidung 7): `order.delivered`, `order.handed_over`,
// `order.ended_unpaid`, `order.cancelled`. Verhaltenstest: genau diese vier sind ab dieser Scheibe
// gueltige Ereignisarten; `order.created` (AP-017) bleibt gueltig. Rot aus dem richtigen Grund,
// solange die Union diese Arten nicht kennt (Phase 3 fuegt sie in order-event.ts hinzu).
import { OrderEventInputSchema, OrderEventTypeSchema } from '@fluvo/schemas';

const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000001';

const TRANSITION_TYPES = [
  'order.delivered',
  'order.handed_over',
  'order.ended_unpaid',
  'order.cancelled',
] as const;

describe('OrderEventTypeSchema — AP-022 transition events', () => {
  it.each(TRANSITION_TYPES)('accepts %s', (type) => {
    expect(OrderEventTypeSchema.safeParse(type).success).toBe(true);
  });

  it('still accepts order.created from AP-017', () => {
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
