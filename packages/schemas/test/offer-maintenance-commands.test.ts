import {
  ArchiveOfferInputSchema,
  OfferActiveChangedPayloadSchema,
  OfferArchivedPayloadSchema,
  OfferUpdatedPayloadSchema,
  SetOfferActiveBodySchema,
  SetOfferActiveInputSchema,
  UpdateOfferBodySchema,
  UpdateOfferInputSchema,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Eingaben zum Aendern, Ein- und Ausschalten und Entfernen eines Tagespreis-Angebots (ADR 0065 Punkt 2). Rolle, Akteur
// und Tenant setzt die aufrufende Schicht, die Angebots-ID kommt aus dem Pfad. Art der Auswahl, Kategorie und Groesse
// sind nach dem Anlegen fest: Der Koerper kennt sie nicht (`.strict()`). Gerichte aendern sich nur als Zugaenge und
// Abgaenge. Die Ereignisse tragen nur IDs und Zahlen (ADR 0052).

const OFFER = '77777777-7777-4777-8777-777777777801';
const CATEGORY = '77777777-7777-4777-8777-777777777802';
const SIZE = '77777777-7777-4777-8777-777777777803';
const ITEM_A = '77777777-7777-4777-8777-777777777804';
const ITEM_B = '77777777-7777-4777-8777-777777777805';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000180';

const SESSION = { role: 'owner', actor: ACTOR } as const;

describe('UpdateOfferInputSchema', () => {
  it('accepts each field of the patch on its own, with names trimmed and days as given', () => {
    const patches: Record<string, unknown>[] = [
      { name: '  Pizzatag  (erfunden) ' },
      { price_cents: 650 },
      { weekdays: [5, 1] },
      { order_types: ['delivery'] },
      // Ob nach dem Patch noch ein Tag bleibt, prueft der Befehl gegen den gespeicherten Stand.
      { weekdays: [] },
      { holidays: true },
      { holidays: false },
      { add_items: [{ item_id: ITEM_A, size_id: SIZE }] },
      { remove_items: [{ item_id: ITEM_B, size_id: null }] },
      { add_excluded_item_ids: [ITEM_A] },
      { remove_excluded_item_ids: [ITEM_B] },
    ];
    for (const patch of patches) {
      expect(
        UpdateOfferInputSchema.safeParse({ ...SESSION, offer_id: OFFER, ...patch }).success,
      ).toBe(true);
    }
    expect(
      UpdateOfferInputSchema.parse({ ...SESSION, offer_id: OFFER, name: '  Pizzatag  (erfunden) ' })
        .name,
    ).toBe('Pizzatag (erfunden)');
  });

  it.each<[string, Record<string, unknown>]>([
    ['a blank name', { name: '   ' }],
    ['holidays that are not a flag', { holidays: 'ja' }],
    ['no order type', { order_types: [] }],
    ['a price of zero', { price_cents: 0 }],
    ['the kind of selection', { selection: { mode: 'items', items: [] } }],
    ['the category', { category_id: CATEGORY }],
    ['the size', { size_id: SIZE }],
    ['on/off', { active: false }],
    ['list entries and exceptions at once', { add_items: [], add_excluded_item_ids: [ITEM_A] }],
    [
      'list entries removed and exceptions taken back at once',
      { remove_items: [], remove_excluded_item_ids: [ITEM_A] },
    ],
    ['an entry with a role', { add_items: [{ item_id: ITEM_A, size_id: null, role: 'exclude' }] }],
    ['an unknown field', { tenant_id: CATEGORY }],
  ])('rejects %s', (_label, patch) => {
    expect(
      UpdateOfferInputSchema.safeParse({ ...SESSION, offer_id: OFFER, price_cents: 650, ...patch })
        .success,
    ).toBe(false);
  });

  it('rejects a patch without any field', () => {
    expect(UpdateOfferInputSchema.safeParse({ ...SESSION, offer_id: OFFER }).success).toBe(false);
  });
});

describe('UpdateOfferBodySchema', () => {
  it('accepts a patch with the key and requires the key', () => {
    expect(
      UpdateOfferBodySchema.safeParse({ price_cents: 650, idempotency_key: 'offer-update-0001' })
        .success,
    ).toBe(true);
    expect(UpdateOfferBodySchema.safeParse({ price_cents: 650 }).success).toBe(false);
  });

  it.each([
    ['role', 'owner'],
    ['actor', ACTOR],
    ['offer_id', OFFER],
    ['category_id', CATEGORY],
  ])('rejects %s in the body', (field, value) => {
    expect(
      UpdateOfferBodySchema.safeParse({
        price_cents: 650,
        idempotency_key: 'offer-update-0001',
        [field]: value,
      }).success,
    ).toBe(false);
  });
});

describe('switching and removing', () => {
  it('accepts on/off and removing with the offer, and nothing else in the body', () => {
    expect(
      SetOfferActiveInputSchema.safeParse({ ...SESSION, offer_id: OFFER, active: false }).success,
    ).toBe(true);
    expect(ArchiveOfferInputSchema.safeParse({ ...SESSION, offer_id: OFFER }).success).toBe(true);
    expect(SetOfferActiveBodySchema.safeParse({ active: true }).success).toBe(true);
    expect(SetOfferActiveBodySchema.safeParse({ active: true, offer_id: OFFER }).success).toBe(
      false,
    );
    expect(SetOfferActiveBodySchema.safeParse({}).success).toBe(false);
    expect(
      ArchiveOfferInputSchema.safeParse({ ...SESSION, offer_id: OFFER, active: false }).success,
    ).toBe(false);
  });
});

describe('event payloads', () => {
  const UPDATED = {
    offer_id: OFFER,
    name_changed: true,
    price_cents: { from: 700, to: 650 },
    weekdays: { from: [1], to: [1, 5] },
    order_types: { from: ['delivery', 'pickup'], to: ['pickup'] },
    items_added: [{ item_id: ITEM_A, size_id: SIZE, role: 'include' }],
    items_removed: [{ item_id: ITEM_B, size_id: null, role: 'include' }],
    requested: { name: true, price_cents: 650, weekdays: [1, 5], order_types: ['pickup'] },
  };

  it('reads a change of the holidays from and to, and the requested flag', () => {
    const withHolidays = {
      ...UPDATED,
      holidays: { from: false, to: true },
      requested: { ...UPDATED.requested, holidays: true },
    };
    expect(OfferUpdatedPayloadSchema.parse(withHolidays)).toEqual(withHolidays);
    expect(
      OfferUpdatedPayloadSchema.safeParse({ ...UPDATED, holidays: { from: false } }).success,
    ).toBe(false);
  });

  it('reads a change with only ids and numbers; unchanged values are absent', () => {
    expect(OfferUpdatedPayloadSchema.parse(UPDATED)).toEqual(UPDATED);
    const { price_cents: _p, weekdays: _w, order_types: _o, ...only } = UPDATED;
    expect(OfferUpdatedPayloadSchema.parse(only)).toEqual(only);
    expect(OfferActiveChangedPayloadSchema.parse({ offer_id: OFFER, active: false })).toEqual({
      offer_id: OFFER,
      active: false,
    });
    expect(OfferArchivedPayloadSchema.parse({ offer_id: OFFER })).toEqual({ offer_id: OFFER });
  });

  it.each<[string, Record<string, unknown>]>([
    ['a name', { name: 'Pizzatag (erfunden)' }],
    [
      'an entry with a name',
      { items_added: [{ item_id: ITEM_A, size_id: null, role: 'include', name: 'x' }] },
    ],
    ['no flag for the name', { name_changed: undefined }],
    ['the requested name itself', { requested: { name: 'Pizzatag (erfunden)' } }],
    ['no requested values', { requested: undefined }],
  ])('rejects a change payload with %s', (_label, change) => {
    expect(OfferUpdatedPayloadSchema.safeParse({ ...UPDATED, ...change }).success).toBe(false);
  });

  it('rejects names in the other payloads', () => {
    expect(
      OfferActiveChangedPayloadSchema.safeParse({ offer_id: OFFER, active: true, name: 'x' })
        .success,
    ).toBe(false);
    expect(OfferArchivedPayloadSchema.safeParse({ offer_id: OFFER, name: 'x' }).success).toBe(
      false,
    );
  });
});
