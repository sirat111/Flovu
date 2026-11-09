import { describe, expect, it } from 'vitest';
import {
  ChangeMenuOptionPricesBodySchema,
  ChangeMenuOptionPricesInputSchema,
  CreateMenuOptionBodySchema,
  CreateMenuOptionInputSchema,
  MaintenanceItemSchema,
  MAX_MENU_ITEM_SIZES,
  MAX_MENU_OPTION_NAME_LENGTH,
  MAX_MENU_OPTION_SURCHARGE_CENTS,
  MenuOptionActionBodySchema,
  MenuOptionActionInputSchema,
  OrderEventTypeSchema,
  OWNER_LOG_AREA,
  OwnerLogEntrySchema,
  ownerLogTypesOf,
} from '@fluvo/schemas';

// Extras an der Grenze: Aufpreis je Groesse in ganzen Cent, je Groesse hoechstens einer, Rolle und Akteur nie im
// HTTP-Body. Erfundene Testdaten.

const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const OPTION_ID = '22222222-2222-4222-8222-222222222222';
const SMALL = '33333333-3333-4333-8333-333333333333';
const LARGE = '44444444-4444-4444-8444-444444444444';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000001';

const surcharges = [
  { variant_id: SMALL, surcharge_cents: 100 },
  { variant_id: LARGE, surcharge_cents: 150 },
];

const validCreate = {
  role: 'owner',
  actor: ACTOR,
  item_id: ITEM_ID,
  name: 'Extra Käse (erfunden)',
  surcharges,
};

describe('CreateMenuOptionInputSchema', () => {
  it('accepts a dish, a name and a surcharge per size, also 0', () => {
    expect(CreateMenuOptionInputSchema.safeParse(validCreate).success).toBe(true);
    const free = [{ variant_id: SMALL, surcharge_cents: 0 }];
    expect(
      CreateMenuOptionInputSchema.safeParse({ ...validCreate, surcharges: free }).success,
    ).toBe(true);
  });

  it('trims the name and rejects an empty, too long or null-byte name', () => {
    const parsed = CreateMenuOptionInputSchema.parse({ ...validCreate, name: '  Mais  ' });
    expect(parsed.name).toBe('Mais');
    expect(MAX_MENU_OPTION_NAME_LENGTH).toBe(100);
    for (const name of ['', '   ', 'x'.repeat(101), 'Mais\u0000']) {
      expect(CreateMenuOptionInputSchema.safeParse({ ...validCreate, name }).success).toBe(false);
    }
  });

  it.each([
    ['negative', -1],
    ['a fraction of a cent', 1.5],
    ['a string', '100'],
    ['above the limit', MAX_MENU_OPTION_SURCHARGE_CENTS + 1],
  ])('rejects a surcharge that is %s', (_label, surcharge_cents) => {
    const input = { ...validCreate, surcharges: [{ variant_id: SMALL, surcharge_cents }] };
    expect(CreateMenuOptionInputSchema.safeParse(input).success).toBe(false);
  });

  it('keeps the surcharge limit inside the database column', () => {
    expect(MAX_MENU_OPTION_SURCHARGE_CENTS).toBeLessThanOrEqual(2_147_483_647);
  });

  it('rejects no surcharge, a size twice and more sizes than a dish has', () => {
    const many = Array.from({ length: MAX_MENU_ITEM_SIZES + 1 }, (_, i) => ({
      variant_id: `55555555-5555-4555-8555-${String(i).padStart(12, '0')}`,
      surcharge_cents: 10,
    }));
    for (const list of [[], [surcharges[0], { variant_id: SMALL, surcharge_cents: 200 }], many]) {
      expect(
        CreateMenuOptionInputSchema.safeParse({ ...validCreate, surcharges: list }).success,
      ).toBe(false);
    }
  });

  it('rejects an unknown field', () => {
    expect(CreateMenuOptionInputSchema.safeParse({ ...validCreate, price: 1 }).success).toBe(false);
  });
});

