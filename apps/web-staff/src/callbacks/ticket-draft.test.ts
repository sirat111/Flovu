import { describe, expect, it } from 'vitest';
import type { CallbackDraft, DeliveryPlace } from '@fluvo/schemas';
import { createDraft, isEmptyDraft } from '../new-order/order-draft';
import { ITEM_ID, VARIANT_ID, ticket } from './callback.test-support';
import { fillFromTicket, takenOverAgainText, takenOverText } from './ticket-draft';

// Übernahme eines Rückruf-Zettels in eine neue Eingabe. Übernommen wird nur, was am Zettel steht; nichts wird ergänzt
// oder geraten. Erfundene Testdaten.

const PLACE: DeliveryPlace = {
  zone_id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000001',
  name: 'Teststadt',
  postal_code: '99902',
};

const OPTION = '0a0a0a0a-0a0a-4a0a-8a0a-000000000003';
const CHOICE = '0a0a0a0a-0a0a-4a0a-8a0a-000000000004';
const INGREDIENT = '0a0a0a0a-0a0a-4a0a-8a0a-000000000005';

const DRAFT: CallbackDraft = {
  order_type: 'delivery',
  items: [
    {
      item_id: ITEM_ID,
      variant_id: VARIANT_ID,
      quantity: 2,
      option_ids: [OPTION],
      choice_ids: [CHOICE],
      removed_ingredient_ids: [INGREDIENT],
    },
    { item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 },
  ],
  contact_name: 'Testkundin Beispiel',
  delivery_address: {
    street: 'Probeweg',
    house_number: '12',
    postal_code: '99902',
    city_district: 'Teststadt',
    floor: '2. OG',
  },
};

const empty = () => createDraft('e1', 'delivery');

describe('fillFromTicket', () => {
  it('übernimmt Positionen, Name, Nummer und Adresse samt Zone', () => {
    const { draft, place } = fillFromTicket(empty(), ticket(1, { draft: DRAFT }), [PLACE]);

    expect(draft.id).toBe('e1');
    expect(draft.orderType).toBe('delivery');
    expect(draft.lines).toEqual([
      {
        lineId: 'p1',
        itemId: ITEM_ID,
        variantId: VARIANT_ID,
        quantity: 2,
        optionIds: [OPTION],
        choiceIds: [CHOICE],
        removedIngredientIds: [INGREDIENT],
        note: '',
      },
      {
        lineId: 'p2',
        itemId: ITEM_ID,
        variantId: VARIANT_ID,
        quantity: 1,
        optionIds: [],
        choiceIds: [],
        removedIngredientIds: [],
        note: '',
      },
    ]);
    expect(draft.nextLineNo).toBe(3);
    expect(draft.customer).toEqual({
      name: 'Testkundin Beispiel',
      phone: '+49 30 23125 001',
      note: '',
    });
    expect(draft.address).toMatchObject({ street: 'Probeweg', houseNumber: '12', floor: '2. OG' });
    expect(draft.address.place?.zone_id).toBe(PLACE.zone_id);
    expect(place).toBe('set');
  });

  it('beantwortet „Adresse merken?“ nicht und hält niemanden für einen übernommenen Stammgast', () => {
    const { draft } = fillFromTicket(
      empty(),
      ticket(1, { draft: { ...DRAFT, delivery_address_remembered: true } }),
      [PLACE],
    );
    expect(draft.remember).toBeNull();
    expect(draft.knownCustomer).toBe(false);
  });

  const twin = (n: number, name: string): DeliveryPlace => ({
    ...PLACE,
    zone_id: `0d0d0d0d-0d0d-4d0d-8d0d-00000000000${n}`,
    name,
  });

  it.each([
    ['unlisted', [{ ...PLACE, postal_code: '99903', name: 'Anderswo' }]],
    ['ambiguous', [twin(2, 'Nord'), twin(3, 'Süd')]],
    ['unavailable', null],
  ] as const)('wählt keine Zone, wenn sie nicht feststeht: %s', (why, places) => {
    const { draft, place } = fillFromTicket(empty(), ticket(1, { draft: DRAFT }), places);
    expect(draft.address.place).toBeNull();
    expect(draft.address.street).toBe('Probeweg');
    expect(place).toBe(why);
  });

  it('vergleicht Ort und Postleitzahl wie der Server, ohne Groß- und Kleinschreibung', () => {
    const address = { ...DRAFT.delivery_address, postal_code: '999 02', city_district: ' süd ' };
    const { draft, place } = fillFromTicket(
      empty(),
      ticket(1, { draft: { ...DRAFT, delivery_address: address } }),
      [twin(2, 'Nord'), twin(3, 'Süd')],
    );
    expect(draft.address.place?.name).toBe('Süd');
    expect(place).toBe('set');
  });

  it('nimmt die einzige Zone der Postleitzahl und sagt, wenn am Zettel ein anderer Ort steht', () => {
    const { draft, place } = fillFromTicket(empty(), ticket(1, { draft: DRAFT }), [
      twin(2, 'Nord'),
    ]);
    expect(draft.address.place?.name).toBe('Nord');
    expect(place).toBe('renamed');
  });

  it('übernimmt bei Abholung die Bestellart und keine Adresse', () => {
    const { draft, place } = fillFromTicket(
      empty(),
      ticket(1, { draft: { ...DRAFT, order_type: 'pickup' } }),
      [PLACE],
    );
    expect(draft.orderType).toBe('pickup');
    expect(draft.address.street).toBe('');
    expect(place).toBe('none');
  });

  it('kommt mit einem fast leeren Zettel zurecht', () => {
    const { draft, place } = fillFromTicket(
      empty(),
      ticket(1, { callback_phone: null, draft: {} }),
      [PLACE],
    );
    expect(isEmptyDraft(draft)).toBe(true);
    expect(place).toBe('none');
  });
});

describe('takenOverText', () => {
  it('nennt, was beim Rückruf noch zu fragen ist, ohne Nummer, Name oder Adresse', () => {
    expect(takenOverText(ticket(1, { draft: DRAFT }), 'set')).toBe(
      'Rückruf übernommen. Sonderwünsche nachfragen. Nach dem Anruf in der Übersicht auf „Erledigt“ tippen.',
    );
    expect(
      takenOverText(
        ticket(1, { draft: { ...DRAFT, delivery_address_remembered: true } }),
        'ambiguous',
      ),
    ).toBe(
      'Rückruf übernommen. Sonderwünsche nachfragen. Gemerkte Adresse abfragen, nicht vorlesen. Ort wählen. Nach dem Anruf in der Übersicht auf „Erledigt“ tippen.',
    );
  });

  it('sagt, dass die Angaben unvollständig sind und die Bestellart fehlt', () => {
    const { order_type: _type, ...untyped } = DRAFT;
    const text = takenOverText(ticket(1, { draft: untyped, incomplete: true }), 'unlisted');
    expect(text).toContain('Angaben unvollständig: alles noch einmal durchgehen.');
    expect(text).toContain('Lieferung oder Abholung klären.');
    expect(text).toContain('Die Postleitzahl passt zu keiner Lieferzone. Adresse prüfen.');
  });

  it('wiederholt „unvollständig“, wenn die Eingabe schon offen war', () => {
    expect(takenOverAgainText(ticket(1, { draft: DRAFT }))).toBe(
      'Dieser Rückruf ist schon übernommen. Hier ist die Eingabe dazu.',
    );
    expect(takenOverAgainText(ticket(1, { draft: DRAFT, incomplete: true }))).toContain(
      'Angaben unvollständig',
    );
  });
});
