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

// AP-023, Plan B1: Die `OrderEventType`-Union waechst um die zwei Aenderungs-Ereignisse (FA-11, K3,
// K5, ADR 0022): `order.amended` (jede Aenderung = neue Fassung, von/nach-Summe im Payload) und
// `order.reprint_decision` (die protokollierte Nachdruck-Wahl, FA-11 Runde 64). ROT AUS DEM RICHTIGEN
// GRUND, solange die Union diese Arten nicht kennt — Phase 3 fuegt sie in order-event.ts hinzu.
describe('OrderEventTypeSchema — AP-023 amend events', () => {
  it('accepts order.amended', () => {
    expect(OrderEventTypeSchema.safeParse('order.amended').success).toBe(true);
  });

  it('accepts order.reprint_decision', () => {
    expect(OrderEventTypeSchema.safeParse('order.reprint_decision').success).toBe(true);
  });

  it('accepts an order.amended event bound to an order with from/to totals (personenfrei)', () => {
    const result = OrderEventInputSchema.safeParse({
      type: 'order.amended',
      order_id: ORDER_ID,
      actor: 'user:0a11ce00-0000-4000-8000-000000000088',
      payload: {
        from_revision: 1,
        to_revision: 2,
        from_total_cents: 2500,
        to_total_cents: 3250,
      },
    });
    expect(result.success).toBe(true);
  });

  it('accepts an order.reprint_decision event (decision + from/to totals, personenfrei)', () => {
    const result = OrderEventInputSchema.safeParse({
      type: 'order.reprint_decision',
      order_id: ORDER_ID,
      actor: 'user:0a11ce00-0000-4000-8000-000000000088',
      payload: { decision: 'printed', from_total_cents: 2500, to_total_cents: 3250 },
    });
    expect(result.success).toBe(true);
  });
});
