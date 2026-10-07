import { describe, expect, it } from 'vitest';
// Eingabe von `createOrder` je Position um `option_ids` erweitert (AP-021, Plan B1). Eine Position darf
// bepreiste Extras tragen: eine Liste von UUIDs, hoechstens 10, ohne Duplikate; `.strict()` bleibt. Der
// Aufpreis kommt NIE aus der Eingabe — nur die Auswahl (welche Extras), der Server loest den Preis je
// gewaehlter Variante auf. Dazu der neue typisierte Fehlerwert `price_missing` in CreateOrderErrorSchema.
//
// ROT aus dem richtigen Grund (Phase 2): Das Schema kennt `option_ids` noch nicht — `.strict()` lehnt es
// heute ab, also ist jedes „akzeptiert option_ids" rot; und `price_missing` ist noch nicht im Fehler-Enum.
// Jeder Grenz-/Dubletten-Test PAART eine jetzt-rote Positivzusage mit der Ablehnung, damit kein Fall nur
// durch das heutige Pauschal-`.strict()` zufaellig gruen ist.
import { CreateOrderInputSchema, CreateOrderErrorSchema } from '@fluvo/schemas';

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';

// Zehn verschiedene, erfundene Options-UUIDs (gueltige v4-Form), fuer die Obergrenze.
const OPTION_IDS = Array.from(
  { length: 11 },
  (_, i) => `aaaaaaaa-aaaa-4aaa-8aaa-0000000000${String(i).padStart(2, '0')}`,
);

const base = {
  order_type: 'pickup',
  channel: 'voice',
  actor: USER,
  idempotency_key: 'call-extras-0001',
} as const;

function withItem(options: readonly string[] | undefined): unknown {
  const item =
    options === undefined
      ? { item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }
      : { item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1, option_ids: options };
  return { ...base, items: [item] };
}

describe('CreateOrderItemSchema — option_ids (AP-021)', () => {
  it('still accepts a position without option_ids (optional, unchanged for AP-019/AP-020)', () => {
    expect(CreateOrderInputSchema.safeParse(withItem(undefined)).success).toBe(true);
  });

  it('accepts a position with one or several option_ids (UUIDs)', () => {
    expect(CreateOrderInputSchema.safeParse(withItem([OPTION_IDS[0]!])).success).toBe(true);
    expect(
      CreateOrderInputSchema.safeParse(withItem([OPTION_IDS[0]!, OPTION_IDS[1]!])).success,
    ).toBe(true);
  });

  it('accepts exactly 10 option_ids but rejects 11 (upper bound)', () => {
    expect(CreateOrderInputSchema.safeParse(withItem(OPTION_IDS.slice(0, 10))).success).toBe(true);
    expect(CreateOrderInputSchema.safeParse(withItem(OPTION_IDS.slice(0, 11))).success).toBe(false);
  });

  it('accepts distinct option_ids but rejects a duplicated option_id', () => {
    expect(
      CreateOrderInputSchema.safeParse(withItem([OPTION_IDS[0]!, OPTION_IDS[1]!])).success,
    ).toBe(true);
    expect(
      CreateOrderInputSchema.safeParse(withItem([OPTION_IDS[0]!, OPTION_IDS[0]!])).success,
    ).toBe(false);
  });

  it('accepts uuid option_ids but rejects a non-uuid entry', () => {
    expect(CreateOrderInputSchema.safeParse(withItem([OPTION_IDS[0]!])).success).toBe(true);
    expect(CreateOrderInputSchema.safeParse(withItem(['not-a-uuid'])).success).toBe(false);
  });

  it('keeps rejecting an unknown field inside a position (.strict)', () => {
    const input = {
      ...base,
      items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1, surprise: 1 }],
    };
    expect(CreateOrderInputSchema.safeParse(input).success).toBe(false);
  });
});

describe('CreateOrderErrorSchema — price_missing (AP-021)', () => {
  it('includes the new typed rejection price_missing (no silent 0 EUR)', () => {
    expect(CreateOrderErrorSchema.safeParse('price_missing').success).toBe(true);
  });

  it('still carries the AP-019/AP-020 errors', () => {
    for (const error of [
      'invalid_input',
      'not_found',
      'item_unavailable',
      'name_required',
      'outside_delivery_area',
      'below_minimum_order',
      'closed',
      'delivery_unavailable',
    ] as const) {
      expect(CreateOrderErrorSchema.safeParse(error).success).toBe(true);
    }
  });
});
