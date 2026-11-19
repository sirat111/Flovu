import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  DeliveryPlacesResponseSchema,
  RememberedCustomerSchema,
  type CreateOrderBody,
  type DeliveryPlace,
  type RememberedCustomer,
} from '@fluvo/schemas';
import {
  addItem,
  createDraft,
  rememberAsked,
  setAddressField,
  setCustomerField,
  setOrderType,
  setPlace,
  setRemember,
  submitDraft,
  takeOverCustomer,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';

// „Adresse merken?“ und die Übernahme eines gemerkten Kunden im Entwurf (ADR 0066, FA-05 T1–T3). Gefragt wird nur
// bei einer Lieferung mit Straße; der Body trägt dann die Antwort (`yes`/`no`) oder `not_asked`, wenn sie fehlt.
// Abholung und Mitnehmen tragen kein Feld (fehlend = nicht gefragt). Die Übernahme füllt Name und die ganze Adresse,
// bestimmt die Zone wie eine von Hand gewählte (aus PLZ und Ortsteil, nur aus der geladenen Ortsliste), setzt
// „merken“ auf Ja (ADR 0066) und gilt, bis die Rufnummer sich ändert. Erfundene Testdaten.

const DRAFT_ID = '0a1a0a1a-0a1a-4a1a-8a1a-0000000000a1';
const ITEM_23 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const LARGE_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const PHONE = '+49 30 23125 502';

const PLACES = DeliveryPlacesResponseSchema.parse({
  places: [
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
      name: 'Altdorf (erfunden)',
      postal_code: '99911',
    },
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000003',
      name: 'Neudorf/Nord (erfunden)',
      postal_code: '99912',
    },
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000004',
      name: 'Neudorf/Süd (erfunden)',
      postal_code: '99912',
    },
  ],
  incomplete: [],
}).places;

function placeNamed(name: string): DeliveryPlace {
  const found = PLACES.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error('test setup: place');
  return found;
}

const ALTDORF = placeNamed('Altdorf (erfunden)');
const NEUDORF_SOUTH = placeNamed('Neudorf/Süd (erfunden)');

const REMEMBERED: RememberedCustomer = RememberedCustomerSchema.parse({
  id: '0c5c0c5c-0c5c-4c5c-8c5c-000000000001',
  name: 'Testkundin Gemerkt (erfunden)',
  phone_display: '030 23125 502',
  street: 'Linienweg (erfunden)',
  house_number: '7a',
  postal_code: '99911',
  city_district: 'Altdorf (erfunden)',
  floor: '2. OG (erfunden)',
});

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function deliveryDraft(): OrderDraft {
  const withItem = ok(addItem(createDraft(DRAFT_ID, 'delivery'), ITEM_23, LARGE_23));
  return ok(setPlace(ok(setCustomerField(withItem, 'phone', PHONE)), ALTDORF));
}

function withStreet(draft: OrderDraft): OrderDraft {
  return ok(
    setAddressField(
      ok(setAddressField(draft, 'street', 'Linienweg (erfunden)')),
      'houseNumber',
      '7a',
    ),
  );
}

function bodyOf(draft: OrderDraft): CreateOrderBody {
  const submit = submitDraft(draft, null);
  if (!submit.ok) throw new Error(`test setup: ${submit.reason}`);
  expect(CreateOrderBodySchema.safeParse(submit.body).success).toBe(true);
  return submit.body;
}

