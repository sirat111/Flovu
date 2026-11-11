import { describe, expect, it } from 'vitest';
import {
  ArchiveMenuItemIngredientBodySchema,
  ArchiveMenuItemIngredientInputSchema,
  CreateMenuItemIngredientBodySchema,
  CreateMenuItemIngredientInputSchema,
  MAX_INGREDIENT_CREDIT_CENTS,
  MAX_INGREDIENT_NAME_LENGTH,
  OrderEventInputSchema,
  OrderEventTypeSchema,
  UpdateMenuItemIngredientBodySchema,
  UpdateMenuItemIngredientInputSchema,
} from '@fluvo/schemas';

// Zutatenpflege an der Grenze (ADR 0049 Punkt 8). Rolle und Akteur stehen in der Kern-Eingabe, nie im
// HTTP-Body: Der kennt sie nicht und lehnt sie als Fremdfeld ab. Erfundene Testdaten.

const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const INGREDIENT_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '0a11ce00-0000-4000-8000-000000000001';
const ACTOR = `user:${USER_ID}`;

const validCreate = {
  role: 'owner',
  actor: ACTOR,
  item_id: ITEM_ID,
  name: 'Champignons (erfunden)',
  credit_cents: 120,
};

describe('CreateMenuItemIngredientInputSchema', () => {
  it('accepts a dish, a name and a credit', () => {
    expect(CreateMenuItemIngredientInputSchema.safeParse(validCreate).success).toBe(true);
  });

  it('accepts a credit of 0', () => {
    const input = { ...validCreate, credit_cents: 0 };
    expect(CreateMenuItemIngredientInputSchema.safeParse(input).success).toBe(true);
  });

  it.each([
    ['negative', -1],
    ['a fraction of a cent', 1.5],
    ['a string', '120'],
    ['above the limit', MAX_INGREDIENT_CREDIT_CENTS + 1],
  ])('rejects a credit that is %s', (_label, credit_cents) => {
    const input = { ...validCreate, credit_cents };
    expect(CreateMenuItemIngredientInputSchema.safeParse(input).success).toBe(false);
  });

  it('accepts the credit limit, which fits the database column', () => {
    const input = { ...validCreate, credit_cents: MAX_INGREDIENT_CREDIT_CENTS };
    expect(CreateMenuItemIngredientInputSchema.safeParse(input).success).toBe(true);
    expect(MAX_INGREDIENT_CREDIT_CENTS).toBeLessThanOrEqual(2_147_483_647);
  });

  it('accepts a name of 1 and of 100 characters', () => {
    expect(MAX_INGREDIENT_NAME_LENGTH).toBe(100);
    for (const name of ['M', 'x'.repeat(100)]) {
      expect(CreateMenuItemIngredientInputSchema.safeParse({ ...validCreate, name }).success).toBe(
        true,
      );
    }
  });

  it.each([
    ['empty', ''],
    ['only spaces', '   '],
    ['longer than 100 characters', 'x'.repeat(101)],
    ['carrying a null byte', 'Mais\u0000'],
  ])('rejects a name that is %s', (_label, name) => {
    expect(CreateMenuItemIngredientInputSchema.safeParse({ ...validCreate, name }).success).toBe(
      false,
    );
  });

  it('trims the name, so that spaces never make a second ingredient of the same name', () => {
    const parsed = CreateMenuItemIngredientInputSchema.parse({
      ...validCreate,
      name: '  Mais (erfunden) ',
    });
    expect(parsed.name).toBe('Mais (erfunden)');
  });

  it('rejects an unknown field and a dish without a valid id', () => {
    const extra = { ...validCreate, tenant_id: ITEM_ID };
    expect(CreateMenuItemIngredientInputSchema.safeParse(extra).success).toBe(false);
    const badItem = { ...validCreate, item_id: 'kein-uuid' };
    expect(CreateMenuItemIngredientInputSchema.safeParse(badItem).success).toBe(false);
  });
});

describe('UpdateMenuItemIngredientInputSchema', () => {
  const base = { role: 'owner', actor: ACTOR, ingredient_id: INGREDIENT_ID };

  it('accepts a new name, a new credit or both', () => {
    for (const change of [
      { name: 'Mais (erfunden)' },
      { credit_cents: 50 },
      { name: 'Mais (erfunden)', credit_cents: 0 },
    ]) {
      expect(UpdateMenuItemIngredientInputSchema.safeParse({ ...base, ...change }).success).toBe(
        true,
      );
    }
  });

  it('rejects a call that changes nothing', () => {
    expect(UpdateMenuItemIngredientInputSchema.safeParse(base).success).toBe(false);
  });

  it('applies the same limits as creating', () => {
    for (const change of [
      { name: '' },
      { name: 'x'.repeat(101) },
      { credit_cents: -1 },
      { credit_cents: 1.5 },
      { credit_cents: MAX_INGREDIENT_CREDIT_CENTS + 1 },
    ]) {
      expect(UpdateMenuItemIngredientInputSchema.safeParse({ ...base, ...change }).success).toBe(
        false,
      );
    }
  });
});

describe('ArchiveMenuItemIngredientInputSchema', () => {
  it('needs only the ingredient, the role and the actor', () => {
    const input = { role: 'owner', actor: ACTOR, ingredient_id: INGREDIENT_ID };
    expect(ArchiveMenuItemIngredientInputSchema.safeParse(input).success).toBe(true);
    expect(
      ArchiveMenuItemIngredientInputSchema.safeParse({ ...input, ingredient_id: 'x' }).success,
    ).toBe(false);
  });
});

describe('HTTP bodies of the ingredient routes', () => {
  const forbidden = [
    { role: 'owner' },
    { actor: ACTOR },
    { tenant_id: ITEM_ID },
    { item_id: ITEM_ID },
    { ingredient_id: INGREDIENT_ID },
  ];

  it('accepts only the fields a client may set', () => {
    const create = { name: 'Mais (erfunden)', credit_cents: 50 };
    expect(CreateMenuItemIngredientBodySchema.safeParse(create).success).toBe(true);
    expect(UpdateMenuItemIngredientBodySchema.safeParse({ credit_cents: 50 }).success).toBe(true);
    expect(UpdateMenuItemIngredientBodySchema.safeParse({ name: 'Mais' }).success).toBe(true);
    expect(ArchiveMenuItemIngredientBodySchema.safeParse({}).success).toBe(true);
  });

  it('rejects an empty update', () => {
    expect(UpdateMenuItemIngredientBodySchema.safeParse({}).success).toBe(false);
  });

  it.each(forbidden)('rejects %o as a foreign field', (field) => {
    const create = { name: 'Mais (erfunden)', credit_cents: 50, ...field };
    expect(CreateMenuItemIngredientBodySchema.safeParse(create).success).toBe(false);
    expect(UpdateMenuItemIngredientBodySchema.safeParse({ name: 'Mais', ...field }).success).toBe(
      false,
    );
    expect(ArchiveMenuItemIngredientBodySchema.safeParse(field).success).toBe(false);
  });
});

describe('ingredient events', () => {
  const TYPES = ['menu_ingredient.created', 'menu_ingredient.updated', 'menu_ingredient.archived'];

  it.each(TYPES)('knows the event type %s', (type) => {
    expect(OrderEventTypeSchema.safeParse(type).success).toBe(true);
  });

  it('logs without an order', () => {
    const result = OrderEventInputSchema.safeParse({
      type: 'menu_ingredient.archived',
      actor: ACTOR,
      payload: { item_id: ITEM_ID, ingredient_id: INGREDIENT_ID },
    });
    expect(result.success).toBe(true);
  });
});
