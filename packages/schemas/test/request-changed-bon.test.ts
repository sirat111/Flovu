import { describe, expect, it } from 'vitest';
import {
  AmendOrderResponseSchema,
  HISTORY_EXCLUDED_EVENT_TYPES,
  OnlyCopySchema,
  OrderChangedBonRequestedPayloadSchema,
  OrderEventTypeSchema,
  RequestChangedBonBodySchema,
  RequestChangedBonErrorSchema,
  RequestChangedBonInputSchema,
  RequestChangedBonRefusalSchema,
  RequestChangedBonResponseSchema,
  RequestChangedBonResultSchema,
} from '@fluvo/schemas';

// Geänderter Bon auf Wunsch des Personals (FA-06 4e, FA-11): Nach einer Änderung, deren alter Bon schon in der Küche
// liegt, tippt die Annahme „Geänderten Bon drucken“. Die Eingabe nennt Bestellung, Akteur, die Fassung, die sie gerade
// gespeichert hat, und den Schlüssel des Tipps; das Ereignis `order.changed_bon_requested` trägt nur die Fassung.
// Nach dem Ändern sagt die Antwort je Exemplar, wo der Bon steht. Erfundene IDs.

const ORDER_ID = '87878787-8787-4787-8787-878787878787';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000087';
const base = {
  order_id: ORDER_ID,
  actor: ACTOR,
  revision: 2,
  idempotency_key: 'changed-bon-tap-1',
} as const;

describe('order.changed_bon_requested as an event type', () => {
  it('is a known event type', () => {
    expect(OrderEventTypeSchema.safeParse('order.changed_bon_requested').success).toBe(true);
  });

  it('is not part of the order history: it is a print question, not a step of the order', () => {
    expect(HISTORY_EXCLUDED_EVENT_TYPES).toContain('order.changed_bon_requested');
  });
});

describe('RequestChangedBonInputSchema', () => {
  it('accepts order, actor, revision and key', () => {
    expect(RequestChangedBonInputSchema.safeParse(base).success).toBe(true);
  });

  it('requires the key: a double tap must count once', () => {
    const { idempotency_key: _key, ...withoutKey } = base;
    expect(RequestChangedBonInputSchema.safeParse(withoutKey).success).toBe(false);
  });

  it('requires a positive whole revision', () => {
    for (const revision of [0, -1, 1.5, '2', undefined]) {
      expect(RequestChangedBonInputSchema.safeParse({ ...base, revision }).success).toBe(false);
    }
  });

  it('takes no copy: a changed bon goes to every copy of the order type', () => {
    expect(RequestChangedBonInputSchema.safeParse({ ...base, copy_label: 'station' }).success).toBe(
      false,
    );
  });

  it('the server may narrow it to the driver copy, never to the kitchen copy', () => {
    expect(
      RequestChangedBonInputSchema.safeParse({ ...base, only_copy: 'fahrer_kunde' }).success,
    ).toBe(true);
    expect(RequestChangedBonInputSchema.safeParse({ ...base, only_copy: 'station' }).success).toBe(
      false,
    );
  });

  it('the body of the route cannot narrow the copies: that is for the server to decide', () => {
    expect(
      RequestChangedBonBodySchema.safeParse({
        revision: 2,
        idempotency_key: 'k-1',
        only_copy: 'fahrer_kunde',
      }).success,
    ).toBe(false);
  });

  it('the body of the route has neither order nor actor', () => {
    expect(
      RequestChangedBonBodySchema.safeParse({ revision: 2, idempotency_key: 'k-1' }).success,
    ).toBe(true);
    expect(
      RequestChangedBonBodySchema.safeParse({
        revision: 2,
        idempotency_key: 'k-1',
        actor: ACTOR,
      }).success,
    ).toBe(false);
    expect(
      RequestChangedBonBodySchema.safeParse({
        revision: 2,
        idempotency_key: 'k-1',
        order_id: ORDER_ID,
      }).success,
    ).toBe(false);
  });
});

describe('OrderChangedBonRequestedPayloadSchema — the payload carries the revision and at most a copy code', () => {
  it('accepts the revision alone, and the revision with the driver copy', () => {
    expect(OrderChangedBonRequestedPayloadSchema.safeParse({ revision: 3 }).success).toBe(true);
    expect(
      OrderChangedBonRequestedPayloadSchema.safeParse({ revision: 3, only_copy: 'fahrer_kunde' })
        .success,
    ).toBe(true);
    expect(Object.keys(OrderChangedBonRequestedPayloadSchema.shape)).toEqual([
      'revision',
      'only_copy',
    ]);
  });

  it('rejects anything else', () => {
    expect(
      OrderChangedBonRequestedPayloadSchema.safeParse({ revision: 3, total_cents: 100 }).success,
    ).toBe(false);
  });
});

