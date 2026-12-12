import { describe, expect, it } from 'vitest';
// Die Eingangsschicht meldet `acknowledged` als Tatsache an `createOrder`: die manuelle Annahme legt
// eine Bestellung direkt quittiert an, die KI nicht. Das Feld ist in der Kern-Eingabe optional (fehlt
// es, gilt „nicht quittiert"); der HTTP-Body von `POST /orders` darf es nie oeffnen, sonst koennte ein
// Client eine Bestellung an der Quittierung vorbei anlegen. Der Kern leitet es nie aus `channel` ab.
import { CreateOrderBodySchema, CreateOrderInputSchema } from '@fluvo/schemas';

// Erfundene, erkennbar unechte IDs.
const ITEM_ID = '66666666-6666-4666-8666-666666666661';
const VARIANT_ID = '66666666-6666-4666-8666-666666666662';

const input = {
  order_type: 'takeaway',
  channel: 'manual',
  actor: 'user:0a11ce00-0000-4000-8000-000000000068',
  idempotency_key: 'ack-create-1',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
} as const;

const body = {
  order_type: 'takeaway',
  idempotency_key: 'ack-create-2',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
} as const;

describe('CreateOrderInputSchema — acknowledged as an optional fact from the entry layer', () => {
  it('accepts acknowledged: true and acknowledged: false on every order type', () => {
    expect(CreateOrderInputSchema.safeParse({ ...input, acknowledged: true }).success).toBe(true);
    expect(CreateOrderInputSchema.safeParse({ ...input, acknowledged: false }).success).toBe(true);
    expect(
      CreateOrderInputSchema.safeParse({ ...input, order_type: 'pickup', acknowledged: true })
        .success,
    ).toBe(true);
  });

  it('still accepts an input without acknowledged and rejects a non-boolean value', () => {
    expect(CreateOrderInputSchema.safeParse(input).success).toBe(true);
    expect(CreateOrderInputSchema.safeParse({ ...input, acknowledged: 'yes' }).success).toBe(false);
  });

  it('accepts acknowledged independent of the channel (voice may carry true as well)', () => {
    expect(
      CreateOrderInputSchema.safeParse({
        ...input,
        channel: 'voice',
        actor: 'voice',
        acknowledged: true,
      }).success,
    ).toBe(true);
  });
});

describe('CreateOrderBodySchema (POST /orders) never lets a client name the question', () => {
  it('rejects the version of the question "remember the address?"', () => {
    expect(
      CreateOrderBodySchema.safeParse({ ...body, remember_customer_question_version: 2 }).success,
    ).toBe(false);
  });
});

describe('CreateOrderBodySchema (POST /orders) never opens acknowledged', () => {
  it('rejects acknowledged in the body, true or false', () => {
    expect(CreateOrderBodySchema.safeParse({ ...body, acknowledged: true }).success).toBe(false);
    expect(CreateOrderBodySchema.safeParse({ ...body, acknowledged: false }).success).toBe(false);
  });

  it('still accepts the plain body', () => {
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
  });
});
