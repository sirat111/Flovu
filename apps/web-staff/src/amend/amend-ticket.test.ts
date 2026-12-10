import { describe, expect, it } from 'vitest';
import {
  OrderPreviewResponseSchema,
  type AmendOrderBody,
  type DeliveryPlace,
  type OrderDetail,
  type OrderDetailPosition,
  type OrderingMenu,
  type OrderPreviewResponse,
} from '@fluvo/schemas';
import {
  addItem,
  changeQuantity,
  setAddressField,
  setOrderType,
  setPlace,
  withListedPlace,
} from '../new-order/order-draft';
import {
  ADDRESS_MISSING_TEXT,
  ZONE_TO_CHOOSE_TEXT,
  NOTHING_CHANGED_TEXT,
  NO_POSITION_TEXT,
  OUTSIDE_AREA_TEXT,
  addressChanged,
  amendBodyOf,
  REVISION_CHANGED_TEXT,
  applyAmendOutcome,
  beginAmendSend,
  closeAmendTicket,
  createAmendTicket,
  hasAddressStep,
  hasUnsavedChange,
  isTicketLocked,
  needsNewAddress,
  previewBlockText,
  removeGoneLine,
  saveBlockOf,
  withDraft,
  type AmendTicket,
} from './amend-ticket';

// Bearbeitbarer Zettel aus einer angelegten Bestellung (FA-11): Die Bestellung trägt nur Texte (eingefrorene
// Schnappschüsse), bestellt wird über IDs der aktuellen Karte. Was sich nicht eindeutig auflösen lässt, wird
// nie geraten, sondern markiert und sperrt das Speichern. Beträge kennt der Zettel nur vom Server. Erfundene
// Testdaten.

const ORDER_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000711';

function uuid(n: number): string {
  return `0a0a0a0a-0a0a-4a0a-8a0a-${String(n).padStart(12, '0')}`;
}

const SMALL = uuid(11);
const LARGE = uuid(12);
const CHEESE = uuid(21);
const SOLO = uuid(31);
const MENU: OrderingMenu = {
  incomplete: [],
  categories: [
    {
      id: uuid(100),
      name: 'Pizza',
      items: [
        {
          id: uuid(1),
          name: 'Pizza Funghi',
          item_number: '23',
          available: true,
          variants: [
            { id: SMALL, name: 'klein', price_cents: 800 },
            { id: LARGE, name: 'groß', price_cents: 1100 },
          ],
          options: [
            {
              id: CHEESE,
              name: 'Extra Käse',
              surcharges: [{ variant_id: LARGE, surcharge_cents: 150 }],
            },
          ],
          choice_groups: [],
          ingredients: [],
        },
        {
          id: uuid(2),
          name: 'Tiramisu',
          item_number: null,
          available: true,
          variants: [{ id: SOLO, name: 'Standard', price_cents: 500 }],
          options: [],
          choice_groups: [],
          ingredients: [],
        },
      ],
    },
  ],
};

const PLACE: DeliveryPlace = {
  zone_id: uuid(201),
  name: 'Testviertel (erfunden)',
  postal_code: '99901',
};
const OTHER_PLACE: DeliveryPlace = {
  zone_id: uuid(202),
  name: 'Andersort (erfunden)',
  postal_code: '99902',
};
// Zwei Zonen auf der PLZ der Bestellung (ADR 0053); die Bestellung nennt als Ortsteil keine von beiden.
const NORTH_ON_99901: DeliveryPlace = {
  zone_id: uuid(203),
  name: 'Testviertel/Nord (erfunden)',
  postal_code: '99901',
};
const SOUTH_ON_99901: DeliveryPlace = {
  zone_id: uuid(204),
  name: 'Testviertel/Süd (erfunden)',
  postal_code: '99901',
};

function position(overrides: Partial<OrderDetailPosition> = {}): OrderDetailPosition {
  return {
    position_no: 1,
    quantity: 2,
    item_number: '23',
    item_name: 'Pizza Funghi',
    variant_name: 'groß',
    unit_price_cents: 1250,
    line_total_cents: 2500,
    choices: [],
    options: [{ name: 'Extra Käse', surcharge_cents: 150 }],
    removals: [],
    credit_cents: 0,
    note: 'gut durch',
    offer: null,
    ...overrides,
  };
}

