import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer das OrderEvent-Schema (AP-017). Die Zod-Union ist der Grenzschutz fuer
// die Ereignisart: im Umfang dieser Scheibe nur `order.created` (mit Bestellbezug) und
// `consent.recorded` (ohne Bestellbezug). Unbekannte Arten werden abgelehnt (architect-Entscheidung 3).
// Der Akteur ist eine reine ID. Rot aus dem richtigen Grund, solange `@fluvo/schemas` kein
// `OrderEventInputSchema` / `OrderEventTypeSchema` exportiert (Phase 3).
import { OrderEventInputSchema, OrderEventTypeSchema } from '@fluvo/schemas';

// Erfundene, erkennbar unechte IDs.
const ORDER_ID = '33333333-3333-4333-8333-333333333333';

describe('OrderEventTypeSchema', () => {
  it('accepts the event types of this slice (order.created, consent.recorded)', () => {
    expect(OrderEventTypeSchema.safeParse('order.created').success).toBe(true);
    expect(OrderEventTypeSchema.safeParse('consent.recorded').success).toBe(true);
  });

  it('rejects an unknown event type', () => {
    expect(OrderEventTypeSchema.safeParse('order.teleported').success).toBe(false);
  });
});

describe('OrderEventInputSchema', () => {
  it('accepts an order.created event bound to an order, actor voice', () => {
    const result = OrderEventInputSchema.safeParse({
      type: 'order.created',
      order_id: ORDER_ID,
      actor: 'voice',
      payload: { from: null, to: 'received' },
    });
    expect(result.success).toBe(true);
  });

  it('accepts a consent.recorded event without an order_id', () => {
    const result = OrderEventInputSchema.safeParse({
      type: 'consent.recorded',
      actor: 'system',
      payload: { question_version: 1, answer: true },
    });
    expect(result.success).toBe(true);
  });

  it('rejects an event with an unknown type', () => {
    const result = OrderEventInputSchema.safeParse({
      type: 'order.teleported',
      order_id: ORDER_ID,
      actor: 'system',
    });
    expect(result.success).toBe(false);
  });

  it('rejects an event with an invalid actor', () => {
    const result = OrderEventInputSchema.safeParse({
      type: 'order.created',
      order_id: ORDER_ID,
      actor: 'boss',
    });
    expect(result.success).toBe(false);
  });
});