describe('„Adresse merken?“ im Entwurf', () => {
  it('ist am Anfang unbeantwortet', () => {
    expect(createDraft(DRAFT_ID, 'delivery').remember).toBeNull();
  });

  it('wird nur bei einer Lieferung mit Straße gefragt', () => {
    expect(rememberAsked(deliveryDraft())).toBe(false);
    expect(rememberAsked(withStreet(deliveryDraft()))).toBe(true);
    expect(rememberAsked(ok(setAddressField(deliveryDraft(), 'street', '   ')))).toBe(false);
    expect(rememberAsked(setOrderType(withStreet(deliveryDraft()), 'pickup'))).toBe(false);
  });

  it('schickt bei einer Lieferung „Ja“ als yes und „Nein“ als no', () => {
    expect(bodyOf(ok(setRemember(withStreet(deliveryDraft()), 'yes')))).toHaveProperty(
      'remember_customer',
      'yes',
    );
    expect(bodyOf(ok(setRemember(withStreet(deliveryDraft()), 'no')))).toHaveProperty(
      'remember_customer',
      'no',
    );
  });

  it('schickt bei einer Lieferung ohne Antwort not_asked', () => {
    expect(bodyOf(withStreet(deliveryDraft()))).toHaveProperty('remember_customer', 'not_asked');
  });

  it('schickt ohne Straße not_asked, auch wenn vorher Ja gewählt war (die Frage steht dann nicht da)', () => {
    const answered = ok(setRemember(withStreet(deliveryDraft()), 'yes'));
    const cleared = ok(setAddressField(answered, 'street', ''));

    expect(bodyOf(cleared)).toHaveProperty('remember_customer', 'not_asked');
  });

  it('schickt bei Abholung und Mitnehmen kein Feld, auch nach einer Antwort in der Lieferung', () => {
    const answered = ok(setRemember(withStreet(deliveryDraft()), 'yes'));

    expect(bodyOf(setOrderType(answered, 'pickup'))).not.toHaveProperty('remember_customer');
    expect(bodyOf(setOrderType(answered, 'takeaway'))).not.toHaveProperty('remember_customer');
  });

  it('lässt sich im gesperrten Entwurf nicht ändern', () => {
    const submit = submitDraft(withStreet(deliveryDraft()), null);
    if (!submit.ok) throw new Error('test setup');

    expect(setRemember(submit.draft, 'yes')).toEqual({ ok: false, reason: 'locked' });
  });

  it('gibt bei gleicher Antwort denselben Entwurf zurück', () => {
    const answered = ok(setRemember(withStreet(deliveryDraft()), 'no'));

    expect(ok(setRemember(answered, 'no'))).toBe(answered);
  });
});