function order(overrides: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: ORDER_ID,
    order_number: '0414',
    order_type: 'delivery',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: false,
    confirmed_minutes: null,
    quoted_minutes: null,
    current_revision: 1,
    business_date: '2026-10-06',
    received_at: '2026-10-06T16:05:00.000Z',
    due_at: null,
    subtotal_cents: 2500,
    total_cents: 2750,
    manual_total: null,
    combo_groups: [],
    positions: [position()],
    customer: {
      contact_name: 'Erika Beispiel (erfunden)',
      contact_phone: '+49 30 23125 711',
      note: null,
      address: {
        street: 'Probeweg (erfunden)',
        house_number: '7R',
        postal_code: '99901',
        city_district: 'Testviertel (erfunden)',
        floor: 'EG',
      },
    },
    // Die Zone der Bestellung, wie der Server sie nennt (eingefroren, mit ihrem heutigen Namen).
    delivery: { zone_name: 'Testviertel (erfunden)', fee_cents: 250 },
    delivery_address_pending: false,
    ended_at: null,
    reason_code: null,
    ...overrides,
  };
}

function pickup(overrides: Partial<OrderDetail> = {}): OrderDetail {
  return order({
    order_type: 'pickup',
    delivery: null,
    total_cents: 2500,
    customer: {
      contact_name: 'Erika Beispiel (erfunden)',
      contact_phone: null,
      note: null,
      address: null,
    },
    ...overrides,
  });
}

function ticketOf(detail: OrderDetail = order()): AmendTicket {
  return createAmendTicket(detail, MENU, [PLACE, OTHER_PLACE]);
}

function edit(ticket: AmendTicket, change: (draft: AmendTicket['draft']) => unknown): AmendTicket {
  const result = change(ticket.draft);
  if (typeof result === 'object' && result !== null && 'ok' in result) {
    if (result.ok !== true || !('draft' in result)) throw new Error('Änderung abgelehnt');
    return withDraft(ticket, result.draft as AmendTicket['draft']);
  }
  return withDraft(ticket, result as AmendTicket['draft']);
}

const NO_REASONS = { connectionReason: null, previewReason: null, choiceReason: null } as const;

