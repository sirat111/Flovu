import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer die Karten-Ereignisarten (AP-018, architect-Entscheidung 3). Karten-Aenderungen
// werden ab dieser Scheibe protokolliert: `menu_item.created|archived|restored|price_changed|
// allergens_changed|tax_rate_changed|availability_changed`. Diese Ereignisse haben KEINEN
// Bestellbezug (`order_id` fehlt → `seq` null), der Akteur ist eine reine ID, die Payload traegt nur
// IDs/betriebliche Werte (price_changed: variant_id, von/nach). Rot aus dem richtigen Grund, solange
// die `OrderEventTypeSchema`-Union die Karten-Arten noch nicht kennt (Phase 3).
import { OrderEventInputSchema, OrderEventTypeSchema } from '@fluvo/schemas';

const USER_ID = '0a11ce00-0000-4000-8000-000000000001';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';

const MENU_EVENT_TYPES = [
  'menu_item.created',
  'menu_item.archived',
  'menu_item.restored',
  'menu_item.price_changed',
  'menu_item.allergens_changed',
  'menu_item.tax_rate_changed',
  'menu_item.availability_changed',
] as const;

describe('OrderEventTypeSchema — menu events', () => {
  it.each(MENU_EVENT_TYPES)('accepts the menu event type %s', (type) => {
    expect(OrderEventTypeSchema.safeParse(type).success).toBe(true);
  });

  it('still rejects an unknown event type', () => {
    expect(OrderEventTypeSchema.safeParse('menu_item.teleported').success).toBe(false);
  });
});

describe('OrderEventInputSchema — menu events', () => {
  it('accepts a menu_item.price_changed without order_id, actor as id, payload variant_id + from/to', () => {
    const result = OrderEventInputSchema.safeParse({
      type: 'menu_item.price_changed',
      actor: `user:${USER_ID}`,
      payload: { variant_id: VARIANT_ID, from: 790, to: 850 },
    });
    expect(result.success).toBe(true);
  });

  it('accepts a menu_item.created without order_id (no order binding → seq stays null)', () => {
    const result = OrderEventInputSchema.safeParse({
      type: 'menu_item.created',
      actor: `user:${USER_ID}`,
      payload: { item_id: '11111111-1111-4111-8111-111111111111' },
    });
    expect(result.success).toBe(true);
  });
});
