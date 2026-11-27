import { describe, expect, it } from 'vitest';
import {
  HISTORY_EXCLUDED_EVENT_TYPES,
  OrderEventTypeSchema,
  OrderReprintedPayloadSchema,
  printCopiesFor,
  RequestReprintErrorSchema,
  RequestReprintInputSchema,
  RequestReprintResultSchema,
} from '@fluvo/schemas';

// Nachdruck eines Bons als ausdrueckliche Aktion des Personals je Exemplar (FA-06 4d, T9). Die Eingabe nennt
// Bestellung, Akteur, Exemplar und den Schluessel des Tipps; das Ereignis `order.reprinted` traegt nur das Exemplar.
// Bestellbezug, Akteur und Zeit stehen in der Ereigniszeile, nie Name, Rufnummer oder Adresse (Regel 8).
// Erfundene IDs.

const ORDER_ID = '86868686-8686-4686-8686-868686868686';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000086';
const base = {
  order_id: ORDER_ID,
  actor: ACTOR,
  copy_label: 'station',
  idempotency_key: 'reprint-tap-1',
} as const;

describe('order.reprinted as an event type', () => {
  it('is a known event type', () => {
    expect(OrderEventTypeSchema.safeParse('order.reprinted').success).toBe(true);
  });

  it('is not part of the order history yet, but decided as excluded', () => {
    expect(HISTORY_EXCLUDED_EVENT_TYPES).toContain('order.reprinted');
  });
});

describe('printCopiesFor — the copies an order type has (ADR 0008)', () => {
  it('a delivery has the station copy and the driver/customer copy', () => {
    expect(printCopiesFor('delivery')).toEqual(['station', 'fahrer_kunde']);
  });

  it('pickup and takeaway have a single copy', () => {
    expect(printCopiesFor('pickup')).toEqual(['single']);
    expect(printCopiesFor('takeaway')).toEqual(['single']);
  });
});

describe('RequestReprintInputSchema — accepts the valid shapes', () => {
  it.each(['station', 'fahrer_kunde', 'single'])('accepts the copy %s', (copy) => {
    expect(RequestReprintInputSchema.safeParse({ ...base, copy_label: copy }).success).toBe(true);
  });
});

describe('RequestReprintInputSchema — rejects invalid shapes', () => {
  it('requires the idempotency key: a double tap must count once', () => {
    const { idempotency_key, ...withoutKey } = base;
    void idempotency_key;
    expect(RequestReprintInputSchema.safeParse(withoutKey).success).toBe(false);
  });

  it('requires the copy: a reprint is always one copy, never all at once', () => {
    const { copy_label, ...withoutCopy } = base;
    void copy_label;
    expect(RequestReprintInputSchema.safeParse(withoutCopy).success).toBe(false);
  });

  it('rejects an unknown copy', () => {
    expect(RequestReprintInputSchema.safeParse({ ...base, copy_label: 'kitchen' }).success).toBe(
      false,
    );
  });

  it('rejects an order id that is not a uuid', () => {
    expect(RequestReprintInputSchema.safeParse({ ...base, order_id: '42' }).success).toBe(false);
  });

  it('rejects a name as actor', () => {
    expect(RequestReprintInputSchema.safeParse({ ...base, actor: 'Mustermann' }).success).toBe(
      false,
    );
  });

  it('rejects a phone number as idempotency key', () => {
    expect(
      RequestReprintInputSchema.safeParse({ ...base, idempotency_key: '+49 30 23125 086' }).success,
    ).toBe(false);
  });

  it.each([
    ['an unknown field', { surprise: true }],
    ['a tenant', { tenant_id: ORDER_ID }],
    ['a status', { status: 'received' }],
    ['a bon type', { bon_type: 'reprint' }],
    ['a contact name', { contact_name: 'Testkundin (erfunden)' }],
    ['a contact phone', { contact_phone: '+49 30 23125 086' }],
    ['a note', { note: 'bitte klingeln (erfunden)' }],
  ])('rejects %s (strict)', (_, extra) => {
    expect(RequestReprintInputSchema.safeParse({ ...base, ...extra }).success).toBe(false);
  });
});

describe('OrderReprintedPayloadSchema — the payload carries only the copy', () => {
  it('accepts the copy alone', () => {
    expect(OrderReprintedPayloadSchema.safeParse({ copy_label: 'fahrer_kunde' }).success).toBe(
      true,
    );
  });

  it('has the copy as its only field', () => {
    expect(Object.keys(OrderReprintedPayloadSchema.shape)).toEqual(['copy_label']);
  });

  it('requires the copy', () => {
    expect(OrderReprintedPayloadSchema.safeParse({}).success).toBe(false);
  });

  it.each([
    ['an unknown field', { surprise: true }],
    ['a contact name', { contact_name: 'Testkundin (erfunden)' }],
    ['a contact phone', { contact_phone: '+49 30 23125 086' }],
    ['a street', { delivery_street: 'Teststrasse (erfunden)' }],
    ['an actor name', { actor_name: 'Mustermann' }],
  ])('rejects %s (strict, never personal data)', (_, extra) => {
    expect(OrderReprintedPayloadSchema.safeParse({ copy_label: 'single', ...extra }).success).toBe(
      false,
    );
  });
});

describe('RequestReprintErrorSchema / RequestReprintResultSchema', () => {
  it('names every expected refusal', () => {
    expect([...RequestReprintErrorSchema.options].sort()).toEqual(
      [
        'copy_not_for_order_type',
        'idempotency_key_reused',
        'invalid_input',
        'not_acknowledged',
        'not_found',
        'order_cancelled',
        'replay_mismatch',
      ].sort(),
    );
  });

  it('accepts an ok result with changed', () => {
    expect(RequestReprintResultSchema.safeParse({ ok: true, changed: true }).success).toBe(true);
    expect(RequestReprintResultSchema.safeParse({ ok: true, changed: false }).success).toBe(true);
  });

  it('accepts a typed refusal', () => {
    expect(
      RequestReprintResultSchema.safeParse({ ok: false, error: 'order_cancelled' }).success,
    ).toBe(true);
  });

  it('names the field of the branch chosen by ok when a result does not fit', () => {
    const refusal = RequestReprintResultSchema.safeParse({ ok: false, error: 'printer_busy' });
    const success = RequestReprintResultSchema.safeParse({ ok: true });

    expect(refusal.error?.issues.map((issue) => issue.path)).toEqual([['error']]);
    expect(success.error?.issues.map((issue) => issue.path)).toEqual([['changed']]);
  });

  it('rejects an unknown refusal and extra fields', () => {
    expect(RequestReprintResultSchema.safeParse({ ok: false, error: 'printer_busy' }).success).toBe(
      false,
    );
    expect(
      RequestReprintResultSchema.safeParse({ ok: true, changed: true, print_job_id: ORDER_ID })
        .success,
    ).toBe(false);
  });
});