describe('createAmendTicket', () => {
  it('resolves positions against the current menu: item, size, extras, note, quantity', () => {
    const ticket = ticketOf();

    expect(ticket.gone).toEqual([]);
    expect(ticket.draft.orderType).toBe('delivery');
    expect(ticket.draft.lines).toEqual([
      {
        lineId: 'p1',
        itemId: uuid(1),
        variantId: LARGE,
        quantity: 2,
        choiceIds: [],
        optionIds: [CHEESE],
        removedIngredientIds: [],
        note: 'gut durch',
      },
    ]);
  });

  it('finds an item without a number by its name', () => {
    const ticket = ticketOf(
      order({
        positions: [
          position({
            item_number: null,
            item_name: 'Tiramisu',
            variant_name: 'Standard',
            options: [],
            removals: [],
            credit_cents: 0,
            note: null,
          }),
        ],
      }),
    );

    expect(ticket.draft.lines[0]).toMatchObject({ itemId: uuid(2), variantId: SOLO, note: '' });
  });

  it.each<readonly [string, Partial<OrderDetailPosition>, string]>([
    ['the item is gone', { item_number: '99', item_name: 'Pizza Hawaii' }, 'item'],
    ['the size is gone', { variant_name: 'riesig' }, 'variant'],
    ['the extra is gone', { options: [{ name: 'Trüffel', surcharge_cents: 300 }] }, 'extra'],
    ['the extra has no price for this size', { variant_name: 'klein' }, 'extra'],
  ])('marks a position when %s and does not guess', (_label, overrides, reason) => {
    const ticket = ticketOf(order({ positions: [position(overrides)] }));

    expect(ticket.draft.lines).toEqual([]);
    expect(ticket.gone).toHaveLength(1);
    expect(ticket.gone[0]).toMatchObject({ reason, quantity: 2, note: 'gut durch' });
  });

  it('a name that stands twice on the menu is not guessed', () => {
    const twice: OrderingMenu = {
      incomplete: [],
      categories: [
        {
          id: uuid(100),
          name: 'Pizza',
          items: [
            {
              id: uuid(5),
              name: 'Tagesgericht',
              item_number: null,
              available: true,
              variants: [{ id: uuid(51), name: 'Standard', price_cents: 1 }],
              options: [],
              choice_groups: [],
              ingredients: [],
            },
            {
              id: uuid(6),
              name: 'Tagesgericht',
              item_number: null,
              available: true,
              variants: [{ id: uuid(61), name: 'Standard', price_cents: 1 }],
              options: [],
              choice_groups: [],
              ingredients: [],
            },
          ],
        },
      ],
    };

    const ticket = createAmendTicket(
      order({
        positions: [
          position({
            item_number: null,
            item_name: 'Tagesgericht',
            variant_name: 'Standard',
            options: [],
          }),
        ],
      }),
      twice,
      [PLACE],
    );

    expect(ticket.draft.lines).toEqual([]);
    expect(ticket.gone[0]?.reason).toBe('item');
  });

  // ADR 0053: Beim Ändern gilt die gespeicherte Zone der Bestellung; neu gewählt wird nur, wenn sie nicht mehr
  // angeboten wird. Die Zone nennt der Server (`delivery.zone_name`); der Zettel rät sie nie aus der PLZ.
  it('preselects the stored zone of the order, named by the server', () => {
    const ticket = ticketOf();

    expect(ticket.draft.address).toEqual({
      street: 'Probeweg (erfunden)',
      houseNumber: '7R',
      floor: 'EG',
      place: { ...PLACE, district: PLACE.name },
    });
    expect(ticket.origin.zoneToChoose).toBeNull();
  });

  it('never takes another zone of the same postal code when the stored zone is no longer offered', () => {
    const ticket = createAmendTicket(
      order({ delivery: { zone_name: 'Testviertel/Süd (erfunden)', fee_cents: 250 } }),
      MENU,
      [NORTH_ON_99901, OTHER_PLACE],
    );

    expect(ticket.draft.address.place).toBeNull();
    expect(ticket.origin.zoneToChoose).toBe('Testviertel/Süd (erfunden)');
  });

  it('asks to choose the zone anew when the stored zone is no longer offered, and sends the chosen one', () => {
    const ticket = createAmendTicket(order(), MENU, [NORTH_ON_99901, SOUTH_ON_99901]);

    expect(ticket.draft.address.place).toBeNull();
    expect(ticket.origin.zoneToChoose).toBe('Testviertel (erfunden)');
    // Nichts geändert, solange keine Zone gewählt ist; die Wahl ist dann eine Adressänderung.
    expect(addressChanged(ticket)).toBe(false);
    const chosen = edit(ticket, (draft) => setPlace(draft, SOUTH_ON_99901));
    expect(addressChanged(chosen)).toBe(true);
    expect(saveBlockOf(chosen, NO_REASONS)).toBeNull();
    expect(amendBodyOf(chosen, 'k')).toMatchObject({
      delivery_address: { postal_code: '99901', city_district: 'Testviertel/Süd (erfunden)' },
    });
  });

  it('blocks saving a change of positions only while the zone is still to be chosen', () => {
    const ticket = createAmendTicket(order(), MENU, [NORTH_ON_99901]);
    const more = edit(ticket, (draft) => addItem(draft, uuid(2), SOLO));

    expect(saveBlockOf(more, NO_REASONS)).toBe(ZONE_TO_CHOOSE_TEXT);
    // Als Abholung braucht es keine Zone.
    const pickupNow = edit(more, (draft) => setOrderType(draft, 'pickup'));
    expect(saveBlockOf(pickupNow, NO_REASONS)).not.toBe(ZONE_TO_CHOOSE_TEXT);
  });

  it('without a loaded zone list the stored address stays usable, named by its district', () => {
    const ticket = createAmendTicket(order(), MENU, null);

    expect(ticket.draft.address.place).toMatchObject({
      name: 'Testviertel (erfunden)',
      postal_code: '99901',
      district: 'Testviertel (erfunden)',
    });
    expect(ticket.origin.zoneToChoose).toBeNull();
  });

  it('without a loaded zone list and without a stored district the postal code names the address once', () => {
    const ticket = createAmendTicket(
      order({
        customer: {
          contact_name: 'Erika Beispiel (erfunden)',
          contact_phone: '+49 30 23125 711',
          note: null,
          address: {
            street: 'Probeweg (erfunden)',
            house_number: '7R',
            postal_code: '99901',
            city_district: null,
            floor: 'EG',
          },
        },
      }),
      MENU,
      null,
    );

    expect(ticket.draft.address.place).toMatchObject({
      name: 'PLZ 99901',
      postal_code: '99901',
      district: null,
    });
  });

  it('a renamed zone after reloading the list is no change of the address', () => {
    const ticket = ticketOf();
    const renamed = { ...PLACE, name: 'Testviertel/Mitte (erfunden)' };
    const reloaded = withDraft(ticket, withListedPlace(ticket.draft, [renamed, OTHER_PLACE]));

    expect(reloaded.draft.address.place).toEqual({ ...renamed, district: renamed.name });
    expect(addressChanged(reloaded)).toBe(false);
  });

  it('a pickup starts without an address', () => {
    expect(ticketOf(pickup()).draft.address.place).toBeNull();
  });
});

