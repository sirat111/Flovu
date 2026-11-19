import { describe, expect, it } from 'vitest';
import { OrderComboEventSchema, OrderCombosPayloadSchema } from '@fluvo/schemas';

// Kombi-Gruppen in der Payload von `order.created` und `order.amended` (ADR 0065 Nachtrag 2026-11-19, ADR 0052): nur
// die Zahl der Gruppen und je Gruppe die Angebots-ID, in der Reihenfolge der Gruppen — nie Name, Betrag oder etwas zur
// Person. Ein älteres Ereignis ohne das Feld liest sich als „keine Kombi“; andere Felder der Payload bleiben unberührt.

const COMBO_A = '00000000-0000-4000-8000-0000000000c1';
const COMBO_B = '00000000-0000-4000-8000-0000000000c2';

describe('combo groups in an order event', () => {
  it('reads the count and the offer id of each group', () => {
    const payload = {
      order_number: '501',
      combo_groups: { count: 3, offer_ids: [COMBO_A, COMBO_B, COMBO_A] },
    };

    expect(OrderCombosPayloadSchema.parse(payload).combo_groups).toEqual({
      count: 3,
      offer_ids: [COMBO_A, COMBO_B, COMBO_A],
    });
  });

  it('reads an older event without the field as no combo', () => {
    expect(OrderCombosPayloadSchema.parse({ order_number: '17' }).combo_groups).toEqual({
      count: 0,
      offer_ids: [],
    });
  });

  it.each([
    ['a count that differs from the ids', { count: 2, offer_ids: [COMBO_A] }],
    ['a negative count', { count: -1, offer_ids: [] }],
    ['an id that is no offer id', { count: 1, offer_ids: ['Pizza-Party'] }],
    ['a name next to the ids', { count: 1, offer_ids: [COMBO_A], names: ['Pizza-Party'] }],
    ['an amount next to the ids', { count: 1, offer_ids: [COMBO_A], combo_price_cents: 1240 }],
    ['a list instead of the object', [COMBO_A]],
  ])('refuses %s', (_label, value) => {
    expect(OrderComboEventSchema.safeParse(value).success).toBe(false);
    expect(OrderCombosPayloadSchema.safeParse({ combo_groups: value }).success).toBe(false);
  });
});
