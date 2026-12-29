import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OrderDetailSchema, type OrderDetail } from '@fluvo/schemas';
import { DetailContent, formatDetailAddress } from './detail-content';
import { formatCents } from './format';
import { POSITION_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';

// Summenblock des Detailblatts, gemeinsam für das Blatt der Übersicht und das der Seite „Heute“
// (ADR 0048 §7): Steht ein Gesamtpreis von Hand an der Bestellung, nennt der Block nach Zwischensumme und
// Liefergebühr die Zeile „Berechnet“ und als fette Schlusszeile „Gesamtpreis von Hand“ mit dem zahlbaren
// Betrag, statt „Summe“. Ohne gesetzten Preis bleibt er, wie er war. Beide Beträge kommen vom Server und
// werden nur formatiert (Regel 5). Erfundene Testdaten.

const TIMEZONE = 'Europe/Berlin';
const ZONE = 'Zone Mitte (erfunden)';

function base(overrides: Partial<OrderDetail>): OrderDetail {
  // Die Testdaten müssen die Form haben, die der Server schicken darf.
  return OrderDetailSchema.parse({
    id: '0b0b0b0b-0b0b-4b0b-8b0b-000000000077',
    order_number: '3177',
    order_type: 'pickup',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: '2026-10-06',
    received_at: '2026-10-06T15:40:00.000Z',
    due_at: null,
    subtotal_cents: 1400,
    total_cents: 1400,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '17',
        item_name: 'Pizza Beispiel',
        variant_name: null,
        unit_price_cents: 1400,
        line_total_cents: 1400,
        options: [],
        ...POSITION_WITHOUT_REMOVALS,
        note: null,
      },
    ],
    customer: null,
    delivery: null,
    ended_at: null,
    reason_code: null,
    ...overrides,
  });
}

// Lieferung mit 23,00 € Warenwert und 3,50 € Gebühr: berechnet 26,50 €.
function delivery(overrides: Partial<OrderDetail>): OrderDetail {
  return base({
    order_type: 'delivery',
    subtotal_cents: 2300,
    total_cents: 2650,
    delivery: { zone_name: ZONE, fee_cents: 350 },
    customer: {
      contact_name: 'Büro Probe (erfunden)',
      contact_phone: '+49 30 23125 177',
      note: null,
      address: {
        street: 'Probeweg (erfunden)',
        house_number: '3',
        postal_code: '99901',
        city_district: null,
        floor: null,
      },
    },
    ...overrides,
  });
}

function renderDetail(order: OrderDetail): HTMLElement {
  return render(<DetailContent order={order} timezone={TIMEZONE} />).container;
}

// Der Summenblock als Folge von Zeilen [Bezeichnung, Betrag], in Bildschirm- und Lesereihenfolge.
function sumRows(container: HTMLElement): (readonly [string, string])[] {
  const cells = [...container.querySelectorAll('.sum > span')].map((cell) =>
    (cell.textContent ?? '').replace(/\s+/g, ' ').trim(),
  );
  const rows: (readonly [string, string])[] = [];
  for (let index = 0; index + 1 < cells.length; index += 2) {
    rows.push([cells[index] ?? '', cells[index + 1] ?? '']);
  }
  return rows;
}

// ADR 0066 Abschnitt 4 (Q84): Nach der Löschung bleibt der Beleg; statt der Kundendaten steht das Merkmal vom Server da,
// damit niemand fehlende Angaben für einen Fehler hält.
describe('DetailContent: erased customer data', () => {
  const ENDED = {
    status: 'delivered',
    ended_at: '2026-10-06T16:30:00.000Z',
    customer_data_erased: true,
  } as const;

  it.each([
    ['without a customer block', null],
    [
      'with an empty customer block',
      { contact_name: null, contact_phone: null, note: null, address: null },
    ],
  ])('says so %s, and keeps the receipt', (_label, customer) => {
    const container = renderDetail(delivery({ ...ENDED, customer }));
    expect(screen.getByRole('heading', { level: 3, name: 'Kunde' })).toBeDefined();
    expect(screen.getByText('Kundendaten gelöscht')).toBeDefined();
    expect(screen.queryByText('ohne Namen')).toBeNull();
    expect(screen.getByText(/Pizza Beispiel/)).toBeDefined();
    expect(sumRows(container).at(-1)).toEqual(['Summe', formatCents(2650).replace(/\s+/g, ' ')]);
  });

  it('does not claim it for orders that never had customer data or still have them', () => {
    renderDetail(base({}));
    renderDetail(delivery({}));
    expect(screen.queryByText('Kundendaten gelöscht')).toBeNull();
    expect(screen.getAllByRole('heading', { level: 3, name: 'Kunde' })).toHaveLength(1);
  });
});

