import { describe, expect, it } from 'vitest';
import { CreateOrderBodySchema, CreateOrderInputSchema, ManualTotalSchema } from '@fluvo/schemas';

// Gesamtpreis von Hand (Q62, ADR 0046): Eine Person der Annahme oder der Inhaber legt eine Bestellung
// mit einem gesetzten Gesamtpreis in Cent an — bei allen drei Bestellarten, billiger oder teurer,
// ohne Grund. Erlaubt ist das nur, wenn der Akteur eine Person ist (`user:`). Die KI, das System und
// ein Geraet duerfen es nie ([FEST 11]: die KI sagt nichts zu, was Geld kostet). Entschieden wird am
// Akteur, nie am Kanal (Regel 3). Die Pruefung, ob der Betrag zur Rechnung passt, macht der Kern.

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const DEVICE = 'device:0de71ce0-0000-4000-8000-000000000001';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const ADDRESS = { street: 'Teststraße', house_number: '7a', postal_code: '99901' } as const;

const base = {
  channel: 'manual',
  actor: USER,
  idempotency_key: 'annahme-preis-0001',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
  manual_total_cents: 1000,
} as const;

const byOrderType = {
  pickup: { ...base, order_type: 'pickup' },
  takeaway: { ...base, order_type: 'takeaway' },
  delivery: { ...base, order_type: 'delivery', delivery_address: ADDRESS },
} as const;

const ORDER_TYPES = ['pickup', 'takeaway', 'delivery'] as const;

function issuePaths(input: unknown): readonly string[] {
  const parsed = CreateOrderInputSchema.safeParse(input);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => issue.path.join('.'));
}

describe('CreateOrderInputSchema — a manually set total', () => {
  it.each(ORDER_TYPES)('accepts the set total on %s by a staff member', (orderType) => {
    const parsed = CreateOrderInputSchema.safeParse(byOrderType[orderType]);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).toMatchObject({ manual_total_cents: 1000 });
  });

  it.each(ORDER_TYPES)('accepts %s without the field', (orderType) => {
    const { manual_total_cents: _omitted, ...without } = byOrderType[orderType];
    const parsed = CreateOrderInputSchema.safeParse(without);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).not.toHaveProperty('manual_total_cents');
  });

  it('accepts 0 cents — on the house', () => {
    const parsed = CreateOrderInputSchema.safeParse({
      ...byOrderType.delivery,
      manual_total_cents: 0,
    });
    expect(parsed.success).toBe(true);
  });

  // Das Schema prueft nur die Form; die Obergrenze fuer den gesetzten Betrag prueft der Kern
  // (`manual_total_exceeds_limit`).
  it('accepts the largest safe integer — the limit is judged by the kernel', () => {
    expect(
      CreateOrderInputSchema.safeParse({
        ...byOrderType.pickup,
        manual_total_cents: Number.MAX_SAFE_INTEGER,
      }).success,
    ).toBe(true);
  });

  // -0 ist kein negativer Betrag; in der Datenbank und im JSON des Ereignisses steht 0.
  it('accepts -0', () => {
    expect(
      CreateOrderInputSchema.safeParse({ ...byOrderType.pickup, manual_total_cents: -0 }).success,
    ).toBe(true);
  });

  // Der Kanal ist bewusst jeweils der „andere": entschieden wird allein am Akteur (Regel 3).
  const FORBIDDEN_ACTORS = [
    ['voice', 'voice', 'voice'],
    ['system', 'system', 'manual'],
    ['a device', DEVICE, 'manual'],
  ] as const;

  it.each(
    ORDER_TYPES.flatMap((orderType) =>
      FORBIDDEN_ACTORS.map(
        ([label, actor, channel]) => [orderType, label, actor, channel] as const,
      ),
    ),
  )('rejects the set total on %s when the actor is %s', (orderType, _label, actor, channel) => {
    expect(issuePaths({ ...byOrderType[orderType], actor, channel })).toContain(
      'manual_total_cents',
    );
  });

  it('rejects voice even with an amount of 0', () => {
    expect(
      issuePaths({
        ...byOrderType.pickup,
        actor: 'voice',
        channel: 'voice',
        manual_total_cents: 0,
      }),
    ).toContain('manual_total_cents');
  });

  it('reports both exceptions when voice sends the set total and the minimum waiver', () => {
    const paths = issuePaths({
      ...byOrderType.delivery,
      actor: 'voice',
      channel: 'voice',
      waive_minimum_order: true,
    });
    expect(paths).toContain('manual_total_cents');
    expect(paths).toContain('waive_minimum_order');
  });

  it('accepts the set total by a staff member even on the voice channel — the actor decides', () => {
    expect(
      CreateOrderInputSchema.safeParse({ ...byOrderType.pickup, channel: 'voice' }).success,
    ).toBe(true);
  });

  it('accepts the set total together with the minimum waiver by a staff member', () => {
    expect(
      CreateOrderInputSchema.safeParse({ ...byOrderType.delivery, waive_minimum_order: true })
        .success,
    ).toBe(true);
  });

  it('does not throw for an actor outside the actor format; it is simply invalid', () => {
    const parse = () =>
      CreateOrderInputSchema.safeParse({ ...byOrderType.pickup, actor: 'robot:x' });
    expect(parse).not.toThrow();
    expect(parse().success).toBe(false);
  });

  it.each([
    ['a negative amount', -1],
    ['a fraction of a cent', 12.5],
    ['a string', '1250'],
    ['a euro string with a comma', '12,50'],
    ['null', null],
    ['infinity', Number.POSITIVE_INFINITY],
    ['1e308', 1e308],
    ['beyond the largest safe integer', Number.MAX_SAFE_INTEGER + 1],
    ['NaN', Number.NaN],
  ] as const)('rejects %s', (_label, amount) => {
    expect(issuePaths({ ...byOrderType.pickup, manual_total_cents: amount })).toContain(
      'manual_total_cents',
    );
  });
});