describe('saveBlockOf', () => {
  it('says nothing changed while the ticket stands as loaded', () => {
    expect(saveBlockOf(ticketOf(), NO_REASONS)).toBe(NOTHING_CHANGED_TEXT);
  });

  it('allows saving after a change of quantity', () => {
    const ticket = edit(ticketOf(), (draft) => changeQuantity(draft, 'p1', 1));

    expect(saveBlockOf(ticket, NO_REASONS)).toBeNull();
  });

  it('going back to the loaded state is no change again', () => {
    const more = edit(ticketOf(), (draft) => changeQuantity(draft, 'p1', 1));
    const back = edit(more, (draft) => changeQuantity(draft, 'p1', -1));

    expect(saveBlockOf(back, NO_REASONS)).toBe(NOTHING_CHANGED_TEXT);
  });

  it('with no position left it points to cancelling', () => {
    const ticket = edit(ticketOf(), (draft) => changeQuantity(draft, 'p1', -1));
    const empty = edit(ticket, (draft) => changeQuantity(draft, 'p1', -1));

    expect(saveBlockOf(empty, NO_REASONS)).toBe(NO_POSITION_TEXT);
    expect(NO_POSITION_TEXT).toContain('Stornieren');
  });

  it('a gone position blocks until it is removed, then the removal counts as a change', () => {
    const ticket = ticketOf(
      order({
        positions: [
          position({ item_number: '99', item_name: 'Pizza Hawaii' }),
          position({
            position_no: 2,
            item_number: null,
            item_name: 'Tiramisu',
            variant_name: 'Standard',
            options: [],
            removals: [],
            credit_cents: 0,
            note: null,
            quantity: 1,
          }),
        ],
      }),
    );
    const gone = ticket.gone[0];
    if (gone === undefined) throw new Error('keine markierte Position');

    expect(saveBlockOf(ticket, NO_REASONS)).toContain('Pizza Hawaii');
    expect(saveBlockOf(ticket, NO_REASONS)).toContain('Entfernen oder ersetzen');

    const removed = removeGoneLine(ticket, gone.id);

    expect(removed.gone).toEqual([]);
    expect(saveBlockOf(removed, NO_REASONS)).toBeNull();
  });

  it('a reason from the preview blocks: an unavailable item, outside the area', () => {
    const ticket = edit(ticketOf(), (draft) => changeQuantity(draft, 'p1', 1));

    expect(
      saveBlockOf(ticket, {
        connectionReason: null,
        previewReason: OUTSIDE_AREA_TEXT,
        choiceReason: null,
      }),
    ).toBe(OUTSIDE_AREA_TEXT);
  });

  it('the connection goes before everything else', () => {
    expect(
      saveBlockOf(ticketOf(), {
        connectionReason: 'Offline.',
        previewReason: null,
        choiceReason: null,
      }),
    ).toBe('Offline.');
  });

  it('a delivery with a changed address needs street, house number and place', () => {
    const ticket = edit(ticketOf(), (draft) => setAddressField(draft, 'street', '  '));

    expect(saveBlockOf(ticket, NO_REASONS)).toBe(ADDRESS_MISSING_TEXT);
  });

  it('a pickup switched to delivery needs the address', () => {
    const ticket = edit(ticketOf(pickup()), (draft) => setOrderType(draft, 'delivery'));

    expect(needsNewAddress(ticket)).toBe(true);
    expect(saveBlockOf(ticket, NO_REASONS)).toBe(ADDRESS_MISSING_TEXT);
  });

  it('an existing gap in the address locks nothing', () => {
    const gap = order({
      delivery_address_pending: true,
      customer: {
        contact_name: null,
        contact_phone: null,
        note: null,
        address: {
          street: null,
          house_number: null,
          postal_code: '99901',
          city_district: null,
          floor: null,
        },
      },
    });
    const ticket = edit(ticketOf(gap), (draft) => changeQuantity(draft, 'p1', 1));

    expect(hasAddressStep(ticket)).toBe(false);
    expect(saveBlockOf(ticket, NO_REASONS)).toBeNull();
  });
});

