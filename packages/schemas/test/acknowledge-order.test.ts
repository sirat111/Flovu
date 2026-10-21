import { describe, expect, it } from 'vitest';
// Quittieren ist ein Merkmal (`orders.acknowledged`), kein Zustand (ADR 0010, ADR 0015). Eingabe des
// Kern-Befehls `acknowledgeOrder`, sein typisiertes Ergebnis, der strenge Route-Body und die neue
// Ereignisart `order.acknowledged`. Rolle und Akteur setzt der Server aus der Sitzung, der Body kennt
// nur einen optionalen Idempotenz-Schluessel. Eine Zeitwahl (`confirmed_minutes`) gibt es noch nicht.
import {
  AcknowledgeOrderBodySchema,
  AcknowledgeOrderInputSchema,
  AcknowledgeOrderResultSchema,
  OrderEventTypeSchema,
} from '@fluvo/schemas';

// Erfundene, erkennbar unechte IDs.
const ORDER_ID = '55555555-5555-4555-8555-555555555555';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000068';

const base = { order_id: ORDER_ID, role: 'annahme', actor: ACTOR } as const;

describe('AcknowledgeOrderInputSchema', () => {
  it('accepts order_id, role and actor, with or without an idempotency_key', () => {
    expect(AcknowledgeOrderInputSchema.safeParse(base).success).toBe(true);
    expect(AcknowledgeOrderInputSchema.safeParse({ ...base, role: 'owner' }).success).toBe(true);
    expect(
      AcknowledgeOrderInputSchema.safeParse({ ...base, idempotency_key: 'ack-dev-1' }).success,
    ).toBe(true);
  });

  it('rejects a missing or malformed order_id', () => {
    expect(AcknowledgeOrderInputSchema.safeParse({ role: 'annahme', actor: ACTOR }).success).toBe(
      false,
    );
    expect(AcknowledgeOrderInputSchema.safeParse({ ...base, order_id: 'not-a-uuid' }).success).toBe(
      false,
    );
  });

  it('rejects an actor that is a name instead of an id, and an unknown role', () => {
    expect(AcknowledgeOrderInputSchema.safeParse({ ...base, actor: 'Mustermann' }).success).toBe(
      false,
    );
    expect(AcknowledgeOrderInputSchema.safeParse({ ...base, role: 'chef' }).success).toBe(false);
  });

  it('is strict: confirmed_minutes, acknowledged and unknown fields are rejected', () => {
    for (const extra of [{ confirmed_minutes: 20 }, { acknowledged: true }, { surprise: 1 }]) {
      expect(AcknowledgeOrderInputSchema.safeParse({ ...base, ...extra }).success).toBe(false);
    }
  });
});

describe('AcknowledgeOrderResultSchema', () => {
  it('accepts the success shape with changed true and false', () => {
    expect(
      AcknowledgeOrderResultSchema.safeParse({ ok: true, acknowledged: true, changed: true })
        .success,
    ).toBe(true);
    expect(
      AcknowledgeOrderResultSchema.safeParse({ ok: true, acknowledged: true, changed: false })
        .success,
    ).toBe(true);
  });

  it('accepts exactly the errors not_found, not_open and invalid_input', () => {
    for (const error of ['not_found', 'not_open', 'invalid_input']) {
      expect(AcknowledgeOrderResultSchema.safeParse({ ok: false, error }).success).toBe(true);
    }
    for (const error of ['forbidden', 'invalid_transition', 'closed']) {
      expect(AcknowledgeOrderResultSchema.safeParse({ ok: false, error }).success).toBe(false);
    }
  });

  it('rejects a success that reports acknowledged:false or lacks changed', () => {
    expect(
      AcknowledgeOrderResultSchema.safeParse({ ok: true, acknowledged: false, changed: true })
        .success,
    ).toBe(false);
    expect(AcknowledgeOrderResultSchema.safeParse({ ok: true, acknowledged: true }).success).toBe(
      false,
    );
  });

  it('is strict on both branches (no extra data leaks through the result)', () => {
    expect(
      AcknowledgeOrderResultSchema.safeParse({
        ok: true,
        acknowledged: true,
        changed: true,
        status: 'received',
      }).success,
    ).toBe(false);
    expect(
      AcknowledgeOrderResultSchema.safeParse({ ok: false, error: 'not_found', tenant_id: ORDER_ID })
        .success,
    ).toBe(false);
  });
});

describe('AcknowledgeOrderBodySchema (POST /orders/:id/acknowledge)', () => {
  it('accepts an empty body and a body with only an idempotency_key', () => {
    expect(AcknowledgeOrderBodySchema.safeParse({}).success).toBe(true);
    expect(AcknowledgeOrderBodySchema.safeParse({ idempotency_key: 'ack-dev-2' }).success).toBe(
      true,
    );
  });

  it('rejects every field the server sets itself or that does not exist', () => {
    const foreign: ReadonlyArray<Record<string, unknown>> = [
      { acknowledged: true },
      { tenant_id: ORDER_ID },
      { role: 'owner' },
      { actor: ACTOR },
      { order_id: ORDER_ID },
      { confirmed_minutes: 20 },
      { surprise: 1 },
    ];
    for (const extra of foreign) {
      expect(AcknowledgeOrderBodySchema.safeParse(extra).success, JSON.stringify(extra)).toBe(
        false,
      );
    }
  });
});

describe('OrderEventTypeSchema knows order.acknowledged', () => {
  it('accepts order.acknowledged as an event type', () => {
    expect(OrderEventTypeSchema.safeParse('order.acknowledged').success).toBe(true);
  });
});