describe('DetailContent: time', () => {
  it('names the due time of an immediate order among the facts', () => {
    render(
      <DetailContent
        order={base({ confirmed_minutes: 20, due_at: '2026-10-06T16:00:00.000Z' })}
        timezone={TIMEZONE}
      />,
    );
    expect(screen.getByText(/bis 18:00/)).toBeDefined();
    expect(screen.queryByText('Vorbestellung')).toBeNull();
  });

  it('marks a pre-order with its day and time, in the zone of the restaurant', () => {
    render(
      <DetailContent
        order={base({
          is_preorder: true,
          business_date: '2026-10-07',
          due_at: '2026-10-07T17:00:00.000Z',
        })}
        timezone={TIMEZONE}
      />,
    );
    expect(screen.getByText('Vorbestellung')).toBeDefined();
    expect(screen.getByText(/Mi 7\.10\. · bis 19:00/)).toBeDefined();
  });

  it('names no time without one', () => {
    render(<DetailContent order={base({})} timezone={TIMEZONE} />);
    expect(screen.queryByText(/bis \d/)).toBeNull();
  });
});

// Die Website ist ein eigener Kanal (ADR 0081 Punkt 1): Der Stand nennt ihn als Wort wie „KI“ und „Von Hand“.
describe('DetailContent: Kanal Website', () => {
  it('nennt „Website“ unter den Fakten', () => {
    const container = renderDetail(base({ channel: 'website', acknowledged: false }));
    expect(container.querySelector('.st small')?.textContent).toBe(
      'Abholung · Website · Eingang 17:40',
    );
  });
});

describe('DetailContent: Summenblock mit Gesamtpreis von Hand', () => {
  it('nennt bei Abholung Zwischensumme, „Berechnet“ und als Schlusszeile „Gesamtpreis von Hand“', () => {
    const container = renderDetail(
      base({ total_cents: 1250, manual_total: { computed_total_cents: 1400 } }),
    );

    expect(sumRows(container)).toEqual([
      ['Zwischensumme', '14,00 €'],
      ['Berechnet', '14,00 €'],
      ['Gesamtpreis von Hand', '12,50 €'],
    ]);
  });

  it('nennt bei Lieferung die Liefergebühr vor „Berechnet“', () => {
    const container = renderDetail(
      delivery({ total_cents: 2000, manual_total: { computed_total_cents: 2650 } }),
    );

    expect(sumRows(container)).toEqual([
      ['Zwischensumme', '23,00 €'],
      [`Liefergebühr ${ZONE}`, '3,50 €'],
      ['Berechnet', '26,50 €'],
      ['Gesamtpreis von Hand', '20,00 €'],
    ]);
  });

  it.each([
    { title: '0 € („aufs Haus“)', total: 0, shown: '0,00 €' },
    { title: 'unter der Liefergebühr', total: 200, shown: '2,00 €' },
    { title: 'teurer als berechnet', total: 3000, shown: '30,00 €' },
  ])('zeigt bei Lieferung und $title den gesetzten Betrag als Schlusszeile', ({ total, shown }) => {
    const container = renderDetail(
      delivery({ total_cents: total, manual_total: { computed_total_cents: 2650 } }),
    );

    expect(sumRows(container)).toEqual([
      ['Zwischensumme', '23,00 €'],
      [`Liefergebühr ${ZONE}`, '3,50 €'],
      ['Berechnet', '26,50 €'],
      ['Gesamtpreis von Hand', shown],
    ]);
  });

  it('hebt nur die Schlusszeile fett hervor, nicht „Berechnet“', () => {
    renderDetail(base({ total_cents: 1250, manual_total: { computed_total_cents: 1400 } }));

    const label = screen.getByText('Gesamtpreis von Hand');
    expect(label.classList.contains('total')).toBe(true);
    expect(label.nextElementSibling?.classList.contains('total')).toBe(true);
    const computed = screen.getByText('Berechnet');
    expect(computed.classList.contains('total')).toBe(false);
    expect(computed.nextElementSibling?.classList.contains('total')).toBe(false);
  });

  it('nennt für „Berechnet“ den Betrag des Servers und rechnet nicht selbst', () => {
    // Bewusst nicht schemagültig: 11,11 € lässt sich aus Warenwert und Gebühr nicht herleiten.
    const order: OrderDetail = {
      ...base({ total_cents: 1250, manual_total: { computed_total_cents: 1400 } }),
      manual_total: { computed_total_cents: 1111 },
    };

    expect(sumRows(renderDetail(order))).toContainEqual(['Berechnet', '11,11 €']);
  });
});