describe('hasUnsavedChange', () => {
  function withGone(): AmendTicket {
    return ticketOf(
      order({
        positions: [
          position({ item_number: '99', item_name: 'Pizza Hawaii' }),
          position({
            position_no: 2,
            item_number: null,
            item_name: 'Tiramisu',
            variant_name: 'Standard',
            options: [],
            removals: [],
            credit_cents: 0,
            note: null,
            quantity: 1,
          }),
        ],
      }),
    );
  }

  it('nothing to lose on a ticket as loaded, also with a marked position', () => {
    expect(hasUnsavedChange(ticketOf())).toBe(false);
    expect(hasUnsavedChange(withGone())).toBe(false);
  });

  it('a changed quantity is something to lose, also next to a marked position', () => {
    expect(hasUnsavedChange(edit(ticketOf(), (draft) => changeQuantity(draft, 'p1', 1)))).toBe(
      true,
    );
    expect(hasUnsavedChange(edit(withGone(), (draft) => addItem(draft, uuid(1), LARGE)))).toBe(
      true,
    );
  });

  it('a removed marked position is something to lose', () => {
    const ticket = withGone();
    const gone = ticket.gone[0];
    if (gone === undefined) throw new Error('keine markierte Position');

    expect(hasUnsavedChange(removeGoneLine(ticket, gone.id))).toBe(true);
  });

  it('a changed type or address is something to lose', () => {
    expect(hasUnsavedChange(edit(ticketOf(), (draft) => setOrderType(draft, 'pickup')))).toBe(true);
    expect(
      hasUnsavedChange(edit(ticketOf(), (draft) => setAddressField(draft, 'floor', '3'))),
    ).toBe(true);
  });

  it('after an unclear outcome leaving always asks; after saving never', () => {
    const begun = beginAmendSend(
      edit(ticketOf(), (draft) => changeQuantity(draft, 'p1', 1)),
      'k',
    );
    if (begun === null) throw new Error('nicht gesendet');
    const { ticket, body } = begun;

    expect(hasUnsavedChange(applyAmendOutcome(ticket, body, { status: 'unclear' }))).toBe(true);
    expect(
      hasUnsavedChange(
        applyAmendOutcome(ticket, body, {
          status: 'ok',
          revision: 2,
          changed: true,
          warnings: [],
        }),
      ),
    ).toBe(false);
  });
});

