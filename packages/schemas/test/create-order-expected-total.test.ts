import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  CreateOrderErrorSchema,
  CreateOrderInputSchema,
  CreateOrderResultSchema,
} from '@fluvo/schemas';

// Erwartete Gesamtsumme: Wer anlegt, nennt die Summe, die dem Kunden vorgelesen wurde. Weicht die neu
// gerechnete Summe ab, legt der Kern nichts an und nennt die neue Summe (`total_changed`). Das Feld ist keine
// Personen-Ausnahme: es kostet kein Geld und hebt keine Pruefung auf, darum darf es jeder Akteur mitschicken, auch die
// Telefon-KI. Die Annahme von Hand schickt es nicht; ihr Route-Body kennt das Feld nicht.

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const DEVICE = 'device:0de71ce0-0000-4000-8000-000000000001';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const ADDRESS = { street: 'Teststraße', house_number: '7a', postal_code: '99901' } as const;

const base = {
  channel: 'voice',
  actor: 'voice',
  idempotency_key: 'erwartet-0001',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
  expected_total_cents: 1450,
} as const;

const byOrderType = {
  pickup: { ...base, order_type: 'pickup' },
  takeaway: { ...base, order_type: 'takeaway' },
  delivery: { ...base, order_type: 'delivery', delivery_address: ADDRESS },
} as const;

const ORDER_TYPES = ['pickup', 'takeaway', 'delivery'] as const;

// Was das Schema ablehnt, soll genau am Feld scheitern — nicht daran, dass das Feld unbekannt ist.
function rejection(input: unknown): {
  readonly paths: readonly string[];
  readonly unknownKeys: readonly string[];
} {
  const parsed = CreateOrderInputSchema.safeParse(input);
  if (parsed.success) return { paths: [], unknownKeys: [] };
  return {
    paths: parsed.error.issues.map((issue) => issue.path.join('.')),
    unknownKeys: parsed.error.issues.flatMap((issue) =>
      issue.code === 'unrecognized_keys' ? issue.keys : [],
    ),
  };
}

describe('CreateOrderInputSchema — the expected total', () => {
  it.each(ORDER_TYPES)('accepts the expected total on %s from the voice agent', (orderType) => {
    const parsed = CreateOrderInputSchema.safeParse(byOrderType[orderType]);
    expect(rejection(byOrderType[orderType])).toEqual({ paths: [], unknownKeys: [] });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).toMatchObject({ expected_total_cents: 1450 });
  });

  // Kein Recht einer Person: entschieden wird weder am Akteur noch am Kanal.
  it.each([
    ['a staff member', USER, 'manual'],
    ['the system', 'system', 'manual'],
    ['a device', DEVICE, 'voice'],
  ] as const)('accepts the expected total from %s', (_label, actor, channel) => {
    const input = { ...byOrderType.pickup, actor, channel };
    expect(rejection(input)).toEqual({ paths: [], unknownKeys: [] });
  });

  it.each(ORDER_TYPES)('accepts %s without the field and adds none', (orderType) => {
    const { expected_total_cents: _omitted, ...without } = byOrderType[orderType];
    const parsed = CreateOrderInputSchema.safeParse(without);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).not.toHaveProperty('expected_total_cents');
  });

  it('accepts 0 cents', () => {
    const input = { ...byOrderType.pickup, expected_total_cents: 0 };
    expect(rejection(input)).toEqual({ paths: [], unknownKeys: [] });
  });

  // Die Summengrenze haengt an der Rechnung, nicht an der Eingabe: eine zu hohe Erwartung weicht einfach ab.
  it('accepts the largest safe integer', () => {
    const input = { ...byOrderType.pickup, expected_total_cents: Number.MAX_SAFE_INTEGER };
    expect(rejection(input)).toEqual({ paths: [], unknownKeys: [] });
  });

  it.each([
    ['a negative amount', -1],
    ['a fraction of a cent', 12.5],
    ['a string', '1450'],
    ['a euro string with a comma', '14,50'],
    ['null', null],
    ['infinity', Number.POSITIVE_INFINITY],
    ['NaN', Number.NaN],
    ['beyond the largest safe integer', Number.MAX_SAFE_INTEGER + 1],
  ] as const)('rejects %s at the field itself', (_label, amount) => {
    const result = rejection({ ...byOrderType.pickup, expected_total_cents: amount });
    expect(result.paths).toContain('expected_total_cents');
    expect(result.unknownKeys).toEqual([]);
  });
});

describe('CreateOrderBodySchema — the manual intake never carries an expected total', () => {
  const body = {
    pickup: {
      order_type: 'pickup',
      idempotency_key: 'erwartet-0002',
      items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
    },
    takeaway: {
      order_type: 'takeaway',
      idempotency_key: 'erwartet-0003',
      items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
    },
    delivery: {
      order_type: 'delivery',
      idempotency_key: 'erwartet-0004',
      items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
      delivery_address: ADDRESS,
    },
  } as const;

  it.each(ORDER_TYPES)('rejects the expected total on a %s body as an unknown key', (orderType) => {
    const parsed = CreateOrderBodySchema.safeParse({
      ...body[orderType],
      expected_total_cents: 1450,
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(
      parsed.error.issues.flatMap((issue) =>
        issue.code === 'unrecognized_keys' ? issue.keys : [],
      ),
    ).toEqual(['expected_total_cents']);
  });
});

describe('CreateOrderResultSchema — a changed total', () => {
  it('knows the error code total_changed', () => {
    expect(CreateOrderErrorSchema.options).toContain('total_changed');
  });

  it('reads a changed total with the newly computed total', () => {
    expect(
      CreateOrderResultSchema.safeParse({ ok: false, error: 'total_changed', total_cents: 1600 })
        .success,
    ).toBe(true);
  });

  it('reads a newly computed total of 0', () => {
    expect(
      CreateOrderResultSchema.safeParse({ ok: false, error: 'total_changed', total_cents: 0 })
        .success,
    ).toBe(true);
  });

  it('rejects a changed total without the newly computed total', () => {
    expect(CreateOrderResultSchema.safeParse({ ok: false, error: 'total_changed' }).success).toBe(
      false,
    );
  });

  it.each([
    ['negative', -1],
    ['a fraction of a cent', 12.5],
    ['a string', '1600'],
  ] as const)('rejects a newly computed total that is %s', (_label, total) => {
    expect(
      CreateOrderResultSchema.safeParse({ ok: false, error: 'total_changed', total_cents: total })
        .success,
    ).toBe(false);
  });

  // Die neue Summe gehoert nur zu `total_changed`; die anderen Ablehnungen bleiben ohne Betrag.
  it('rejects a total next to another error code', () => {
    expect(
      CreateOrderResultSchema.safeParse({ ok: false, error: 'not_found', total_cents: 1600 })
        .success,
    ).toBe(false);
  });
});