describe('DetailContent: Summenblock ohne gesetzten Preis', () => {
  it('bleibt bei Abholung Zwischensumme und „Summe“', () => {
    const container = renderDetail(base({}));

    expect(sumRows(container)).toEqual([
      ['Zwischensumme', '14,00 €'],
      ['Summe', '14,00 €'],
    ]);
    expect(screen.getByText('Summe').classList.contains('total')).toBe(true);
  });

  it('bleibt bei Lieferung Zwischensumme, Liefergebühr und „Summe“', () => {
    const container = renderDetail(delivery({}));

    expect(sumRows(container)).toEqual([
      ['Zwischensumme', '23,00 €'],
      [`Liefergebühr ${ZONE}`, '3,50 €'],
      ['Summe', '26,50 €'],
    ]);
  });
});

// Tagespreis im Detail (ADR 0065 Punkt 4): der eingefrorene Stand der Position, als Text unter dem Gericht. Beide
// Beträge sind Stückpreise vom Server; eine Ersparnis rechnet die App nicht.
describe('DetailContent: Angebot an der Position', () => {
  const OFFER = {
    offer_id: '0c8c0c8c-0c8c-4c8c-8c8c-0000000001c0',
    name: 'Pizzatag (erfunden)',
    list_price_cents: 950,
  } as const;

  function withOffer(offer: typeof OFFER | null): OrderDetail {
    return base({
      subtotal_cents: 1400,
      total_cents: 1400,
      positions: [
        {
          position_no: 1,
          quantity: 2,
          item_number: '24',
          item_name: 'Pizza Tonno (erfunden)',
          variant_name: 'klein',
          unit_price_cents: 700,
          line_total_cents: 1400,
          choices: [],
          options: [],
          removals: [],
          credit_cents: 0,
          note: null,
          offer,
        },
      ],
    });
  }

  function positionsText(): string {
    const list = screen.getByRole('list', { name: 'Positionen' });
    return (list.textContent ?? '').replace(/ /g, ' ');
  }

  it('nennt Angebot, Angebotspreis und Kartenpreis je Stück', () => {
    render(<DetailContent order={withOffer(OFFER)} timezone={TIMEZONE} />);

    expect(positionsText()).toContain('Angebot Pizzatag (erfunden) · je 7,00 € statt 9,50 €');
    expect(positionsText()).not.toContain('2,50');
    expect(positionsText()).not.toContain('5,00');
  });

  it('nennt ohne Angebot nichts davon', () => {
    render(<DetailContent order={withOffer(null)} timezone={TIMEZONE} />);

    expect(positionsText()).not.toContain('Angebot');
    expect(positionsText()).not.toContain('statt');
  });
});

