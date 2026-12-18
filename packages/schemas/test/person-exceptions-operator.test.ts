import { describe, expect, it } from 'vitest';
import { CreateOrderInputSchema, SaveOrderQuoteInputSchema } from '@fluvo/schemas';

// Der Betreiber darf im Betrieb eines Restaurants eine Kombi waehlen (ADR 0075 Punkt 3), aber keine Personen-Ausnahme
// geben: Gesamtpreis von Hand (ADR 0048), Mindestbestellwert erlassen (FA-05 Ausnahme 4b), Strasse oder Hausnummer offen
// lassen (ADR 0040) bleiben einer Person des Restaurants vorbehalten. Geprueft wird am Akteur, nie am Kanal (Regel 3).
// Gegenprobe je Fall: Dieselbe Eingabe eines Mitarbeiters gilt. Erfundene IDs und Adressen.

const OPERATOR = 'operator:0b0b0b0b-0000-4000-8000-000000000303';
const STAFF = 'user:0a0a0a0a-0000-4000-8000-000000000303';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const CONVERSATION = '44444444-4444-4444-8444-444444444444';
const ADDRESS = { street: 'Teststraße', house_number: '7a', postal_code: '99901' } as const;
const items = [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }] as const;

const { street: _street, ...withoutStreet } = ADDRESS;
const { house_number: _houseNumber, ...withoutHouseNumber } = ADDRESS;

// Je Personen-Ausnahme ein Entwurf (ohne Akteur, Kanal und Schluessel) und der Pfad des erwarteten Fehlers.
const exceptions = [
  [
    'a total set by hand',
    { order_type: 'pickup', items, manual_total_cents: 1200 },
    'manual_total_cents',
  ],
  [
    'a waived minimum order value',
    { order_type: 'delivery', items, delivery_address: ADDRESS, waive_minimum_order: true },
    'waive_minimum_order',
  ],
  [
    'a missing street',
    { order_type: 'delivery', items, delivery_address: withoutStreet },
    'delivery_address.street',
  ],
  [
    'a missing house number',
    { order_type: 'delivery', items, delivery_address: withoutHouseNumber },
    'delivery_address.house_number',
  ],
] as const;

function issuePaths(result: {
  readonly success: boolean;
  readonly error?: { readonly issues: readonly { readonly path: readonly PropertyKey[] }[] };
}): readonly string[] {
  if (result.success || result.error === undefined) return [];
  return result.error.issues.map((issue) => issue.path.map(String).join('.'));
}

describe('guard: CreateOrderInputSchema keeps the person exceptions from the operator', () => {
  const order = (draft: (typeof exceptions)[number][1], actor: string) => ({
    ...draft,
    channel: 'manual',
    actor,
    idempotency_key: 'betreiber-ausnahme-0001',
  });

  it.each(exceptions)('rejects %s by the operator', (_name, draft, path) => {
    const parsed = CreateOrderInputSchema.safeParse(order(draft, OPERATOR));
    expect(parsed.success).toBe(false);
    expect(issuePaths(parsed)).toEqual([path]);
  });

  it.each(exceptions)('accepts %s by a staff member', (_name, draft) => {
    expect(CreateOrderInputSchema.safeParse(order(draft, STAFF)).success).toBe(true);
  });
});

describe('guard: SaveOrderQuoteInputSchema keeps the person exceptions from the operator', () => {
  const save = (draft: (typeof exceptions)[number][1], actor: string) => ({
    conversation_ref: CONVERSATION,
    actor,
    draft,
  });

  it.each(exceptions)('rejects %s by the operator', (_name, draft, path) => {
    const parsed = SaveOrderQuoteInputSchema.safeParse(save(draft, OPERATOR));
    expect(parsed.success).toBe(false);
    expect(issuePaths(parsed)).toEqual([`draft.${path}`]);
  });

  it.each(exceptions)('accepts %s by a staff member', (_name, draft) => {
    expect(SaveOrderQuoteInputSchema.safeParse(save(draft, STAFF)).success).toBe(true);
  });
});