describe('RequestChangedBonResultSchema and the answer of the route', () => {
  it('names every refusal of the command', () => {
    expect([...RequestChangedBonErrorSchema.options].sort()).toEqual(
      [
        'idempotency_key_reused',
        'invalid_input',
        'not_acknowledged',
        'not_found',
        'order_cancelled',
        'order_ended',
        'replay_mismatch',
        'revision_changed',
      ].sort(),
    );
  });

  it('accepts ok with changed and a typed refusal, nothing else', () => {
    expect(RequestChangedBonResultSchema.safeParse({ ok: true, changed: true }).success).toBe(true);
    expect(
      RequestChangedBonResultSchema.safeParse({ ok: false, error: 'revision_changed' }).success,
    ).toBe(true);
    expect(
      RequestChangedBonResultSchema.safeParse({ ok: false, error: 'printer_busy' }).success,
    ).toBe(false);
  });

  it('the route answers requested or one of its refusals', () => {
    expect([...RequestChangedBonRefusalSchema.options].sort()).toEqual(
      [
        'bon_waiting',
        'changed_bon_copy_busy',
        'idempotency_key_reused',
        'no_printer',
        'not_acknowledged',
        'nothing_printed',
        'order_cancelled',
        'order_ended',
        'replay_mismatch',
        'request_in_progress',
        'revision_changed',
      ].sort(),
    );
    expect(RequestChangedBonResponseSchema.safeParse({ ok: true, requested: true }).success).toBe(
      true,
    );
    expect(
      RequestChangedBonResponseSchema.safeParse({ ok: false, error: 'nothing_printed' }).success,
    ).toBe(true);
    expect(
      RequestChangedBonResponseSchema.safeParse({ ok: false, error: 'not_found' }).success,
    ).toBe(false);
  });

  it('a request for the driver copy alone says so, in the result and in the answer', () => {
    expect(
      RequestChangedBonResultSchema.safeParse({
        ok: true,
        changed: false,
        only_copy: 'fahrer_kunde',
      }).success,
    ).toBe(true);
    expect(
      RequestChangedBonResponseSchema.safeParse({
        ok: true,
        requested: true,
        only_copy: 'fahrer_kunde',
      }).success,
    ).toBe(true);
  });

  it('one definition of the narrowed copy: only the driver copy', () => {
    expect(OnlyCopySchema.safeParse('fahrer_kunde').success).toBe(true);
    expect(OnlyCopySchema.safeParse('station').success).toBe(false);
  });

  it('never names the kitchen copy alone', () => {
    expect(
      RequestChangedBonResultSchema.safeParse({ ok: true, changed: true, only_copy: 'station' })
        .success,
    ).toBe(false);
    expect(
      RequestChangedBonResponseSchema.safeParse({
        ok: true,
        requested: true,
        only_copy: 'station',
      }).success,
    ).toBe(false);
  });
});

describe('AmendOrderResponseSchema — where the bon of each copy stands after an amendment', () => {
  const amended = {
    ok: true,
    order_id: ORDER_ID,
    revision: 2,
    status: 'received',
    changed: true,
    warnings: [],
  } as const;

  it('accepts the result of the command with the state of each copy', () => {
    expect(
      AmendOrderResponseSchema.safeParse({
        ...amended,
        print_copies: [
          { copy_label: 'station', print: 'out' },
          { copy_label: 'fahrer_kunde', print: 'pending' },
        ],
      }).success,
    ).toBe(true);
  });

  it('stays valid without the field (older server) and for a refusal', () => {
    expect(AmendOrderResponseSchema.safeParse(amended).success).toBe(true);
    expect(AmendOrderResponseSchema.safeParse({ ok: false, error: 'not_found' }).success).toBe(
      true,
    );
  });

  it('rejects an unknown state or copy', () => {
    expect(
      AmendOrderResponseSchema.safeParse({
        ...amended,
        print_copies: [{ copy_label: 'station', print: 'printed' }],
      }).success,
    ).toBe(false);
    expect(
      AmendOrderResponseSchema.safeParse({
        ...amended,
        print_copies: [{ copy_label: 'kueche', print: 'out' }],
      }).success,
    ).toBe(false);
  });
});