describe('CreateOrderBodySchema — the route body carries the set total, never the actor', () => {
  const body = {
    pickup: {
      order_type: 'pickup',
      idempotency_key: 'annahme-preis-0002',
      items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
    },
    takeaway: {
      order_type: 'takeaway',
      idempotency_key: 'annahme-preis-0003',
      items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
    },
    delivery: {
      order_type: 'delivery',
      idempotency_key: 'annahme-preis-0004',
      items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
      delivery_address: ADDRESS,
    },
  } as const;

  it.each(ORDER_TYPES)('accepts the set total on a %s body', (orderType) => {
    const parsed = CreateOrderBodySchema.safeParse({
      ...body[orderType],
      manual_total_cents: 2000,
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).toMatchObject({ manual_total_cents: 2000 });
  });

  // Was der Body ablehnt, soll genau am gemeinten Feld scheitern — nicht daran, dass
  // `manual_total_cents` selbst unbekannt ist.
  function bodyRejection(input: unknown): {
    readonly paths: readonly string[];
    readonly unknownKeys: readonly string[];
  } {
    const parsed = CreateOrderBodySchema.safeParse(input);
    if (parsed.success) return { paths: [], unknownKeys: [] };
    return {
      paths: parsed.error.issues.map((issue) => issue.path.join('.')),
      unknownKeys: parsed.error.issues.flatMap((issue) =>
        issue.code === 'unrecognized_keys' ? issue.keys : [],
      ),
    };
  }

  it('rejects a negative set total in the body at the field itself', () => {
    const rejection = bodyRejection({ ...body.pickup, manual_total_cents: -1 });
    expect(rejection.paths).toContain('manual_total_cents');
    expect(rejection.unknownKeys).toEqual([]);
  });

  it.each([
    ['actor', { actor: USER }],
    ['channel', { channel: 'manual' }],
    ['computed_total_cents', { computed_total_cents: 2400 }],
    ['manual_total', { manual_total: true }],
  ] as const)('still rejects %s next to the set total as an unknown key', (key, extra) => {
    expect(
      bodyRejection({ ...body.pickup, manual_total_cents: 2000, ...extra }).unknownKeys,
    ).toEqual([key]);
  });
});

// Lesesicht auf den gesetzten Preis in der Payload von `order.created`. Person, Uhrzeit und Bestellung
// stehen in Akteur, `occurred_at` und `order_id` der Ereigniszeile; `total_cents` der Payload ist der
// zahlbare Betrag, die Payload traegt dazu nur, ob der Preis von Hand gesetzt wurde, und dann die
// berechnete Summe. Aeltere Ereignisse ohne das Feld gelten als „nicht gesetzt".
describe('ManualTotalSchema — reading order.created payloads', () => {
  it('reads a set total with the computed total', () => {
    expect(
      ManualTotalSchema.parse({
        order_number: '7',
        total_cents: 2000,
        manual_total: true,
        computed_total_cents: 2650,
      }),
    ).toEqual({ manual_total: true, computed_total_cents: 2650 });
  });

  it('reads a set total of 0 with the computed total', () => {
    expect(
      ManualTotalSchema.parse({ total_cents: 0, manual_total: true, computed_total_cents: 1200 }),
    ).toEqual({
      manual_total: true,
      computed_total_cents: 1200,
    });
  });

  it('reads a payload without the field as not set', () => {
    expect(ManualTotalSchema.parse({ order_number: '7', total_cents: 1750 })).toEqual({
      manual_total: false,
    });
  });

  it('reads an explicit false as not set', () => {
    expect(ManualTotalSchema.parse({ manual_total: false })).toEqual({ manual_total: false });
  });

  it('rejects a set total without the computed total', () => {
    expect(ManualTotalSchema.safeParse({ manual_total: true }).success).toBe(false);
  });

  it('rejects a computed total without a set total', () => {
    expect(
      ManualTotalSchema.safeParse({ manual_total: false, computed_total_cents: 2650 }).success,
    ).toBe(false);
  });

  it.each([
    ['negative', -1],
    ['a fraction of a cent', 12.5],
    ['a string', '2650'],
  ] as const)('rejects a computed total that is %s', (_label, computed) => {
    expect(
      ManualTotalSchema.safeParse({ manual_total: true, computed_total_cents: computed }).success,
    ).toBe(false);
  });
});
