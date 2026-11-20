import { describe, expect, it } from 'vitest';
import {
  CLIENT_API_ROUTES,
  ComboRejectionResponseSchema,
  CreateComboOfferBodySchema,
  MAX_COMBO_PIECES,
  OwnerComboSchema,
  UpdateComboOfferBodySchema,
} from '../src/index.js';

// Formen der Kombi-Routen (ADR 0065, Nachtrag 2026-11-19): Ablehnungen mit eigens gelisteten Codes und der Stelle
// des Bestandteils, Warnungen der Inhaber-Liste mit oder ohne Stelle, Bodies ohne Rolle, Akteur und Tenant. Erfundene
// IDs.

const ID = '00000000-0000-4000-8000-0000000000f1';

describe('ComboRejectionResponseSchema', () => {
  it('accepts the codes of a combo with the fields each one carries', () => {
    for (const rejection of [
      { ok: false, error: 'no_components' },
      { ok: false, error: 'too_many_pieces' },
      { ok: false, error: 'request_in_progress' },
      { ok: false, error: 'toppings_missing', component_index: 0 },
      { ok: false, error: 'topping_duplicate', component_index: MAX_COMBO_PIECES - 1 },
      { ok: false, error: 'size_not_priced', component_index: 2, item_ids: [ID] },
    ]) {
      expect(ComboRejectionResponseSchema.safeParse(rejection).success, rejection.error).toBe(true);
    }
  });

  it('rejects a component code without its place, a place out of range and codes of other commands', () => {
    for (const rejection of [
      { ok: false, error: 'toppings_missing' },
      { ok: false, error: 'no_items' },
      { ok: false, error: 'no_components', component_index: 0 },
      { ok: false, error: 'toppings_missing', component_index: MAX_COMBO_PIECES },
      { ok: false, error: 'size_not_priced', component_index: 0 },
      { ok: false, error: 'holiday_taken' },
      { ok: false, error: 'not_found' },
    ]) {
      expect(ComboRejectionResponseSchema.safeParse(rejection).success, rejection.error).toBe(
        false,
      );
    }
  });
});

describe('the warnings of the owner list', () => {
  const combo = (warnings: unknown[]) => ({
    id: ID,
    name: 'Kombi (erfunden)',
    price_cents: 2800,
    weekdays: [1],
    holidays: false,
    order_types: ['pickup'],
    active: true,
    components: [],
    cheapest_list_price_sum_cents: null,
    applies_today: false,
    warnings,
  });

  it('a warning about the combo has no place, one about a component has one', () => {
    expect(
      OwnerComboSchema.safeParse(
        combo([
          { code: 'not_cheaper', component_index: null },
          { code: 'topping_not_offered', component_index: 1 },
        ]),
      ).success,
    ).toBe(true);
    for (const warning of [
      { code: 'not_cheaper', component_index: 0 },
      { code: 'topping_not_offered', component_index: null },
      { code: 'gibt_es_nicht', component_index: null },
    ]) {
      expect(OwnerComboSchema.safeParse(combo([warning])).success, warning.code).toBe(false);
    }
  });
});

describe('route bodies', () => {
  const body = {
    name: 'Kombi (erfunden)',
    price_cents: 2800,
    weekdays: [1],
    order_types: ['pickup'],
    active: true,
    components: [],
    idempotency_key: 'combo-00000000-0000-4000-8000-000000000001',
  };

  it('creating needs the key and knows no role, actor or tenant', () => {
    expect(CreateComboOfferBodySchema.safeParse(body).success).toBe(true);
    const { idempotency_key: _key, ...withoutKey } = body;
    expect(CreateComboOfferBodySchema.safeParse(withoutKey).success).toBe(false);
    for (const extra of [{ role: 'owner' }, { actor: 'user:x' }, { tenant_id: ID }]) {
      expect(CreateComboOfferBodySchema.safeParse({ ...body, ...extra }).success).toBe(false);
    }
  });

  it('changing needs the key and at least one value, and knows no offer id', () => {
    const key = { idempotency_key: body.idempotency_key };
    expect(UpdateComboOfferBodySchema.safeParse({ ...key, price_cents: 2500 }).success).toBe(true);
    expect(UpdateComboOfferBodySchema.safeParse(key).success).toBe(false);
    expect(UpdateComboOfferBodySchema.safeParse({ price_cents: 2500 }).success).toBe(false);
    expect(
      UpdateComboOfferBodySchema.safeParse({ ...key, price_cents: 2500, offer_id: ID }).success,
    ).toBe(false);
  });
});

// Fehlermeldungen des Tablets nennen die Route nur als Muster aus der festen Liste (ADR 0060).
describe('CLIENT_API_ROUTES', () => {
  it('lists the routes of the combos, so tablet reports name them as patterns', () => {
    expect(CLIENT_API_ROUTES).toEqual(
      expect.arrayContaining([
        '/api/offers/combos',
        '/api/offers/combos/:id',
        '/api/offers/combos/toppings',
      ]),
    );
  });
});
