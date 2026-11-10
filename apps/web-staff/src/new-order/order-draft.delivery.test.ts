import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  DeliveryAddressSchema,
  DeliveryPlacesResponseSchema,
  OrderQuoteDraftSchema,
  type CreateOrderBody,
  type DeliveryPlace,
} from '@fluvo/schemas';
import type { CreateOrderOutcome } from '../api/new-order';
import {
  addItem,
  addressGaps,
  applySendOutcome,
  changeQuantity,
  previewRoundOf,
  createDraft,
  emptyDrafts,
  hasContent,
  isLocked,
  observeBusinessDay,
  openDraft,
  quoteDraftOf,
  setAddressField,
  setCustomerField,
  setOrderType,
  setPlace,
  withListedPlace,
  submitDraft,
  updateDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';

// Lieferung im Entwurf: Ort (aus der Liste des Liefergebiets), Straße und Hausnummer gehören zum
// jeweiligen Entwurf. Beträge gibt es erst mit dem Ort: ohne Ort fragt der Entwurf keine Vorschau,
// mit Ort gehen nur PLZ und Ortsteil hinaus — Straße und Hausnummer ändern keinen Betrag. Angelegt
// wird eine Lieferung nur mit Ort; Straße und Hausnummer dürfen fehlen und werden später nachgetragen
// (ADR 0040, Nachtrag 2026-11-04). Der Body trägt
// PLZ und Ortsteil des Ortes, nie seinen Anzeigenamen oder seine ID. Genau einmal wie bei Abholung
// (ADR 0043): nach einem unklaren Ausgang ist auch die Adresse gesperrt, „Erneut versuchen“ schickt
// denselben Body. Nach dem Anlegen ist die Adresse aus dem Entwurf verworfen (ADR 0042). Erfundene
// Testdaten.

const DRAFT_A = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000a';
const DRAFT_B = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000b';
const ITEM_23 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const LARGE_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000042';

const NAME = 'Testkunde Lieferung (erfunden)';
const PHONE = '+49 30 23125 401';
const STREET = 'Linienweg (erfunden)';
const HOUSE = '7a';

const STREET_MAX = DeliveryAddressSchema.shape.street.maxLength ?? 0;
const HOUSE_MAX = DeliveryAddressSchema.shape.house_number.maxLength ?? 0;
const FLOOR_MAX = DeliveryAddressSchema.shape.floor.unwrap().maxLength ?? 0;
const FLOOR = '3. OG links';

const RESPONSE = DeliveryPlacesResponseSchema.parse({
  places: [
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
      name: 'Altdorf (erfunden)',
      postal_code: '99911',
    },
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000002',
      name: 'Teststadt-Mitte (erfunden)',
      postal_code: '99910',
    },
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000003',
      name: 'Neudorf/Süd (erfunden)',
      postal_code: '99912',
    },
  ],
  incomplete: [],
});

function place(index: number): DeliveryPlace {
  const found = RESPONSE.places[index];
  if (found === undefined) throw new Error('test setup: place');
  return found;
}

