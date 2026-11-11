import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  DeliveryPlacesResponseSchema,
  StreetSuggestionSchema,
  type DeliveryPlace,
  type StreetSuggestion,
} from '@fluvo/schemas';
import {
  addItem,
  applySendOutcome,
  createDraft,
  quoteDraftOf,
  setAddressField,
  setCustomerField,
  setPlace,
  submitDraft,
  pickStreetSuggestion,
  type DraftEdit,
  type OrderDraft,
  type StreetPick,
} from './order-draft';

// Übernahme eines Straßenvorschlags in den Entwurf einer Lieferung. Übernommen wird der Straßenname.
// Gehört die Straße eindeutig zu einem Ort (`zone_id`) und steht dieser Ort in der geladenen Ortsliste,
// wird er gesetzt — ein schon gewählter anderer Ort wird überschrieben, und das Ergebnis sagt es
// („Ort geändert“). Ohne eindeutigen Ort bleibt der Ort unverändert; fehlt er, sagt das Ergebnis „bitte
// Ort wählen“. Nennt der Vorschlag einen Ort, den die geladene Ortsliste nicht anbietet, bleibt der Ort
// ebenfalls unverändert, und das Ergebnis sagt `unlisted` (der Ort ist nicht wählbar — prüfen). Ist die
// Ortsliste gar nicht geladen (`null`), behauptet das Ergebnis keinen mehrdeutigen Ort, sondern sagt
// `places_unavailable`. PLZ und Ortsteil kommen immer vom Ort
// der Ortsliste, nie aus dem Vorschlag (ADR 0029: die Liste schlägt nur vor). Eine frei getippte Straße
// bleibt möglich. Erfundene Testdaten.

const DRAFT_A = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000a';
const ITEM_23 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const LARGE_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const PHONE = '+49 30 23125 402';
const HOUSE = '7a';
const FLOOR = '2. OG (erfunden)';

const PLACE_ALTDORF = '0d2d0d2d-0d2d-4d2d-8d2d-000000000001';
const PLACE_NEUDORF = '0d2d0d2d-0d2d-4d2d-8d2d-000000000003';
// Ein Gebiet, das die Ortsliste nicht anbietet (etwa unter `incomplete`).
const PLACE_NOT_LISTED = '0d2d0d2d-0d2d-4d2d-8d2d-000000000099';

const PLACES = DeliveryPlacesResponseSchema.parse({
  places: [
    {
      zone_id: PLACE_ALTDORF,
      name: 'Altdorf (erfunden)',
      postal_code: '99911',
    },
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000002',
      name: 'Teststadt-Mitte (erfunden)',
      postal_code: '99910',
    },
    {
      zone_id: PLACE_NEUDORF,
      name: 'Neudorf/Nord (erfunden)',
      postal_code: '99912',
    },
  ],
  incomplete: [],
}).places;

// Die Zone, wie der Entwurf sie hält: mit ihrem Namen als Ortsteil (ADR 0053).
function held(place: DeliveryPlace): DeliveryPlace & { readonly district: string } {
  return { ...place, district: place.name };
}

function place(id: string): DeliveryPlace {
  const found = PLACES.find((candidate) => candidate.zone_id === id);
  if (found === undefined) throw new Error('test setup: place');
  return found;
}

const ALTDORF = place(PLACE_ALTDORF);
const NEUDORF = place(PLACE_NEUDORF);