describe('Übernahme eines gemerkten Kunden', () => {
  function fresh(): OrderDraft {
    const withItem = ok(addItem(createDraft(DRAFT_ID, 'delivery'), ITEM_23, LARGE_23));
    return ok(setCustomerField(withItem, 'phone', '23125 502'));
  }

  it('füllt Name und die ganze Adresse, wählt die Zone aus PLZ und Ortsteil und setzt „merken“ auf Ja', () => {
    const pick = takeOverCustomer(fresh(), REMEMBERED, PLACES);
    if (!pick.ok) throw new Error('Übernahme abgelehnt');

    expect(pick.place).toBe('set');
    expect(pick.draft.customer.name).toBe(REMEMBERED.name);
    expect(pick.draft.address).toEqual({
      street: 'Linienweg (erfunden)',
      houseNumber: '7a',
      floor: '2. OG (erfunden)',
      place: { ...ALTDORF, district: ALTDORF.name },
    });
    expect(pick.draft.remember).toBe('yes');
    expect(pick.draft.knownCustomer).toBe(true);
    expect(bodyOf(pick.draft)).toMatchObject({
      remember_customer: 'yes',
      contact_name: REMEMBERED.name,
      delivery_address: {
        street: 'Linienweg (erfunden)',
        house_number: '7a',
        postal_code: '99911',
        city_district: 'Altdorf (erfunden)',
        floor: '2. OG (erfunden)',
      },
    });
  });

  it('lässt die getippte Rufnummer stehen', () => {
    const pick = takeOverCustomer(fresh(), REMEMBERED, PLACES);
    if (!pick.ok) throw new Error('Übernahme abgelehnt');

    expect(pick.draft.customer.phone).toBe('23125 502');
  });

  it('nimmt bei mehreren Zonen auf derselben PLZ die mit dem gemerkten Ortsteil', () => {
    const pick = takeOverCustomer(
      fresh(),
      { ...REMEMBERED, postal_code: '99912', city_district: 'Neudorf/Süd (erfunden)' },
      PLACES,
    );
    if (!pick.ok) throw new Error('Übernahme abgelehnt');

    expect(pick.draft.address.place?.zone_id).toBe(NEUDORF_SOUTH.zone_id);
  });

  it('nimmt die einzige Zone der PLZ, auch wenn sie inzwischen anders heißt', () => {
    const pick = takeOverCustomer(
      fresh(),
      { ...REMEMBERED, city_district: 'Altname (erfunden)' },
      PLACES,
    );
    if (!pick.ok) throw new Error('Übernahme abgelehnt');

    expect(pick.draft.address.place?.zone_id).toBe(ALTDORF.zone_id);
  });

  it('wählt keine Zone, wenn sie sich nicht eindeutig bestimmen lässt, und nimmt eine vorher gewählte zurück', () => {
    const chosen = ok(setPlace(fresh(), ALTDORF));
    const pick = takeOverCustomer(
      chosen,
      { ...REMEMBERED, postal_code: '99912', city_district: 'Anderswo (erfunden)' },
      PLACES,
    );
    if (!pick.ok) throw new Error('Übernahme abgelehnt');

    expect(pick.place).toBe('missing');
    expect(pick.draft.address.place).toBeNull();
  });

  it('meldet ohne geladene Ortsliste keine Zone und behauptet nichts', () => {
    const pick = takeOverCustomer(fresh(), REMEMBERED, null);
    if (!pick.ok) throw new Error('Übernahme abgelehnt');

    expect(pick.place).toBe('places_unavailable');
    expect(pick.draft.address.place).toBeNull();
  });

  it('wählt die Lieferzeit neu aus der Zone vor', () => {
    const withMinutes = { ...fresh(), time: { ...fresh().time, minutes: 60 } };
    const pick = takeOverCustomer(withMinutes, REMEMBERED, PLACES);
    if (!pick.ok) throw new Error('Übernahme abgelehnt');

    expect(pick.draft.time.minutes).toBeNull();
  });

  it('lässt danach „Nein“ zu', () => {
    const pick = takeOverCustomer(fresh(), REMEMBERED, PLACES);
    if (!pick.ok) throw new Error('Übernahme abgelehnt');

    expect(bodyOf(ok(setRemember(pick.draft, 'no')))).toHaveProperty('remember_customer', 'no');
  });

  it('gilt nicht mehr, sobald sich die Rufnummer ändert', () => {
    const pick = takeOverCustomer(fresh(), REMEMBERED, PLACES);
    if (!pick.ok) throw new Error('Übernahme abgelehnt');

    expect(ok(setCustomerField(pick.draft, 'phone', '23125 503')).knownCustomer).toBe(false);
    expect(ok(setCustomerField(pick.draft, 'name', 'Anders (erfunden)')).knownCustomer).toBe(true);
  });

  it('übernimmt bei Abholung nur den Namen und fragt nicht nach dem Merken', () => {
    const pickup = setOrderType(fresh(), 'pickup');
    const pick = takeOverCustomer(pickup, REMEMBERED, PLACES);
    if (!pick.ok) throw new Error('Übernahme abgelehnt');

    expect(pick.place).toBeNull();
    expect(pick.draft.customer.name).toBe(REMEMBERED.name);
    expect(pick.draft.address).toEqual(pickup.address);
    expect(pick.draft.remember).toBeNull();
    expect(bodyOf(pick.draft)).not.toHaveProperty('remember_customer');
  });

  it('behält einen getippten Namen, wenn der gemerkte Kunde keinen hat', () => {
    const named = ok(setCustomerField(fresh(), 'name', 'Getippt (erfunden)'));
    const pick = takeOverCustomer(named, { ...REMEMBERED, name: null }, PLACES);
    if (!pick.ok) throw new Error('Übernahme abgelehnt');

    expect(pick.draft.customer.name).toBe('Getippt (erfunden)');
  });

  it('ist im gesperrten Entwurf nicht möglich', () => {
    const submit = submitDraft(ok(setPlace(fresh(), ALTDORF)), null);
    if (!submit.ok) throw new Error('test setup');

    expect(takeOverCustomer(submit.draft, REMEMBERED, PLACES)).toEqual({
      ok: false,
      reason: 'locked',
    });
  });
});