const ALTDORF = place(0);
const CENTRE = place(1);
const NEUDORF = place(2);

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: edit failed (${edit.reason})`);
  return edit.draft;
}

function deliveryWithLine(id = DRAFT_A): OrderDraft {
  return ok(addItem(createDraft(id, 'delivery'), ITEM_23, LARGE_23));
}

// Lieferung mit Position, Ort, Straße, Hausnummer und Rufnummer: bereit zum Anlegen.
function completeDelivery(id = DRAFT_A, at: DeliveryPlace = ALTDORF): OrderDraft {
  let draft = ok(setPlace(deliveryWithLine(id), at));
  draft = ok(setAddressField(draft, 'street', STREET));
  draft = ok(setAddressField(draft, 'houseNumber', HOUSE));
  draft = ok(setCustomerField(draft, 'phone', PHONE));
  return ok(setCustomerField(draft, 'name', NAME));
}

interface Submitted {
  readonly draft: OrderDraft;
  readonly body: CreateOrderBody;
}

function submitted(draft: OrderDraft): Submitted {
  const result = submitDraft(draft, null);
  if (!result.ok) throw new Error(`test setup: submit failed (${result.reason})`);
  return { draft: result.draft, body: result.body };
}

const UNCLEAR: CreateOrderOutcome = { status: 'unclear' };
const CREATED: CreateOrderOutcome = { status: 'created', orderId: ORDER_ID, orderNumber: '0042' };

describe('order-draft Lieferung: Zone und Adresse im Entwurf', () => {
  it('beginnt jeden Entwurf ohne Zone und ohne Adresse', () => {
    expect(createDraft(DRAFT_A, 'delivery').address).toEqual({
      street: '',
      houseNumber: '',
      floor: '',
      place: null,
    });
  });

  it('übernimmt die gewählte Zone und gibt einen neuen Entwurf zurück', () => {
    const before = deliveryWithLine();
    const after = ok(setPlace(before, ALTDORF));

    // Die Zone mit dem Ortsteil, den die Bestellung schickt: ihrem Namen (ADR 0053).
    expect(after.address.place).toEqual({ ...ALTDORF, district: ALTDORF.name });
    expect(after).not.toBe(before);
    expect(before.address.place).toBeNull();
  });

  it('übernimmt nach neuem Laden der Zonen Name und PLZ der gewählten Zone (gleiche ID), sonst nichts', () => {
    const chosen = ok(setPlace(deliveryWithLine(), ALTDORF));
    const renamed = { ...ALTDORF, name: 'Altdorf/Mitte (erfunden)' };

    const after = withListedPlace(chosen, [renamed, CENTRE]);
    expect(after.address.place).toEqual({ ...renamed, district: renamed.name });
    expect(quoteDraftOf(after)).toMatchObject({
      delivery_address: { postal_code: '99911', city_district: 'Altdorf/Mitte (erfunden)' },
    });
    // Unverändert, ohne Zone oder nicht mehr in der Liste: derselbe Entwurf.
    expect(withListedPlace(chosen, RESPONSE.places)).toBe(chosen);
    expect(withListedPlace(chosen, [CENTRE])).toBe(chosen);
    const empty = deliveryWithLine();
    expect(withListedPlace(empty, [renamed])).toBe(empty);
  });

  it('nimmt die Wahl der Zone auch wieder zurück („Bitte wählen“)', () => {
    const chosen = ok(setPlace(deliveryWithLine(), ALTDORF));

    expect(ok(setPlace(chosen, null)).address.place).toBeNull();
  });

  it('übernimmt Straße und Hausnummer so, wie sie getippt sind', () => {
    let draft = ok(setAddressField(deliveryWithLine(), 'street', ` ${STREET} `));
    draft = ok(setAddressField(draft, 'houseNumber', HOUSE));

    expect(draft.address.street).toBe(` ${STREET} `);
    expect(draft.address.houseNumber).toBe(HOUSE);
  });

  it('nimmt genau die Grenzen des Schemas an und lehnt ein Zeichen mehr mit „field_limit“ ab', () => {
    const draft = deliveryWithLine();
    const cases = [
      ['street', STREET_MAX],
      ['houseNumber', HOUSE_MAX],
      ['floor', FLOOR_MAX],
    ] as const;
    for (const [field, max] of cases) {
      expect(max, `${field}: Grenze aus dem Schema`).toBeGreaterThan(0);
      expect(setAddressField(draft, field, 'x'.repeat(max)).ok, `${field} bei ${max}`).toBe(true);
      expect(setAddressField(draft, field, 'x'.repeat(max + 1))).toEqual({
        ok: false,
        reason: 'field_limit',
      });
    }
  });

  it('zählt Zone oder Adresse als Inhalt (Verwerfen fragt nach)', () => {
    const empty = createDraft(DRAFT_A, 'delivery');

    expect(hasContent(ok(setPlace(empty, ALTDORF)))).toBe(true);
    expect(hasContent(ok(setAddressField(empty, 'street', STREET)))).toBe(true);
    expect(hasContent(ok(setAddressField(empty, 'houseNumber', HOUSE)))).toBe(true);
  });

  it('verwirft eine Lieferung, die nur eine Adresse trägt, beim Wechsel des Geschäftstags mit', () => {
    let state = observeBusinessDay(openDraft(emptyDrafts(), DRAFT_A, 'delivery'), '2026-10-06');
    state = updateDraft(state, DRAFT_A, (draft) => ok(setAddressField(draft, 'street', STREET)));

    const next = observeBusinessDay(state, '2026-10-07');

    expect(next.drafts).toEqual([]);
    expect(next.dayDiscards).toBe(1);
  });

  it('hält Zone und Adresse je Entwurf: die Wahl in einem ändert den anderen nicht', () => {
    let state = openDraft(openDraft(emptyDrafts(), DRAFT_A, 'delivery'), DRAFT_B, 'delivery');
    state = updateDraft(state, DRAFT_A, (draft) => ok(setPlace(draft, ALTDORF)));
    state = updateDraft(state, DRAFT_B, (draft) => ok(setPlace(draft, NEUDORF)));
    state = updateDraft(state, DRAFT_B, (draft) => ok(setAddressField(draft, 'street', STREET)));

    const [a, b] = state.drafts;
    expect(a?.address).toEqual({
      street: '',
      houseNumber: '',
      floor: '',
      place: { ...ALTDORF, district: ALTDORF.name },
    });
    expect(b?.address).toEqual({
      street: STREET,
      houseNumber: '',
      floor: '',
      place: { ...NEUDORF, district: NEUDORF.name },
    });
  });

  it('behält Zone und Adresse beim Wechsel zu Abholung und zurück', () => {
    const draft = completeDelivery();

    const back = setOrderType(setOrderType(draft, 'pickup'), 'delivery');

    expect(back.address).toEqual(draft.address);
  });
});

describe('order-draft Lieferung: Vorschau mit und ohne Zone', () => {
  it('fragt ohne Zone ohne Adresse, auch wenn Straße und Hausnummer getippt sind', () => {
    let draft = ok(setAddressField(deliveryWithLine(), 'street', STREET));
    draft = ok(setAddressField(draft, 'houseNumber', HOUSE));

    const body = quoteDraftOf(draft);
    expect(body).toEqual(quoteDraftOf(deliveryWithLine()));
    expect(body).toMatchObject({ order_type: 'delivery' });
    expect(body).not.toHaveProperty('delivery_address');
    expect(OrderQuoteDraftSchema.safeParse(body).success).toBe(true);
  });

  it('gibt ohne Position keinen Body', () => {
    expect(quoteDraftOf(createDraft(DRAFT_A, 'delivery'))).toBeNull();
  });

  it('fragt mit Zone für PLZ und Ortsteil, so wie die Route es annimmt', () => {
    const body = quoteDraftOf(ok(setPlace(deliveryWithLine(), ALTDORF)));

    expect(body).toEqual({
      order_type: 'delivery',
      items: [{ item_id: ITEM_23, variant_id: LARGE_23, quantity: 1 }],
      delivery_address: { postal_code: '99911', city_district: 'Altdorf (erfunden)' },
    });
    expect(OrderQuoteDraftSchema.safeParse(body).success).toBe(true);
  });

  it('schickt auch für eine Zone allein auf ihrer PLZ ihren Namen als Ortsteil', () => {
    const body = quoteDraftOf(ok(setPlace(deliveryWithLine(), CENTRE)));

    expect(body).toMatchObject({
      delivery_address: { postal_code: '99910', city_district: 'Teststadt-Mitte (erfunden)' },
    });
    expect(OrderQuoteDraftSchema.safeParse(body).success).toBe(true);
  });

  it('schickt weder Straße, Hausnummer noch die ID der Zone in die Vorschau', () => {
    const text = JSON.stringify(quoteDraftOf(completeDelivery(DRAFT_A, NEUDORF)));

    expect(text).not.toContain(STREET);
    expect(text).not.toContain('house');
    expect(text).not.toContain(NEUDORF.zone_id);
    expect(text).not.toContain('zone_id');
    expect(text).not.toContain(PHONE);
  });

  it('schickt das Stockwerk nie in die Vorschau', () => {
    const draft = ok(setAddressField(completeDelivery(), 'floor', FLOOR));

    expect(JSON.stringify(quoteDraftOf(draft))).not.toContain(FLOOR);
    expect(JSON.stringify(quoteDraftOf(draft))).not.toContain('floor');
  });

  it('ändert die Vorschau nicht, wenn nur Straße oder Hausnummer sich ändern (gleicher Betrag)', () => {
    const chosen = ok(setPlace(deliveryWithLine(), ALTDORF));
    const typed = ok(
      setAddressField(ok(setAddressField(chosen, 'street', STREET)), 'houseNumber', HOUSE),
    );

    expect(JSON.stringify(quoteDraftOf(typed))).toBe(JSON.stringify(quoteDraftOf(chosen)));
  });

  it('fragt nach einem Zonenwechsel für die neue Zone', () => {
    const first = ok(setPlace(deliveryWithLine(), ALTDORF));
    const second = ok(setPlace(first, NEUDORF));

    expect(quoteDraftOf(second)).toMatchObject({
      delivery_address: { postal_code: '99912', city_district: 'Neudorf/Süd (erfunden)' },
    });
  });

  it('fragt nach dem Wechsel zu Abholung ohne Adresse', () => {
    const body = quoteDraftOf(setOrderType(completeDelivery(), 'pickup'));

    expect(body).toEqual({
      order_type: 'pickup',
      items: [{ item_id: ITEM_23, variant_id: LARGE_23, quantity: 1 }],
    });
  });
});

describe('order-draft Lieferung: Body zum Anlegen', () => {
  it('legt eine Lieferung mit Zone, Straße und Hausnummer an, Body nach dem Schema der Route', () => {
    let draft = ok(setPlace(deliveryWithLine(), ALTDORF));
    draft = ok(setAddressField(draft, 'street', `  ${STREET} `));
    draft = ok(setAddressField(draft, 'houseNumber', ` ${HOUSE}`));
    draft = ok(setCustomerField(draft, 'phone', PHONE));

    const { body } = submitted(draft);

    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      order_type: 'delivery',
      items: [{ item_id: ITEM_23, variant_id: LARGE_23, quantity: 1 }],
      contact_phone: PHONE,
    });
    expect(body).toHaveProperty('delivery_address', {
      street: STREET,
      house_number: HOUSE,
      postal_code: '99911',
      city_district: 'Altdorf (erfunden)',
    });
  });

  it('schickt auch für eine Zone allein auf ihrer PLZ ihren Namen als Ortsteil', () => {
    const { body } = submitted(completeDelivery(DRAFT_A, CENTRE));

    expect(body).toHaveProperty('delivery_address', {
      street: STREET,
      house_number: HOUSE,
      postal_code: '99910',
      city_district: 'Teststadt-Mitte (erfunden)',
    });
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
  });

  it('schickt ein ausgefülltes Stockwerk getrimmt mit, ein leeres nicht', () => {
    const withFloor = submitted(
      ok(setAddressField(completeDelivery(), 'floor', `  ${FLOOR} `)),
    ).body;
    const blank = submitted(ok(setAddressField(completeDelivery(), 'floor', '   '))).body;

    expect(withFloor).toHaveProperty('delivery_address.floor', FLOOR);
    expect(CreateOrderBodySchema.safeParse(withFloor).success).toBe(true);
    expect(JSON.stringify(blank)).not.toContain('floor');
    expect(CreateOrderBodySchema.safeParse(blank).success).toBe(true);
  });

  it('schickt nie die ID der Zone: welche Zone gilt, bestimmt der Server', () => {
    const text = JSON.stringify(submitted(completeDelivery(DRAFT_A, NEUDORF)).body);

    expect(text).not.toContain(NEUDORF.zone_id);
    expect(text).not.toContain('zone_id');
  });

  it('legt ohne Zone nicht an („address“): Zone und Gebühr hängen daran', () => {
    const draft = ok(setPlace(completeDelivery(), null));

    expect(submitDraft(draft, null)).toEqual({ ok: false, reason: 'address' });
    expect(isLocked(draft)).toBe(false);
  });

  it.each([
    ['ohne Straße', { street: '' }, { house_number: HOUSE }],
    ['Straße nur Leerraum', { street: '   ' }, { house_number: HOUSE }],
    ['ohne Hausnummer', { houseNumber: '' }, { street: STREET }],
    ['Hausnummer nur Leerraum', { houseNumber: ' ' }, { street: STREET }],
    ['ohne beides', { street: '', houseNumber: '' }, {}],
  ])('legt %s an und lässt das Leere im Body weg', (_label, typed, expected) => {
    let draft = completeDelivery();
    for (const [field, value] of Object.entries(typed)) {
      draft = ok(setAddressField(draft, field === 'street' ? 'street' : 'houseNumber', value));
    }

    const { body } = submitted(draft);

    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
    expect(body).toHaveProperty('delivery_address', {
      ...expected,
      postal_code: '99911',
      city_district: 'Altdorf (erfunden)',
    });
  });

  it('nennt die Lücken der Adresse in der Reihenfolge des Formulars; die Zone zählt nicht dazu', () => {
    const empty = deliveryWithLine().address;
    const full = completeDelivery().address;

    expect(addressGaps(empty)).toEqual(['street', 'houseNumber']);
    expect(addressGaps({ ...full, houseNumber: '  ' })).toEqual(['houseNumber']);
    expect(addressGaps(full)).toEqual([]);
  });

  it('nennt bei leerem Zettel zuerst die fehlende Position', () => {
    expect(submitDraft(createDraft(DRAFT_A, 'delivery'), null)).toEqual({
      ok: false,
      reason: 'no_items',
    });
  });

  it('schickt nach dem Wechsel zu Abholung keine Adresse mit', () => {
    const { body } = submitted(setOrderType(completeDelivery(), 'pickup'));

    expect(body.order_type).toBe('pickup');
    expect(body).not.toHaveProperty('delivery_address');
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
  });
});

describe('order-draft Lieferung: genau einmal bei verlorener Antwort', () => {
  it('sperrt nach unklarem Ausgang Zone und Adresse', () => {
    const sent = submitted(completeDelivery());
    const locked = applySendOutcome(sent.draft, sent.body, UNCLEAR);

    expect(setPlace(locked, NEUDORF)).toEqual({ ok: false, reason: 'locked' });
    expect(setAddressField(locked, 'street', 'Andere Straße (erfunden)')).toEqual({
      ok: false,
      reason: 'locked',
    });
    expect(setAddressField(locked, 'houseNumber', '1')).toEqual({ ok: false, reason: 'locked' });
  });

  it('schickt beim Wiederholen genau denselben Body mit Schlüssel und Adresse', () => {
    const first = submitted(completeDelivery());
    const locked = applySendOutcome(first.draft, first.body, UNCLEAR);

    const again = submitted(locked);

    expect(again.body).toBe(first.body);
    expect(again.body.idempotency_key).toBe(first.body.idempotency_key);
    expect(again.body).toHaveProperty('delivery_address.street', STREET);
  });

  it('verwirft nach dem Anlegen Adresse, Zone und Kundenangaben; nur die letzten Ziffern bleiben', () => {
    const first = submitted(ok(setAddressField(completeDelivery(), 'floor', FLOOR)));
    const locked = applySendOutcome(first.draft, first.body, UNCLEAR);
    const again = submitted(locked);

    const created = applySendOutcome(again.draft, again.body, CREATED);

    expect(created.submission.kind).toBe('created');
    expect(created.address).toEqual({ street: '', houseNumber: '', floor: '', place: null });
    expect(created.customer).toEqual({ name: '', phone: '', note: '' });
    expect(JSON.stringify(created)).not.toContain(STREET);
    expect(JSON.stringify(created)).not.toContain(FLOOR);
    expect(JSON.stringify(created)).not.toContain(ALTDORF.name);
    if (created.submission.kind === 'created') {
      expect(created.submission.phoneTail).toBe('401');
    }
  });
});

describe('order-draft Lieferung: sichere Ablehnung führt zum Feld', () => {
  function rejectedWith(error: CreateOrderOutcome): OrderDraft {
    const sent = submitted(completeDelivery());
    return applySendOutcome(sent.draft, sent.body, error);
  }

  it('macht außerhalb des Liefergebiets wieder änderbar, im Schritt mit der Zone, mit neuem Schlüssel', () => {
    const first = submitted(completeDelivery());
    const rejected = applySendOutcome(first.draft, first.body, {
      status: 'rejected',
      error: 'outside_delivery_area',
      paths: [],
    });

    expect(isLocked(rejected)).toBe(false);
    expect(rejected.step).toBe('customer');
    expect(submitted(rejected).body.idempotency_key).not.toBe(first.body.idempotency_key);
  });

  it('erledigt die Ablehnung außerhalb des Liefergebiets mit der Wahl einer anderen Zone', () => {
    const rejected = rejectedWith({
      status: 'rejected',
      error: 'outside_delivery_area',
      paths: [],
    });

    const changed = ok(setPlace(rejected, NEUDORF));

    expect(changed.submission).toMatchObject({ kind: 'editing', rejection: null });
  });

  it('führt bei „Lieferung dorthin nicht eingerichtet“ ebenfalls in den Schritt mit der Zone', () => {
    const rejected = rejectedWith({ status: 'rejected', error: 'delivery_unavailable', paths: [] });

    expect(rejected.step).toBe('customer');
  });

  it('führt unter dem Mindestbestellwert in den Schritt „Artikel“ (Artikel ergänzen)', () => {
    const rejected = rejectedWith({ status: 'rejected', error: 'below_minimum_order', paths: [] });

    expect(isLocked(rejected)).toBe(false);
    expect(rejected.step).toBe('items');
  });

  it('führt bei beanstandeter Straße in den Schritt mit der Adresse; Ändern der Straße erledigt sie', () => {
    const rejected = rejectedWith({
      status: 'rejected',
      error: 'invalid_input',
      paths: ['delivery_address.street'],
    });

    expect(rejected.step).toBe('customer');
    const fixed = ok(setAddressField(rejected, 'street', 'Am Teich (erfunden)'));
    expect(fixed.submission).toMatchObject({ kind: 'editing', rejection: null });
  });

  it('lässt eine beanstandete Hausnummer stehen, wenn nur die Straße geändert wird', () => {
    const rejected = rejectedWith({
      status: 'rejected',
      error: 'invalid_input',
      paths: ['delivery_address.house_number'],
    });

    const changed = ok(setAddressField(rejected, 'street', 'Am Teich (erfunden)'));

    expect(changed.submission).toMatchObject({
      kind: 'editing',
      rejection: { error: 'invalid_input', paths: ['delivery_address.house_number'] },
    });
    const fixed = ok(setAddressField(changed, 'houseNumber', '9'));
    expect(fixed.submission).toMatchObject({ kind: 'editing', rejection: null });
  });
});

describe('order-draft Lieferung: Ablehnungen beim Wechsel und beim Ergänzen', () => {
  const SMALL_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002301';

  function rejectedWith(outcome: CreateOrderOutcome): OrderDraft {
    const sent = submitted(completeDelivery());
    return applySendOutcome(sent.draft, sent.body, outcome);
  }

  function rejectionOf(draft: OrderDraft) {
    return draft.submission.kind === 'editing' ? draft.submission.rejection : 'not editing';
  }

  it('nimmt beim Wechsel weg von Lieferung eine Ablehnung an der Zone weg', () => {
    for (const error of ['outside_delivery_area', 'delivery_unavailable'] as const) {
      const rejected = rejectedWith({ status: 'rejected', error, paths: [] });

      expect(rejectionOf(setOrderType(rejected, 'pickup')), error).toBeNull();
      expect(rejectionOf(setOrderType(rejected, 'takeaway')), error).toBeNull();
    }
  });

  it('nimmt beim Wechsel weg von Lieferung die Pfade der Adresse weg, andere bleiben', () => {
    const rejected = rejectedWith({
      status: 'rejected',
      error: 'invalid_input',
      paths: ['delivery_address.street', 'contact_name'],
    });

    expect(rejectionOf(setOrderType(rejected, 'pickup'))).toEqual({
      error: 'invalid_input',
      paths: ['contact_name'],
    });
  });

  it('nimmt beim Wechsel weg von Lieferung auch „unter dem Mindestbestellwert“ weg', () => {
    const rejected = rejectedWith({ status: 'rejected', error: 'below_minimum_order', paths: [] });

    expect(rejectionOf(setOrderType(rejected, 'pickup'))).toBeNull();
  });

  it('erledigt „unter dem Mindestbestellwert“ mit jeder Änderung der Positionen und mit einer anderen Zone', () => {
    const rejected = rejectedWith({ status: 'rejected', error: 'below_minimum_order', paths: [] });
    const lineId = rejected.lines[0]?.lineId ?? '';

    expect(rejectionOf(ok(addItem(rejected, ITEM_23, SMALL_23)))).toBeNull();
    expect(rejectionOf(ok(addItem(rejected, ITEM_23, LARGE_23)))).toBeNull();
    expect(rejectionOf(ok(changeQuantity(rejected, lineId, 1)))).toBeNull();
    expect(rejectionOf(ok(setPlace(rejected, NEUDORF)))).toBeNull();
  });
});

describe('order-draft: Wechsel zu Mitnehmen', () => {
  it('nimmt eine Ablehnung an der Rufnummer weg (Mitnehmen hat keine Rufnummer)', () => {
    const sent = submitted(completeDelivery());
    const rejected = applySendOutcome(sent.draft, sent.body, {
      status: 'rejected',
      error: 'invalid_input',
      paths: ['contact_phone'],
    });

    const takeaway = setOrderType(rejected, 'takeaway');

    expect(takeaway.submission).toMatchObject({ kind: 'editing', rejection: null });
  });
});

describe('order-draft: Runde der Vorschau', () => {
  it('steigt nur mit einer sicheren Ablehnung, nicht beim Senden', () => {
    const editing = completeDelivery();
    const sent = submitted(editing);

    expect(previewRoundOf(editing)).toBe('1');
    expect(previewRoundOf(sent.draft)).toBe('1');
    expect(previewRoundOf(applySendOutcome(sent.draft, sent.body, UNCLEAR))).toBe('1');
    expect(
      previewRoundOf(
        applySendOutcome(sent.draft, sent.body, {
          status: 'rejected',
          error: 'closed',
          paths: [],
        }),
      ),
    ).toBe('2');
  });

  it('markiert die Ablehnung vom Vortag und die abgelehnte Wiederholung eigens', () => {
    const sent = submitted(completeDelivery());
    const carried: OrderDraft = { ...sent.draft, carriedFrom: '2026-10-06' };
    const carriedRejected = applySendOutcome(carried, sent.body, {
      status: 'rejected',
      error: 'closed',
      paths: [],
    });
    const locked = applySendOutcome(sent.draft, sent.body, UNCLEAR);
    const again = submitted(locked);
    const replayRejected = applySendOutcome(again.draft, again.body, {
      status: 'rejected',
      error: 'closed',
      paths: [],
    });

    expect(previewRoundOf(carriedRejected)).toBe('1|rejected');
    expect(previewRoundOf(replayRejected)).toBe('1|replay');
  });

  it('gibt nach dem Anlegen keinen Vorschau-Body mehr (die Positionen bleiben im Entwurf)', () => {
    const sent = submitted(setOrderType(completeDelivery(), 'pickup'));
    const created = applySendOutcome(sent.draft, sent.body, CREATED);

    expect(created.submission.kind).toBe('created');
    expect(quoteDraftOf(created)).toBeNull();
  });
});

describe('order-draft: stehengebliebene Adresse beim Absenden von Abholung und Mitnehmen', () => {
  const EMPTY = { street: '', houseNumber: '', floor: '', place: null };

  it('leert beim Absenden einer Abholung die Adresse; der Body trägt keine', () => {
    const pickup = ok(setAddressField(setOrderType(completeDelivery(), 'pickup'), 'floor', '2'));
    expect(pickup.address.place).not.toBeNull();

    const sent = submitted(pickup);

    expect(sent.draft.address).toEqual(EMPTY);
    expect(sent.body).not.toHaveProperty('delivery_address');
  });

  it('leert beim Absenden von Mitnehmen die Adresse; der Body trägt keine', () => {
    const sent = submitted(setOrderType(completeDelivery(), 'takeaway'));

    expect(sent.draft.address).toEqual(EMPTY);
    expect(sent.body).not.toHaveProperty('delivery_address');
  });

  it('hat nach dem Anlegen einer Abholung mit stehengebliebener Adresse keine Adresse mehr', () => {
    const sent = submitted(setOrderType(completeDelivery(), 'pickup'));

    const created = applySendOutcome(sent.draft, sent.body, CREATED);

    expect(created.address).toEqual(EMPTY);
  });

  it('behält die Adresse beim Absenden einer Lieferung (sie wird gebraucht)', () => {
    const sent = submitted(completeDelivery());

    expect(sent.draft.address.place).not.toBeNull();
  });
});