describe('Adresse im Detail: Ort statt PLZ', () => {
  const ADDRESS = {
    street: 'Probeweg (erfunden)',
    house_number: '3',
    postal_code: '99901',
    floor: null,
  } as const;

  it('nennt den Ortsteil statt der PLZ, wenn der Server ihn liefert', () => {
    expect(formatDetailAddress({ ...ADDRESS, city_district: 'Altdorf (erfunden)' })).toBe(
      'Probeweg (erfunden) 3, Altdorf (erfunden)',
    );
  });

  it('nennt Weggelassenes vor den Extras und den abgezogenen Ausgleich des Servers', () => {
    const order = base({
      positions: [
        {
          position_no: 1,
          quantity: 1,
          item_number: '23',
          item_name: 'Pizza Funghi (erfunden)',
          variant_name: 'klein',
          unit_price_cents: 850,
          line_total_cents: 863,
          choices: [],
          options: [{ name: 'Zwiebeln (erfunden)', surcharge_cents: 50 }],
          removals: [
            { name: 'Champignons (erfunden)', credit_cents: 41 },
            { name: 'Mais (erfunden)', credit_cents: 0 },
          ],
          credit_cents: 37,
          note: null,
          offer: null,
        },
      ],
    });
    render(<DetailContent order={order} timezone={TIMEZONE} />);

    const line = screen.getByRole('list', { name: 'Positionen' });
    expect(line.textContent).toContain('− Champignons (erfunden), − Mais (erfunden)');
    const text = (line.textContent ?? '').replace(/ /g, ' ');
    expect(text).toContain('Ausgleich −0,37 €');
    expect(text).toContain('Zwiebeln (erfunden) (+0,50 €)');
    // Nie der Wert der Zutat: abgezogen ist nur, was der Server nennt.
    expect(line.textContent).not.toContain('0,41');
  });

  it('nennt die Pflicht-Auswahl nur mit ihrem Namen hinter Gericht und Größe', () => {
    const order = base({
      positions: [
        {
          position_no: 1,
          quantity: 1,
          item_number: '9',
          item_name: 'Pasta della Casa (erfunden)',
          // Ein Gericht ohne Größen: „Standard“ steht nie da.
          variant_name: 'Standard',
          unit_price_cents: 990,
          line_total_cents: 1040,
          choices: [{ group: 'Nudelsorte', name: 'Tagliatelle', surcharge_cents: 50 }],
          options: [],
          removals: [],
          credit_cents: 0,
          note: null,
          offer: null,
        },
      ],
    });
    render(<DetailContent order={order} timezone={TIMEZONE} />);
    const line = screen.getByRole('list', { name: 'Positionen' });
    expect(line.textContent).toContain('9 Pasta della Casa (erfunden), Tagliatelle');
    expect(line.textContent).not.toContain('+ Tagliatelle');
  });

  it('nennt ohne Weggelassenes nichts davon', () => {
    render(<DetailContent order={base({})} timezone={TIMEZONE} />);
    const line = screen.getByRole('list', { name: 'Positionen' });
    expect(line.textContent).not.toContain('−');
    expect(line.textContent).not.toContain('Ausgleich');
  });

  it('nennt ohne Ortsteil wie bisher die PLZ', () => {
    expect(formatDetailAddress({ ...ADDRESS, city_district: null })).toBe(
      'Probeweg (erfunden) 3, 99901',
    );
  });
});

// Die PLZ ist im Detail immer da (ohne sie liefert der Server kein Detail); darum bleibt die Zeile auch
// ohne Straße und Hausnummer nie leer (Q62).
describe('Adresse im Detail: Lücke bei Straße oder Hausnummer', () => {
  const STREET = 'Probeweg (erfunden)';
  const HOUSE = '3';
  const DISTRICT = 'Altdorf (erfunden)';
  const POSTAL_CODE = '99901';

  it.each([
    {
      title: 'ohne Straße und Hausnummer nur den Ortsteil',
      parts: { street: null, house_number: null, city_district: DISTRICT },
      expected: DISTRICT,
    },
    {
      title: 'ohne Straße, Hausnummer und Ortsteil nur die PLZ',
      parts: { street: null, house_number: null, city_district: null },
      expected: POSTAL_CODE,
    },
    {
      title: 'nur die Straße und den Ortsteil',
      parts: { street: STREET, house_number: null, city_district: DISTRICT },
      expected: `${STREET}, ${DISTRICT}`,
    },
    {
      title: 'nur die Straße und die PLZ',
      parts: { street: STREET, house_number: null, city_district: null },
      expected: `${STREET}, ${POSTAL_CODE}`,
    },
    {
      title: 'nur die Hausnummer und den Ortsteil',
      parts: { street: null, house_number: HOUSE, city_district: DISTRICT },
      expected: `${HOUSE}, ${DISTRICT}`,
    },
    {
      title: 'nur die Hausnummer und die PLZ',
      parts: { street: null, house_number: HOUSE, city_district: null },
      expected: `${HOUSE}, ${POSTAL_CODE}`,
    },
  ])('nennt $title', ({ parts, expected }) => {
    expect(formatDetailAddress({ ...parts, postal_code: POSTAL_CODE, floor: null })).toBe(expected);
  });

  it('zeigt im Blatt weder „null“ noch ein führendes Komma und hängt die Etage an', () => {
    const order = delivery({});
    const container = renderDetail({
      ...order,
      delivery_address_pending: true,
      customer: {
        contact_name: 'Büro Probe (erfunden)',
        contact_phone: null,
        note: null,
        address: {
          street: null,
          house_number: null,
          postal_code: POSTAL_CODE,
          city_district: DISTRICT,
          floor: '2. OG (erfunden)',
        },
      },
    });

    const lines = [...container.querySelectorAll('.who p')].map((line) => line.textContent ?? '');
    expect(lines).toEqual([
      'Büro Probe (erfunden)',
      `${DISTRICT} · 2. OG (erfunden)Adresse nachtragen`,
    ]);
  });
});