describe('previewBlockText', () => {
  const name = (index: number) => (index === 0 ? 'Pizza Funghi' : 'Etwas');
  const GOODS = { ok: true, lines: [], item_totals: [], subtotal_cents: 100, tax_cents: 0 };
  const TERMS = {
    zone_id: uuid(301),
    zone_name: 'Zone Nord',
    delivery_fee_cents: 250,
    min_order_cents: 1500,
    delivery_time_minutes: 40,
  };

  function answer(quote: Record<string, unknown>, verdict: unknown): OrderPreviewResponse {
    return OrderPreviewResponseSchema.parse({
      quote,
      verdict,
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    });
  }

  it.each([
    ['item_unavailable', 'Pizza Funghi ist inzwischen aus. Entfernen oder ersetzen.'],
    ['not_found', 'Pizza Funghi steht nicht mehr auf der Karte. Entfernen oder ersetzen.'],
    ['price_missing', 'Pizza Funghi hat keinen Preis auf der Karte. Entfernen oder ersetzen.'],
  ])('a position rejected with %s is named', (error, text) => {
    const preview = answer(
      {
        open: true,
        order_type: 'pickup',
        goods: { ok: false, error, item_index: 0 },
        charge: null,
      },
      { ok: false, error },
    );

    expect(previewBlockText(preview, name)).toBe(text);
  });

  it('a closed restaurant blocks nothing (ADR 0040)', () => {
    const preview = answer(
      {
        open: false,
        reopens_at: '2026-10-07T09:00:00.000Z',
        order_type: 'delivery',
        goods: GOODS,
        charge: null,
      },
      { ok: false, error: 'closed' },
    );

    expect(previewBlockText(preview, name)).toBeNull();
  });

  it('below the minimum order blocks nothing (FA-11)', () => {
    const preview = answer(
      {
        open: true,
        order_type: 'delivery',
        delivery: { ok: true, terms: TERMS },
        goods: GOODS,
        charge: {
          kind: 'delivery',
          computed_total_cents: 350,
          exceeds_limits: false,
          minimum_order_shortfall_cents: 1400,
        },
      },
      { ok: false, error: 'below_minimum_order' },
    );

    expect(previewBlockText(preview, name)).toBeNull();
  });

  it('outside the area blocks: nothing is saved silently', () => {
    const preview = answer(
      {
        open: true,
        order_type: 'delivery',
        delivery: { ok: false, error: 'outside_delivery_area' },
        goods: GOODS,
        charge: null,
      },
      { ok: false, error: 'outside_delivery_area' },
    );

    expect(previewBlockText(preview, name)).toBe(OUTSIDE_AREA_TEXT);
  });
});

describe('amendBodyOf', () => {
  it('sends an untouched position as a reference with quantity and note; no type without a change', () => {
    const ticket = edit(ticketOf(), (draft) => changeQuantity(draft, 'p1', 1));

    expect(amendBodyOf(ticket, 'key-1')).toEqual({
      idempotency_key: 'key-1',
      expected_revision: 1,
      items: [{ from_position_no: 1, quantity: 3, note: 'gut durch' }],
    });
  });

  it('an unchanged address of a delivery stays out of the body: zone and fee stay frozen', () => {
    const ticket = edit(ticketOf(), (draft) => addItem(draft, uuid(2), SOLO));

    expect(amendBodyOf(ticket, 'k')).not.toHaveProperty('delivery_address');
    expect(amendBodyOf(ticket, 'k')).not.toHaveProperty('order_type');
    expect(addressChanged(ticket)).toBe(false);
  });

  it('a changed address goes whole with the type: postal code and name of the zone as district', () => {
    const street = edit(ticketOf(), (draft) => setAddressField(draft, 'street', ' Neuer Weg '));
    const ticket = edit(street, (draft) => setPlace(draft, OTHER_PLACE));

    expect(addressChanged(ticket)).toBe(true);
    expect(amendBodyOf(ticket, 'k')).toMatchObject({
      order_type: 'delivery',
      delivery_address: {
        street: 'Neuer Weg',
        house_number: '7R',
        postal_code: '99902',
        city_district: 'Andersort (erfunden)',
        floor: 'EG',
      },
    });
    expect(JSON.stringify(amendBodyOf(ticket, 'k'))).not.toContain(OTHER_PLACE.zone_id);
  });

  it('an emptied floor stays out of the address, the server clears it', () => {
    const ticket = edit(ticketOf(), (draft) => setAddressField(draft, 'floor', ' '));

    expect(amendBodyOf(ticket, 'k')).not.toHaveProperty('delivery_address.floor');
  });

  it.each(['pickup', 'takeaway'] as const)(
    'a delivery switched to %s sends only the type',
    (to) => {
      const ticket = edit(ticketOf(), (draft) => setOrderType(draft, to));

      const body = amendBodyOf(ticket, 'k');

      expect(body).toMatchObject({ order_type: to });
      expect(body).not.toHaveProperty('delivery_address');
    },
  );

  it('pickup to takeaway sends the type', () => {
    const ticket = edit(ticketOf(pickup()), (draft) => setOrderType(draft, 'takeaway'));

    expect(amendBodyOf(ticket, 'k')).toMatchObject({ order_type: 'takeaway' });
    expect(saveBlockOf(ticket, NO_REASONS)).toBeNull();
  });

  it('never carries an amount or a manual total', () => {
    const body = JSON.stringify(
      amendBodyOf(
        edit(ticketOf(), (draft) => changeQuantity(draft, 'p1', 1)),
        'k',
      ),
    );

    expect(body).not.toMatch(/cents|total/);
  });
});