// Ort und Ortsteil des Vorschlags weichen absichtlich vom Ort der Ortsliste ab: sie dürfen nirgends
// ankommen.
const LINIENWEG: StreetSuggestion = StreetSuggestionSchema.parse({
  street: 'Linienweg (erfunden)',
  city: 'Vorschlagsstadt (erfunden)',
  district: 'Vorschlagsteil (erfunden)',
  postal_code: '99911',
  zone_id: PLACE_ALTDORF,
});
const LINDENALLEE: StreetSuggestion = StreetSuggestionSchema.parse({
  street: 'Lindenallee (erfunden)',
  city: 'Teststadt (erfunden)',
  district: 'Neudorf (erfunden)',
  postal_code: '99912',
  zone_id: PLACE_NEUDORF,
});
const LINDENHOF: StreetSuggestion = StreetSuggestionSchema.parse({
  street: 'Lindenhof (erfunden)',
  city: 'Teststadt (erfunden)',
  district: null,
  postal_code: '99912',
  zone_id: null,
});
const LINDENPFAD: StreetSuggestion = StreetSuggestionSchema.parse({
  street: 'Lindenpfad (erfunden)',
  city: 'Teststadt (erfunden)',
  district: 'Unbekanntteil (erfunden)',
  postal_code: '99914',
  zone_id: PLACE_NOT_LISTED,
});

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: edit failed (${edit.reason})`);
  return edit.draft;
}

function picked(result: StreetPick): Extract<StreetPick, { readonly ok: true }> {
  if (!result.ok) throw new Error(`test setup: pick failed (${result.reason})`);
  return result;
}

function deliveryWithLine(): OrderDraft {
  return ok(addItem(createDraft(DRAFT_A, 'delivery'), ITEM_23, LARGE_23));
}

describe('pickStreetSuggestion: Straße und eindeutiger Zone', () => {
  it('übernimmt den Straßennamen und die Zone aus der Zonenliste, wenn noch keine gewählt ist', () => {
    let before = ok(setAddressField(deliveryWithLine(), 'houseNumber', HOUSE));
    before = ok(setAddressField(before, 'floor', FLOOR));

    const result = picked(pickStreetSuggestion(before, LINIENWEG, PLACES));

    expect(result.place).toBe('set');
    expect(result.draft.address).toEqual({
      street: 'Linienweg (erfunden)',
      houseNumber: HOUSE,
      floor: FLOOR,
      place: held(ALTDORF),
    });
    expect(result.draft).not.toBe(before);
    expect(before.address.street).toBe('');
    expect(before.address.place).toBeNull();
  });

  it('überschreibt eine schon gewählte andere Zone und meldet „Zone geändert“', () => {
    const before = ok(setPlace(deliveryWithLine(), ALTDORF));

    const result = picked(pickStreetSuggestion(before, LINDENALLEE, PLACES));

    expect(result.place).toBe('changed');
    expect(result.draft.address.place).toEqual(held(NEUDORF));
    expect(result.draft.address.street).toBe('Lindenallee (erfunden)');
  });

  it('meldet keinen Wechsel, wenn die eindeutige Zone schon gewählt ist', () => {
    const before = ok(setPlace(deliveryWithLine(), ALTDORF));

    const result = picked(pickStreetSuggestion(before, LINIENWEG, PLACES));

    expect(result.place).toBe('kept');
    expect(result.draft.address.place).toEqual(held(ALTDORF));
  });
});

describe('pickStreetSuggestion: kein eindeutiger Zone', () => {
  it('lässt die Zone leer und meldet „bitte Zone wählen“, wenn die Straße zu keiner eindeutigen Zone gehört', () => {
    const result = picked(pickStreetSuggestion(deliveryWithLine(), LINDENHOF, PLACES));

    expect(result.place).toBe('missing');
    expect(result.draft.address.street).toBe('Lindenhof (erfunden)');
    expect(result.draft.address.place).toBeNull();
  });

  it('behält eine schon gewählte Zone, wenn die Straße zu keiner eindeutigen Zone gehört', () => {
    const before = ok(setPlace(deliveryWithLine(), ALTDORF));

    const result = picked(pickStreetSuggestion(before, LINDENHOF, PLACES));

    expect(result.place).toBe('kept');
    expect(result.draft.address.place).toEqual(held(ALTDORF));
    expect(result.draft.address.street).toBe('Lindenhof (erfunden)');
  });

  it('meldet eine Zone, die die Zonenliste nicht anbietet, als `unlisted` und lässt die Zone unverändert', () => {
    const empty = picked(pickStreetSuggestion(deliveryWithLine(), LINDENPFAD, PLACES));
    const chosen = picked(
      pickStreetSuggestion(ok(setPlace(deliveryWithLine(), NEUDORF)), LINDENPFAD, PLACES),
    );

    expect(empty.place).toBe('unlisted');
    expect(empty.draft.address.place).toBeNull();
    expect(empty.draft.address.street).toBe('Lindenpfad (erfunden)');
    expect(chosen.place).toBe('unlisted');
    expect(chosen.draft.address.place).toEqual(held(NEUDORF));
  });

  it('meldet bei geladener, aber leerer Zonenliste eine eindeutige Zone als `unlisted`', () => {
    const result = picked(pickStreetSuggestion(deliveryWithLine(), LINIENWEG, []));

    expect(result.place).toBe('unlisted');
    expect(result.draft.address.place).toBeNull();
    expect(result.draft.address.street).toBe('Linienweg (erfunden)');
  });
});

describe('pickStreetSuggestion: Zonenliste nicht geladen', () => {
  it('setzt keine Zone und meldet `places_unavailable` statt „keine eindeutige Zone“', () => {
    const result = picked(pickStreetSuggestion(deliveryWithLine(), LINIENWEG, null));

    expect(result.place).toBe('places_unavailable');
    expect(result.draft.address.place).toBeNull();
    expect(result.draft.address.street).toBe('Linienweg (erfunden)');
  });

  it('behält eine schon gewählte Zone, ohne sie mit dem Vorschlag zu vergleichen', () => {
    const before = ok(setPlace(deliveryWithLine(), NEUDORF));

    const result = picked(pickStreetSuggestion(before, LINIENWEG, null));

    expect(result.place).toBe('kept');
    expect(result.draft.address.place).toEqual(held(NEUDORF));
    expect(result.draft.address.street).toBe('Linienweg (erfunden)');
  });

  it('meldet eine Straße ohne eindeutige Zone weiterhin als `missing`', () => {
    const result = picked(pickStreetSuggestion(deliveryWithLine(), LINDENHOF, null));

    expect(result.place).toBe('missing');
    expect(result.draft.address.place).toBeNull();
  });
});

describe('pickStreetSuggestion: PLZ und Ortsteil nur vom Zone', () => {
  it('fragt die Vorschau mit PLZ und Ortsteil der Zone aus der Zonenliste', () => {
    const { draft } = picked(pickStreetSuggestion(deliveryWithLine(), LINIENWEG, PLACES));

    expect(quoteDraftOf(draft)).toMatchObject({
      delivery_address: { postal_code: '99911', city_district: 'Altdorf (erfunden)' },
    });
  });

  it('schickt beim Anlegen weder Zone noch Ortsteil des Vorschlags', () => {
    let draft = picked(pickStreetSuggestion(deliveryWithLine(), LINIENWEG, PLACES)).draft;
    draft = ok(setAddressField(draft, 'houseNumber', HOUSE));
    draft = ok(setCustomerField(draft, 'phone', PHONE));

    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error(`test setup: submit failed (${sent.reason})`);

    expect(CreateOrderBodySchema.safeParse(sent.body).success).toBe(true);
    expect(sent.body).toHaveProperty('delivery_address', {
      street: 'Linienweg (erfunden)',
      house_number: HOUSE,
      postal_code: '99911',
      city_district: 'Altdorf (erfunden)',
    });
    const text = JSON.stringify(sent.body);
    expect(text).not.toContain('Vorschlagsstadt');
    expect(text).not.toContain('Vorschlagsteil');
  });

  it('übernimmt nichts aus dem Vorschlag in den Entwurf außer dem Straßennamen', () => {
    const { draft } = picked(pickStreetSuggestion(deliveryWithLine(), LINDENPFAD, PLACES));

    const text = JSON.stringify(draft);
    expect(text).not.toContain('Unbekanntteil');
    expect(text).not.toContain('99914');
    expect(text).not.toContain(PLACE_NOT_LISTED);
  });
});

describe('pickStreetSuggestion: freie Straße, Ablehnungen, Sperre', () => {
  it('lässt die Straße nach der Übernahme frei ändern, ohne die Zone anzutasten', () => {
    const { draft } = picked(pickStreetSuggestion(deliveryWithLine(), LINIENWEG, PLACES));

    const edited = ok(setAddressField(draft, 'street', 'Linienweg Hinterhof (erfunden)'));

    expect(edited.address.street).toBe('Linienweg Hinterhof (erfunden)');
    expect(edited.address.place).toEqual(held(ALTDORF));
  });

  it('erledigt eine beanstandete Straße wie das Tippen', () => {
    let draft = ok(setPlace(deliveryWithLine(), ALTDORF));
    draft = ok(setAddressField(draft, 'street', 'Alter Weg (erfunden)'));
    draft = ok(setAddressField(draft, 'houseNumber', HOUSE));
    draft = ok(setCustomerField(draft, 'phone', PHONE));
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const rejected = applySendOutcome(sent.draft, sent.body, {
      status: 'rejected',
      error: 'invalid_input',
      paths: ['delivery_address.street'],
    });

    const result = picked(pickStreetSuggestion(rejected, LINIENWEG, PLACES));

    expect(result.draft.submission).toMatchObject({ kind: 'editing', rejection: null });
  });

  it('erledigt eine Ablehnung außerhalb des Liefergebiets, wenn die Zone wechselt', () => {
    let draft = ok(setPlace(deliveryWithLine(), ALTDORF));
    draft = ok(setAddressField(draft, 'street', 'Alter Weg (erfunden)'));
    draft = ok(setAddressField(draft, 'houseNumber', HOUSE));
    draft = ok(setCustomerField(draft, 'phone', PHONE));
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const rejected = applySendOutcome(sent.draft, sent.body, {
      status: 'rejected',
      error: 'outside_delivery_area',
      paths: [],
    });

    const result = picked(pickStreetSuggestion(rejected, LINDENALLEE, PLACES));

    expect(result.place).toBe('changed');
    expect(result.draft.submission).toMatchObject({ kind: 'editing', rejection: null });
  });

  it('ändert einen gesperrten Entwurf nicht („locked“)', () => {
    let draft = ok(setPlace(deliveryWithLine(), ALTDORF));
    draft = ok(setAddressField(draft, 'street', 'Alter Weg (erfunden)'));
    draft = ok(setAddressField(draft, 'houseNumber', HOUSE));
    draft = ok(setCustomerField(draft, 'phone', PHONE));
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const locked = applySendOutcome(sent.draft, sent.body, { status: 'unclear' });

    expect(pickStreetSuggestion(locked, LINDENALLEE, PLACES)).toEqual({
      ok: false,
      reason: 'locked',
    });
    expect(pickStreetSuggestion(sent.draft, LINDENALLEE, PLACES)).toEqual({
      ok: false,
      reason: 'locked',
    });
  });
});