describe('route bodies of extras', () => {
  const create = { name: 'Mais (erfunden)', surcharges, idempotency_key: 'extra-1' };

  it('demands the idempotency key on the create route', () => {
    expect(CreateMenuOptionBodySchema.safeParse(create).success).toBe(true);
    const { idempotency_key: _key, ...withoutKey } = create;
    expect(CreateMenuOptionBodySchema.safeParse(withoutKey).success).toBe(false);
  });

  it.each([
    ['role', { role: 'owner' }],
    ['actor', { actor: ACTOR }],
    ['tenant_id', { tenant_id: ITEM_ID }],
    ['item_id', { item_id: ITEM_ID }],
    ['option_id', { option_id: OPTION_ID }],
  ])('rejects the foreign field %s in every body', (_label, field) => {
    expect(CreateMenuOptionBodySchema.safeParse({ ...create, ...field }).success).toBe(false);
    expect(ChangeMenuOptionPricesBodySchema.safeParse({ surcharges, ...field }).success).toBe(
      false,
    );
    expect(MenuOptionActionBodySchema.safeParse(field).success).toBe(false);
  });

  it('takes the new prices and an empty body for remove and restore', () => {
    expect(ChangeMenuOptionPricesBodySchema.safeParse({ surcharges }).success).toBe(true);
    expect(ChangeMenuOptionPricesBodySchema.safeParse({ surcharges: [] }).success).toBe(false);
    expect(MenuOptionActionBodySchema.safeParse({}).success).toBe(true);
  });

  it('names the option in the core input of prices, removing and restoring', () => {
    const who = { role: 'owner', actor: ACTOR, option_id: OPTION_ID };
    expect(ChangeMenuOptionPricesInputSchema.safeParse({ ...who, surcharges }).success).toBe(true);
    expect(MenuOptionActionInputSchema.safeParse(who).success).toBe(true);
    expect(MenuOptionActionInputSchema.safeParse({ ...who, option_id: 'x' }).success).toBe(false);
  });
});

describe('extra events', () => {
  const TYPES = [
    'menu_option.created',
    'menu_option.price_changed',
    'menu_option.archived',
    'menu_option.restored',
  ] as const;

  it.each(TYPES)('knows %s and shows it in the owner log under menu', (type) => {
    expect(OrderEventTypeSchema.safeParse(type).success).toBe(true);
    expect(OWNER_LOG_AREA[type]).toBe('menu');
    expect(ownerLogTypesOf('menu')).toContain(type);
  });

  it('reads an owner log entry of an extra with names and cents only', () => {
    const entry = {
      id: OPTION_ID,
      at: '2026-11-09T10:00:00.000Z',
      area: 'menu',
      actor: { kind: 'staff', name: 'Inhaberin (erfunden)', role: 'owner' },
      warning_confirmed: false,
    };
    const changes = [
      {
        type: 'menu_option.created',
        item: 'Pizza (erfunden)',
        option: 'Käse',
        surcharges: [{ variant: 'klein', surcharge_cents: 100 }],
      },
      {
        type: 'menu_option.price_changed',
        item: 'Pizza (erfunden)',
        option: 'Käse',
        variant: 'groß',
        from_cents: null,
        to_cents: 150,
      },
      { type: 'menu_option.archived', item: null, option: null },
      { type: 'menu_option.restored', item: 'Pizza (erfunden)', option: 'Käse' },
    ];
    for (const change of changes) {
      expect(OwnerLogEntrySchema.safeParse({ ...entry, change }).success).toBe(true);
    }
  });
});

describe('MaintenanceItemSchema', () => {
  it('lists the removed extras of a dish and assumes none from an older server', () => {
    const facts = { id: ITEM_ID, tax_rate: 'reduced', allergens: [] };
    expect(MaintenanceItemSchema.parse(facts).removed_options).toEqual([]);
    const removed = [{ id: OPTION_ID, name: 'Käse (erfunden)' }];
    expect(
      MaintenanceItemSchema.parse({ ...facts, removed_options: removed }).removed_options,
    ).toEqual(removed);
  });
});