describe('sending: exactly one revision', () => {
  function changed(): AmendTicket {
    return edit(ticketOf(), (draft) => changeQuantity(draft, 'p1', 1));
  }

  function send(ticket: AmendTicket, key = 'key-1') {
    const begun = beginAmendSend(ticket, key);
    if (begun === null) throw new Error('nicht gesendet');
    return begun;
  }

  it('a second send while one is running is refused', () => {
    const { ticket } = send(changed());

    expect(beginAmendSend(ticket, 'key-2')).toBeNull();
  });

  it('a clear success ends with the revision of the server', () => {
    const { ticket, body } = send(changed());

    const after = applyAmendOutcome(ticket, body, {
      status: 'ok',
      revision: 2,
      changed: true,
      warnings: [],
    });

    expect(after.submission).toEqual({
      kind: 'saved',
      revision: 2,
      changed: true,
      warnings: [],
    });
  });

  it('an unclear outcome locks the ticket: nothing can be edited', () => {
    const { ticket, body } = send(changed());

    const locked = applyAmendOutcome(ticket, body, { status: 'unclear' });

    expect(locked.submission).toMatchObject({ kind: 'locked', reason: 'unclear' });
    expect(isTicketLocked(locked)).toBe(true);
    expect(withDraft(locked, changeQuantityDraft(locked))).toBe(locked);
    expect(removeGoneLine(locked, 'g1')).toBe(locked);
  });

  function changeQuantityDraft(ticket: AmendTicket): AmendTicket['draft'] {
    return { ...ticket.draft, nextLineNo: ticket.draft.nextLineNo + 1 };
  }

  it('retrying after an unclear outcome sends the very same body and key', () => {
    const first = send(changed());
    const locked = applyAmendOutcome(first.ticket, first.body, { status: 'unclear' });

    const again = beginAmendSend(locked, 'a-new-key-must-not-be-used');

    expect(again?.body).toBe(first.body);
    expect(again?.body.idempotency_key).toBe('key-1');
  });

  it('after a safe rejection the ticket is editable again and the next send has a new key', () => {
    const first = send(changed());

    const rejected = applyAmendOutcome(first.ticket, first.body, {
      status: 'rejected',
      error: 'outside_delivery_area',
      paths: [],
    });

    expect(rejected.submission).toEqual({
      kind: 'editing',
      rejection: { error: 'outside_delivery_area', paths: [] },
    });
    expect(isTicketLocked(rejected)).toBe(false);
    expect(beginAmendSend(rejected, 'key-2')?.body.idempotency_key).toBe('key-2');
  });

  it('a rejection of the retry after an unclear outcome is no safe rejection: it stays locked', () => {
    const first = send(changed());
    const locked = applyAmendOutcome(first.ticket, first.body, { status: 'unclear' });
    const retry = send(locked);

    const after = applyAmendOutcome(retry.ticket, retry.body, {
      status: 'rejected',
      error: 'not_amendable',
      paths: [],
    });

    expect(after.submission).toMatchObject({ kind: 'locked', reason: 'replay_rejected' });
    expect(beginAmendSend(after, 'key-3')).toBeNull();
  });

  it('a retry that succeeds with changed:false still counts as saved', () => {
    const first = send(changed());
    const locked = applyAmendOutcome(first.ticket, first.body, { status: 'unclear' });
    const retry = send(locked);

    const after = applyAmendOutcome(retry.ticket, retry.body, {
      status: 'ok',
      revision: 2,
      changed: false,
      warnings: ['below_minimum_order'],
    });

    expect(after.submission).toMatchObject({
      kind: 'saved',
      changed: false,
      warnings: ['below_minimum_order'],
    });
  });

  it('an order no longer open on the first send closes the ticket', () => {
    const first = send(changed());

    const after = applyAmendOutcome(first.ticket, first.body, {
      status: 'rejected',
      error: 'not_amendable',
      paths: [],
    });

    expect(after.submission).toEqual({ kind: 'closed' });
    expect(saveBlockOf(after, NO_REASONS)).toContain('Nicht mehr offen');
  });

  it('an expired session on the first send wrote nothing: the ticket stays editable', () => {
    const first = send(changed());

    const after = applyAmendOutcome(first.ticket, first.body, { status: 'session_expired' });

    expect(after.submission).toEqual({ kind: 'editing', rejection: null });
  });

  it('an expired session on a retry stays locked', () => {
    const first = send(changed());
    const locked = applyAmendOutcome(first.ticket, first.body, { status: 'unclear' });
    const retry = send(locked);

    const after = applyAmendOutcome(retry.ticket, retry.body, { status: 'session_expired' });

    expect(after.submission).toMatchObject({ kind: 'locked', reason: 'unclear' });
  });

  it('the body names the revision the ticket was loaded from', () => {
    const ticket = withDraft(
      ticketOf(order({ current_revision: 4 })),
      changeQuantityResult(ticketOf(order({ current_revision: 4 }))),
    );

    expect(amendBodyOf(ticket, 'k').expected_revision).toBe(4);
  });

  function changeQuantityResult(ticket: AmendTicket): AmendTicket['draft'] {
    const edited = changeQuantity(ticket.draft, 'p1', 1);
    if (!edited.ok) throw new Error('Änderung abgelehnt');
    return edited.draft;
  }

  it('another device saved in between: the ticket stays as it is and is locked', () => {
    const first = send(changed());

    const after = applyAmendOutcome(first.ticket, first.body, {
      status: 'rejected',
      error: 'revision_changed',
      paths: [],
    });

    expect(after.submission).toEqual({ kind: 'stale' });
    expect(after.draft).toBe(first.ticket.draft);
    expect(isTicketLocked(after)).toBe(true);
    expect(beginAmendSend(after, 'key-2')).toBeNull();
    expect(saveBlockOf(after, NO_REASONS)).toBe(REVISION_CHANGED_TEXT);
  });

  it('leaving a stale ticket asks first: the own input would go', () => {
    const first = send(changed());
    const after = applyAmendOutcome(first.ticket, first.body, {
      status: 'rejected',
      error: 'revision_changed',
      paths: [],
    });

    expect(hasUnsavedChange(after)).toBe(true);
  });

  it('after an unclear outcome a revision_changed proves nothing: it stays locked', () => {
    const first = send(changed());
    const locked = applyAmendOutcome(first.ticket, first.body, { status: 'unclear' });
    const retry = send(locked);

    const after = applyAmendOutcome(retry.ticket, retry.body, {
      status: 'rejected',
      error: 'revision_changed',
      paths: [],
    });

    expect(after.submission).toMatchObject({ kind: 'locked', reason: 'replay_rejected' });
  });

  it('a ticket built from the current state names the current revision', () => {
    const reloaded = edit(ticketOf(order({ current_revision: 2 })), (draft) =>
      changeQuantity(draft, 'p1', 1),
    );

    expect(amendBodyOf(reloaded, 'k').expected_revision).toBe(2);
  });

  it('closing a ticket ends it: nothing to save, nothing to lose', () => {
    const closed = closeAmendTicket(changed());

    expect(closed.submission).toEqual({ kind: 'closed' });
    expect(hasUnsavedChange(closed)).toBe(false);
  });

  it('a late answer to another body changes nothing', () => {
    const first = send(changed());
    const other: AmendOrderBody = { idempotency_key: 'other', items: first.body.items ?? [] };

    expect(applyAmendOutcome(first.ticket, other, { status: 'unclear' })).toBe(first.ticket);
  });
});
