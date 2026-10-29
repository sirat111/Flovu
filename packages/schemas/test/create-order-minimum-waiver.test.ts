import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  CreateOrderInputSchema,
  MinimumOrderWaiverSchema,
} from '@fluvo/schemas';

// FA-05 Ausnahme 4b: Eine Person der Annahme darf eine Lieferung unter dem Mindestbestellwert
// anlegen. Das Feld gibt es nur bei Lieferung und nur als `true`; erlaubt ist es nur, wenn der Akteur
// eine Person ist (`user:`). Die KI, das System und ein Geraet duerfen es nie (FA-01 9a, FA-03).
// Der Kern prueft den Akteur, nie den Kanal (Regel 3).

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const DEVICE = 'device:0de71ce0-0000-4000-8000-000000000001';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';

const delivery = {
  order_type: 'delivery',
  channel: 'manual',
  actor: USER,
  idempotency_key: 'annahme-lieferung-0001',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
  delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: '99901' },
  waive_minimum_order: true,
} as const;

describe('CreateOrderInputSchema — waiving the minimum order value', () => {
  it('accepts the waiver on a delivery by a staff member', () => {
    const parsed = CreateOrderInputSchema.safeParse(delivery);
    expect(parsed.success).toBe(true);
    if (!parsed.success || parsed.data.order_type !== 'delivery') return;
    expect(parsed.data.waive_minimum_order).toBe(true);
  });

  it('accepts a delivery without the field', () => {
    const { waive_minimum_order: _omitted, ...without } = delivery;
    expect(CreateOrderInputSchema.safeParse(without).success).toBe(true);
  });

  // Der Kanal ist bewusst jeweils der „andere“: entschieden wird allein am Akteur (Regel 3).
  it.each([
    ['voice', 'voice', 'voice'],
    ['system', 'system', 'manual'],
    ['a device', DEVICE, 'manual'],
  ] as const)('rejects the waiver when the actor is %s', (_label, actor, channel) => {
    const parsed = CreateOrderInputSchema.safeParse({ ...delivery, actor, channel });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues.map((issue) => issue.path.join('.'))).toContain(
      'waive_minimum_order',
    );
  });

  it('accepts the waiver by a staff member even on the voice channel — the actor decides', () => {
    expect(CreateOrderInputSchema.safeParse({ ...delivery, channel: 'voice' }).success).toBe(true);
  });

  it('does not throw for an actor outside the actor format; it is simply invalid', () => {
    const parse = () => CreateOrderInputSchema.safeParse({ ...delivery, actor: 'robot:x' });
    expect(parse).not.toThrow();
    expect(parse().success).toBe(false);
  });

  it('rejects false — the field is either absent or true', () => {
    expect(
      CreateOrderInputSchema.safeParse({ ...delivery, waive_minimum_order: false }).success,
    ).toBe(false);
  });

  it.each(['pickup', 'takeaway'] as const)('rejects the field on %s', (orderType) => {
    const { delivery_address: _address, ...rest } = delivery;
    expect(CreateOrderInputSchema.safeParse({ ...rest, order_type: orderType }).success).toBe(
      false,
    );
  });
});

describe('CreateOrderBodySchema — the route body still derives from the input objects', () => {
  const body = {
    order_type: 'delivery',
    idempotency_key: 'annahme-lieferung-0002',
    items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
    delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: '99901' },
  } as const;

  it('accepts the waiver on a delivery body (the actor comes from the session)', () => {
    const parsed = CreateOrderBodySchema.safeParse({ ...body, waive_minimum_order: true });
    expect(parsed.success).toBe(true);
    if (!parsed.success || parsed.data.order_type !== 'delivery') return;
    expect(parsed.data.waive_minimum_order).toBe(true);
  });

  it('rejects the waiver on a pickup body', () => {
    const { delivery_address: _address, ...rest } = body;
    expect(
      CreateOrderBodySchema.safeParse({ ...rest, order_type: 'pickup', waive_minimum_order: true })
        .success,
    ).toBe(false);
  });

  it('still rejects actor and channel in the body', () => {
    expect(
      CreateOrderBodySchema.safeParse({ ...body, waive_minimum_order: true, actor: USER }).success,
    ).toBe(false);
    expect(
      CreateOrderBodySchema.safeParse({ ...body, waive_minimum_order: true, channel: 'manual' })
        .success,
    ).toBe(false);
  });
});

// Lesesicht auf die Ausnahme in der Payload von `order.created`. Ereignisse vor der Ausnahme tragen
// das Feld nicht; sie gelten als „nicht angewendet".
describe('MinimumOrderWaiverSchema — reading order.created payloads', () => {
  it('reads an applied waiver with the minimum of the zone', () => {
    expect(
      MinimumOrderWaiverSchema.parse({
        order_number: '7',
        minimum_order_waived: true,
        min_order_cents: 1500,
      }),
    ).toEqual({ minimum_order_waived: true, min_order_cents: 1500 });
  });

  it('reads a payload without the field as not waived', () => {
    expect(MinimumOrderWaiverSchema.parse({ order_number: '7', total_cents: 1750 })).toEqual({
      minimum_order_waived: false,
    });
  });

  it('rejects an applied waiver with a minimum of 0 — below 0 nothing can be waived', () => {
    expect(
      MinimumOrderWaiverSchema.safeParse({ minimum_order_waived: true, min_order_cents: 0 })
        .success,
    ).toBe(false);
  });

  it('rejects an applied waiver without the minimum', () => {
    expect(MinimumOrderWaiverSchema.safeParse({ minimum_order_waived: true }).success).toBe(false);
  });

  it('rejects a minimum without an applied waiver', () => {
    expect(
      MinimumOrderWaiverSchema.safeParse({ minimum_order_waived: false, min_order_cents: 1500 })
        .success,
    ).toBe(false);
  });
});