describe('Adresse im Detail: Kennzeichnung der Lücke', () => {
  const GAP_CUSTOMER = {
    contact_name: 'Erika Beispiel (erfunden)',
    contact_phone: null,
    note: null,
    address: {
      street: null,
      house_number: null,
      postal_code: '99911',
      city_district: 'Altdorf (erfunden)',
      floor: null,
    },
  };

  function shown(order: OrderDetail): string {
    const { container } = render(<DetailContent order={order} timezone={TIMEZONE} />);
    return container.textContent ?? '';
  }

  it('offen: „Adresse nachtragen“ unter der Adresse', () => {
    const { container } = render(
      <DetailContent
        order={delivery({ delivery_address_pending: true, customer: GAP_CUSTOMER })}
        timezone={TIMEZONE}
      />,
    );

    expect(container.querySelector('.who__flag.warn-note')?.textContent).toBe('Adresse nachtragen');
  });

  it('beendet: neutral „Adresse unvollständig“', () => {
    const text = shown(
      delivery({
        status: 'delivered',
        ended_at: '2026-10-06T16:30:00.000Z',
        delivery_address_pending: false,
        customer: GAP_CUSTOMER,
      }),
    );

    expect(text).toContain('Adresse unvollständig');
    expect(text).not.toContain('Adresse nachtragen');
  });

  it('vollständig: keine Kennzeichnung', () => {
    const text = shown(
      delivery({
        customer: {
          ...GAP_CUSTOMER,
          address: { ...GAP_CUSTOMER.address, street: 'Musterweg', house_number: '12' },
        },
      }),
    );

    expect(text).not.toMatch(/Adresse nachtragen|Adresse unvollständig/);
  });
});

describe('Lieferung ohne Rufnummer im Detail', () => {
  function customerBlock(overrides: Partial<OrderDetail>, phone: string | null): HTMLElement {
    return renderDetail(
      delivery({
        customer: {
          contact_name: 'Erika Beispiel (erfunden)',
          contact_phone: phone,
          note: null,
          address: {
            street: 'Musterweg',
            house_number: '12',
            postal_code: '99911',
            city_district: null,
            floor: null,
          },
        },
        ...overrides,
      }),
    );
  }
  const customerLines = (
    overrides: Partial<OrderDetail>,
    phone: string | null,
  ): readonly string[] =>
    [...customerBlock(overrides, phone).querySelectorAll('.who p')].map(
      (line) => line.textContent ?? '',
    );

  it('sagt bei einer KI-Bestellung, dass die Rufnummer fehlt', () => {
    expect(customerLines({ channel: 'voice' }, null)[1]).toBe('ohne Rufnummer');
  });

  // Auch die Website-Bestellung hat niemand vom Personal angenommen (ADR 0081 Punkt 1).
  it('sagt es auch bei einer Website-Bestellung', () => {
    expect(customerLines({ channel: 'website' }, null)[1]).toBe('ohne Rufnummer');
  });

  it('warnt nur, solange die Bestellung offen ist', () => {
    const marked = (overrides: Partial<OrderDetail>): string | undefined => {
      const block = customerBlock({ channel: 'voice', ...overrides }, null);
      return [...block.querySelectorAll('.who span')].find(
        (span) => span.textContent === 'ohne Rufnummer',
      )?.className;
    };
    expect(marked({})).toBe('warn-note');
    expect(marked({ status: 'delivered', ended_at: '2026-10-06T16:30:00.000Z' })).toBe('who__sub');
  });

  it('sagt bei einer Abholung nichts', () => {
    const container = renderDetail(
      base({
        channel: 'voice',
        customer: {
          contact_name: 'Erika Beispiel (erfunden)',
          contact_phone: null,
          note: null,
          address: null,
        },
      }),
    );
    expect(container.textContent).toContain('Erika Beispiel (erfunden)');
    expect(container.textContent).not.toContain('ohne Rufnummer');
  });

  it('nennt sonst die Rufnummer und lässt eine Bestellung von Hand, wie sie ist', () => {
    expect(customerLines({ channel: 'voice' }, '+49 30 23125 177')).not.toContain('ohne Rufnummer');
    expect(customerLines({ channel: 'manual' }, null)).not.toContain('ohne Rufnummer');
  });
});
