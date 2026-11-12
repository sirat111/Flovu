import type { OrderDetail, TenantProfile } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import {
  receiptCopies,
  renderReceipt,
  type ReceiptCopy,
  type ReceiptLine,
} from '../src/receipt-layout.js';
import {
  deliveryNow,
  orderWith,
  pickupPreorder,
  pizzaSalami,
  positionWith,
  restaurant,
  restaurantWith,
  takeawayWithoutTime,
  tiramisu,
} from './receipt-fixtures.js';
import { receiptToText } from './receipt-text.js';

// Bon-Layout nach der Bon-Vorlage (Testdruck am Star TSP143IV, Bon-Muster „Aufbau, von oben nach unten“ und
// „Größen“) und den Bon-Inhalten (E5, E9, E10). Die Funktion ist rein: Bestelldetail, Restaurant-Profil und Exemplar
// rein, Zeilenmodell raus. Die Kodierung fuer den Drucker (Codepage 1252, E6) gehoert nicht hierher.

function lines(order: OrderDetail, copy: ReceiptCopy, profile: TenantProfile = restaurant) {
  return renderReceipt({ order, restaurant: profile, bon_type: 'initial', copy });
}

function text(order: OrderDetail, copy: ReceiptCopy, profile: TenantProfile = restaurant) {
  return receiptToText(lines(order, copy, profile));
}

// Der Ausschnitt ab der ersten Zeile von `expected`, so lang wie `expected` — fuer Regeln, die nur einen Teil des Bons
// betreffen.
function blockStartingWith(rendered: readonly string[], expected: readonly string[]): string[] {
  const first = expected[0];
  const start = first === undefined ? -1 : rendered.indexOf(first);
  return start < 0 ? [] : rendered.slice(start, start + expected.length);
}

const FOOTER = [
  '    ================================================',
  '.B.                Pizzeria Beispiel',
  '...        Musterstraße 1 · 12345 Musterstadt',
  '...                Tel. 030 23125 000',
  '[cut]',
];

describe('receiptCopies', () => {
  it('prints a delivery twice: station copy first, then the driver/customer copy', () => {
    expect(receiptCopies('delivery')).toEqual(['station', 'fahrer_kunde']);
  });

  it('prints pickup and takeaway once', () => {
    expect(receiptCopies('pickup')).toEqual(['single']);
    expect(receiptCopies('takeaway')).toEqual(['single']);
  });
});

describe('renderReceipt: layout of the template', () => {
  it('lays out an immediate delivery, driver/customer copy, top to bottom', () => {
    expect(text(deliveryNow, 'fahrer_kunde')).toEqual([
      '[logo]',
      'WB.                 N r .   4 1 2',
      'WB.               L I E F E R U N G',
      '...         Exemplar Fahrer/Kunde · 2 von 2',
      'WB. F ü r                         2 0 : 2 7   U h r',
      '... Eingang   Mi 11.11.2026 · 19:42 Uhr · KI-Telefon',
      '    ------------------------------------------------',
      'HB. 2x Pizza Salami, groß                    23,00 €',
      '...      Teig: dünn',
      '...      + Extra Käse',
      '...      - ohne Zwiebeln',
      '...      Notiz: gut durchbacken',
      'HB. 1x Tiramisu                               4,50 €',
      '    ------------------------------------------------',
      '... Liefergebühr Zone Nord                    2,50 €',
      'WB. G E S A M T                       3 0 , 0 0   €',
      '    ------------------------------------------------',
      'WB. Z O N E   N O R D',
      '.B. Max Mustermann',
      '... Teststraße 12, 2. OG',
      '... 12345 Musterstadt',
      '... Tel. +49 30 23125 001',
      '... Notiz: Bitte nicht klingeln, Baby schläft',
      ...FOOTER,
    ]);
  });

  it('marks the station copy as 1 of 2 and otherwise prints the same receipt', () => {
    const station = text(deliveryNow, 'station');
    const driver = text(deliveryNow, 'fahrer_kunde');

    expect(station[3]).toBe('...            Exemplar Station · 1 von 2');
    expect([...station.slice(0, 3), ...station.slice(4)]).toEqual([
      ...driver.slice(0, 3),
      ...driver.slice(4),
    ]);
  });

  it('lays out a pickup preorder: bar, time with the date below, no copy line', () => {
    expect(text(pickupPreorder, 'single')).toEqual([
      '[logo]',
      'WB.                 N r .   4 1 8',
      'WB.                 A B H O L U N G',
      'WBI           V O R B E S T E L L U N G',
      'WB. F ü r                         1 9 : 0 0   U h r',
      'HB.                                    Fr 13.11.2026',
      '... Eingang     Mi 11.11.2026 · 14:05 Uhr · von Hand',
      '    ------------------------------------------------',
      'HB. 1x Pizza Margherita, Familie             24,00 €',
      '...      Teig: dick',
      '...      + Büffelmozzarella',
      '...      Notiz: Bitte in 8 Stücke schneiden',
      'HB. 2x Lasagne al forno                      21,00 €',
      'HB. 1x Wasser still 1,0 l                     3,00 €',
      '    ------------------------------------------------',
      'WB. G E S A M T                       4 8 , 0 0   €',
      '    ------------------------------------------------',
      '.B. Erika Beispiel',
      '... Tel. +49 30 23125 002',
      '... Notiz: Wir holen zu zweit ab, bitte zwei Tüten',
      ...FOOTER,
    ]);
  });

  it('lays out a takeaway without time and without name: "Ohne Zeitangabe", phone only', () => {
    expect(text(takeawayWithoutTime, 'single')).toEqual([
      '[logo]',
      'WB.                 N r .   4 1 4',
      'WB.               M I T N E H M E N',
      'WB. O h n e   Z e i t a n g a b e',
      '... Eingang     Mi 11.11.2026 · 19:55 Uhr · von Hand',
      '    ------------------------------------------------',
      'HB. 1x Tiramisu                               4,50 €',
      '    ------------------------------------------------',
      'WB. G E S A M T                         4 , 5 0   €',
      '    ------------------------------------------------',
      '... Tel. +49 30 23125 003',
      ...FOOTER,
    ]);
  });

  it('prints the preorder bar white on black across the full double width', () => {
    const bar = lines(pickupPreorder, 'single').find(
      (line): line is Extract<ReceiptLine, { kind: 'text' }> => line.kind === 'text' && line.invert,
    );

    expect(bar).toEqual({
      kind: 'text',
      text: '     VORBESTELLUNG      ',
      size: 'wide_tall',
      bold: true,
      invert: true,
    });
  });

  it('prints neither a date nor the promised minutes for an immediate order', () => {
    const rendered = text(deliveryNow, 'station');
    const expected = [
      'WB. F ü r                         2 0 : 2 7   U h r',
      '... Eingang   Mi 11.11.2026 · 19:42 Uhr · KI-Telefon',
    ];

    expect(blockStartingWith(rendered, expected)).toEqual(expected);
    expect(rendered.some((line) => line.includes('45 Min'))).toBe(false);
  });

  it('prints the item number in front of the name when the item has one', () => {
    const order = orderWith(deliveryNow, {
      positions: [{ ...pizzaSalami, item_number: '12' }, tiramisu],
    });

    expect(text(order, 'station')).toContain(
      'HB. 2x 12 Pizza Salami, groß                 23,00 €',
    );
  });
});

describe('renderReceipt: amounts', () => {
  it('shows a manual surcharge as its own line above the total, never the computed total', () => {
    const order = orderWith(deliveryNow, {
      total_cents: 3250,
      manual_total: { computed_total_cents: 3000 },
    });
    const rendered = text(order, 'fahrer_kunde');
    const expected = [
      '... Liefergebühr Zone Nord                    2,50 €',
      '... Aufpreis (von Hand)                      +2,50 €',
      'WB. G E S A M T                       3 2 , 5 0   €',
    ];

    expect(blockStartingWith(rendered, expected)).toEqual(expected);
    expect(rendered.some((line) => line.includes('30,00'))).toBe(false);
  });

  it('shows a manual discount with "-" and the set amount as the total', () => {
    const order = orderWith(pickupPreorder, {
      positions: [
        positionWith({
          position_no: 1,
          quantity: 1,
          item_name: 'Pizza Salami',
          variant_name: 'klein',
          unit_price_cents: 950,
        }),
        positionWith({
          position_no: 2,
          quantity: 1,
          item_name: 'Cola 0,33 l',
          unit_price_cents: 250,
        }),
      ],
      subtotal_cents: 1200,
      total_cents: 1000,
      manual_total: { computed_total_cents: 1200 },
    });
    const rendered = text(order, 'single');
    const expected = [
      'HB. 1x Cola 0,33 l                            2,50 €',
      '    ------------------------------------------------',
      '... Nachlass (von Hand)                      -2,00 €',
      'WB. G E S A M T                       1 0 , 0 0   €',
    ];

    expect(blockStartingWith(rendered, expected)).toEqual(expected);
    expect(rendered.some((line) => line.includes('12,00'))).toBe(false);
  });

  it('wraps a long zone name: fee on the first line, the large zone line at word boundaries', () => {
    const order = orderWith(deliveryNow, {
      delivery: {
        zone_name: 'Nord mit Gewerbegebiet am Stadtrand und Neubausiedlung',
        fee_cents: 250,
      },
    });
    const rendered = text(order, 'station');
    const expected = [
      '... Liefergebühr Zone Nord mit Gewerbegebiet  2,50 €',
      '...              am Stadtrand und Neubausiedlung',
      'WB. G E S A M T                       3 0 , 0 0   €',
      '    ------------------------------------------------',
      'WB. Z O N E   N O R D   M I T',
      'WB. G E W E R B E G E B I E T   A M',
      'WB. S T A D T R A N D   U N D',
      'WB. N E U B A U S I E D L U N G',
      '.B. Max Mustermann',
    ];

    expect(blockStartingWith(rendered, expected)).toEqual(expected);
  });

  it('prints a total of zero set by hand as a discount of the whole amount', () => {
    const order = orderWith(takeawayWithoutTime, {
      total_cents: 0,
      manual_total: { computed_total_cents: 450 },
    });
    const expected = [
      '... Nachlass (von Hand)                      -4,50 €',
      'WB. G E S A M T                         0 , 0 0   €',
    ];

    expect(blockStartingWith(text(order, 'single'), expected)).toEqual(expected);
  });

  it('formats euros with a thousands separator and keeps the price right-aligned', () => {
    const order = orderWith(takeawayWithoutTime, {
      positions: [
        positionWith({
          position_no: 1,
          quantity: 1,
          item_name: 'Catering-Platte',
          unit_price_cents: 125000,
        }),
        positionWith({
          position_no: 2,
          quantity: 1,
          item_name: 'Buffet für 40 Personen',
          unit_price_cents: 875000,
        }),
        positionWith({
          position_no: 3,
          quantity: 1,
          item_name: 'Wasser still 0,5 l',
          unit_price_cents: 50,
        }),
      ],
      subtotal_cents: 1000050,
      total_cents: 1000050,
    });
    const rendered = text(order, 'single');

    expect(
      blockStartingWith(rendered, [
        'HB. 1x Catering-Platte                    1.250,00 €',
        'HB. 1x Buffet für 40 Personen             8.750,00 €',
        'HB. 1x Wasser still 0,5 l                     0,50 €',
      ]),
    ).toEqual([
      'HB. 1x Catering-Platte                    1.250,00 €',
      'HB. 1x Buffet für 40 Personen             8.750,00 €',
      'HB. 1x Wasser still 0,5 l                     0,50 €',
    ]);
    expect(rendered).toContain('WB. G E S A M T               1 0 . 0 0 0 , 5 0   €');
  });
});

// Lieferung, deren Adresse noch unvollstaendig ist (ADR 0022, FA-06-T20): Name und Telefon wie sonst, die Adresse
// mit dem, was erfasst ist.
function deliveryWithPendingAddress(
  address: Pick<
    NonNullable<NonNullable<OrderDetail['customer']>['address']>,
    'street' | 'house_number' | 'floor'
  >,
): OrderDetail {
  return orderWith(deliveryNow, {
    customer: {
      contact_name: 'Max Mustermann',
      contact_phone: '+49 30 23125 001',
      note: null,
      address: { ...address, postal_code: '12345', city_district: 'Musterstadt' },
    },
    delivery_address_pending: true,
  });
}

describe('renderReceipt: customer block', () => {
  it('starts with the zone in capitals, large, and prints no heading above the customer', () => {
    const rendered = text(deliveryNow, 'station');
    const expected = [
      'WB. G E S A M T                       3 0 , 0 0   €',
      '    ------------------------------------------------',
      'WB. Z O N E   N O R D',
      '.B. Max Mustermann',
    ];

    expect(blockStartingWith(rendered, expected)).toEqual(expected);
    // Das Stations-Exemplar nennt „Kunde“ nirgends, auch nicht im Exemplar-Hinweis.
    expect(rendered.some((line) => line.includes('Kunde'))).toBe(false);
  });

  it('prints the postal code and district, then "ADRESSE NACHTRAGEN" large, when street and number are missing', () => {
    const rendered = text(
      deliveryWithPendingAddress({ street: null, house_number: null, floor: null }),
      'fahrer_kunde',
    );
    const expected = [
      'WB. Z O N E   N O R D',
      '.B. Max Mustermann',
      '... 12345 Musterstadt',
      'WB. A D R E S S E   N A C H T R A G E N',
      '... Tel. +49 30 23125 001',
      '    ================================================',
    ];

    expect(blockStartingWith(rendered, expected)).toEqual(expected);
    expect(rendered.some((line) => /null|undefined/.test(line))).toBe(false);
  });

  it('prints a street without house number as recorded and asks for the address below it', () => {
    const rendered = text(
      deliveryWithPendingAddress({ street: 'Teststraße', house_number: null, floor: '2. OG' }),
      'fahrer_kunde',
    );
    const expected = [
      '.B. Max Mustermann',
      '... Teststraße, 2. OG',
      '... 12345 Musterstadt',
      'WB. A D R E S S E   N A C H T R A G E N',
      '... Tel. +49 30 23125 001',
    ];

    expect(blockStartingWith(rendered, expected)).toEqual(expected);
    expect(rendered.some((line) => /null|undefined/.test(line))).toBe(false);
  });

  it('prints a floor recorded without street and asks for the address below it', () => {
    const rendered = text(
      deliveryWithPendingAddress({ street: null, house_number: null, floor: '2. OG' }),
      'fahrer_kunde',
    );
    const expected = [
      '.B. Max Mustermann',
      '... 2. OG',
      '... 12345 Musterstadt',
      'WB. A D R E S S E   N A C H T R A G E N',
      '... Tel. +49 30 23125 001',
    ];

    expect(blockStartingWith(rendered, expected)).toEqual(expected);
    expect(rendered.some((line) => /null|undefined/.test(line))).toBe(false);
  });

  it('leaves out floor and district when they are not recorded', () => {
    const order = orderWith(deliveryNow, {
      customer: {
        contact_name: 'Max Mustermann',
        contact_phone: '+49 30 23125 001',
        note: null,
        address: {
          street: 'Teststraße',
          house_number: '12',
          postal_code: '12345',
          city_district: null,
          floor: null,
        },
      },
    });
    const expected = [
      '.B. Max Mustermann',
      '... Teststraße 12',
      '... 12345',
      '... Tel. +49 30 23125 001',
    ];

    expect(blockStartingWith(text(order, 'station'), expected)).toEqual(expected);
  });

  it('prints no customer block when nothing about the customer is recorded', () => {
    const order = orderWith(takeawayWithoutTime, { customer: null });
    const expected = [
      'WB. G E S A M T                         4 , 5 0   €',
      '    ================================================',
    ];

    expect(blockStartingWith(text(order, 'single'), expected)).toEqual(expected);
  });

  it('prints only the order note when neither name nor phone is recorded', () => {
    const order = orderWith(takeawayWithoutTime, {
      customer: {
        contact_name: null,
        contact_phone: null,
        note: 'Bitte Besteck beilegen',
        address: null,
      },
    });
    const expected = [
      'WB. G E S A M T                         4 , 5 0   €',
      '    ------------------------------------------------',
      '... Notiz: Bitte Besteck beilegen',
      '    ================================================',
    ];

    expect(blockStartingWith(text(order, 'single'), expected)).toEqual(expected);
  });
});

describe('renderReceipt: long texts', () => {
  it('wraps a long item name at word boundaries, price on the first line, rest under the name', () => {
    const order = orderWith(takeawayWithoutTime, {
      positions: [
        positionWith({
          position_no: 1,
          quantity: 1,
          item_name: 'Pizza Quattro Stagioni mit Artischocken, Oliven und frischem Basilikum',
          variant_name: 'groß',
          unit_price_cents: 1490,
        }),
      ],
      subtotal_cents: 1490,
      total_cents: 1490,
    });
    const expected = [
      'HB. 1x Pizza Quattro Stagioni mit            14,90 €',
      'HB.    Artischocken, Oliven und frischem Basilikum,',
      'HB.    groß',
      '    ------------------------------------------------',
    ];

    expect(blockStartingWith(text(order, 'single'), expected)).toEqual(expected);
  });

  it('prints each line of a multi-line order note and wraps it under the text after "Notiz:"', () => {
    const note = 'Bitte im Hinterhof klingeln, Seiteneingang neben der Garage benutzen';
    const expected = [
      '... Notiz: Bitte im Hinterhof klingeln,',
      '...        Seiteneingang neben der Garage benutzen',
      '...        3. Stock links',
      '    ================================================',
    ];

    for (const lineBreak of ['\n', '\r\n']) {
      const order = orderWith(deliveryNow, {
        customer: {
          contact_name: 'Max Mustermann',
          contact_phone: '+49 30 23125 001',
          note: `${note}${lineBreak}3. Stock links`,
          address: {
            street: 'Teststraße',
            house_number: '12',
            postal_code: '12345',
            city_district: 'Musterstadt',
            floor: null,
          },
        },
      });

      expect(blockStartingWith(text(order, 'station'), expected)).toEqual(expected);
    }
  });

  it('wraps a long item note under its text, indented like the other item details', () => {
    const order = orderWith(deliveryNow, {
      positions: [
        {
          ...pizzaSalami,
          note: 'Bitte sehr knusprig backen und in acht gleich große Stücke schneiden',
        },
        tiramisu,
      ],
    });
    const expected = [
      '...      Notiz: Bitte sehr knusprig backen und in',
      '...             acht gleich große Stücke schneiden',
      'HB. 1x Tiramisu                               4,50 €',
    ];

    expect(blockStartingWith(text(order, 'station'), expected)).toEqual(expected);
  });

  it('wraps a long extra under its name', () => {
    const order = orderWith(deliveryNow, {
      positions: [
        {
          ...pizzaSalami,
          options: [
            {
              name: 'Extra Büffelmozzarella aus der Region Kampanien in Scheiben',
              surcharge_cents: 100,
            },
          ],
        },
        tiramisu,
      ],
    });
    const expected = [
      '...      + Extra Büffelmozzarella aus der Region',
      '...        Kampanien in Scheiben',
      '...      - ohne Zwiebeln',
    ];

    expect(blockStartingWith(text(order, 'station'), expected)).toEqual(expected);
  });

  it('breaks a word longer than the line hard at the line width', () => {
    const code = `Klingelcode${'1234567890'.repeat(4)}`;
    const order = orderWith(takeawayWithoutTime, {
      customer: { contact_name: null, contact_phone: null, note: code, address: null },
    });
    const expected = [
      '... Notiz: Klingelcode123456789012345678901234567890',
      '...        1234567890',
    ];

    expect(blockStartingWith(text(order, 'single'), expected)).toEqual(expected);
  });
});

describe('renderReceipt: times in the restaurant time zone', () => {
  it('shows a preorder past midnight with the date of the next day', () => {
    const order = orderWith(pickupPreorder, {
      channel: 'voice',
      business_date: '2026-11-12',
      received_at: '2026-11-11T22:30:00.000Z',
      due_at: '2026-11-11T23:15:00.000Z',
    });
    const expected = [
      'WB. F ü r                         0 0 : 1 5   U h r',
      'HB.                                    Do 12.11.2026',
      '... Eingang   Mi 11.11.2026 · 23:30 Uhr · KI-Telefon',
    ];

    expect(blockStartingWith(text(order, 'single'), expected)).toEqual(expected);
  });

  it('uses the time zone of the restaurant profile, not a fixed one', () => {
    const london = restaurantWith({ timezone: 'Europe/London' });
    const expected = [
      'WB. F ü r                         1 9 : 2 7   U h r',
      '... Eingang   Mi 11.11.2026 · 18:42 Uhr · KI-Telefon',
    ];

    expect(blockStartingWith(text(deliveryNow, 'station', london), expected)).toEqual(expected);
  });

  it('follows daylight saving time', () => {
    const order = orderWith(takeawayWithoutTime, {
      business_date: '2026-07-01',
      received_at: '2026-07-01T10:00:00.000Z',
      due_at: '2026-07-01T10:45:00.000Z',
      confirmed_minutes: 45,
    });
    const expected = [
      'WB. F ü r                         1 2 : 4 5   U h r',
      '... Eingang     Mi 01.07.2026 · 12:00 Uhr · von Hand',
    ];

    expect(blockStartingWith(text(order, 'single'), expected)).toEqual(expected);
  });
});

describe('renderReceipt: restaurant footer', () => {
  it('prints only the name when address and phone are not set', () => {
    const profile = restaurantWith({
      street_line: null,
      postal_code: null,
      city: null,
      phone: null,
    });

    expect(text(deliveryNow, 'station', profile).slice(-3)).toEqual([
      '    ================================================',
      '.B.                Pizzeria Beispiel',
      '[cut]',
    ]);
  });

  it('prints the phone without an address line when only the phone is set', () => {
    const profile = restaurantWith({ street_line: null, postal_code: null, city: null });

    expect(text(deliveryNow, 'station', profile).slice(-4)).toEqual([
      '    ================================================',
      '.B.                Pizzeria Beispiel',
      '...                Tel. 030 23125 000',
      '[cut]',
    ]);
  });

  it('prints the parts of the address that are set', () => {
    const profile = restaurantWith({ street_line: null, phone: null });

    expect(text(deliveryNow, 'station', profile).slice(-4)).toEqual([
      '    ================================================',
      '.B.                Pizzeria Beispiel',
      '...                12345 Musterstadt',
      '[cut]',
    ]);
  });
});

describe('renderReceipt: line widths and copies', () => {
  const MAX_WIDTH = { normal: 48, tall: 48, wide_tall: 24 } as const;

  it('keeps every text line within the width of its size and never prints an empty line', () => {
    const rendered = [
      ...lines(deliveryNow, 'station'),
      ...lines(deliveryNow, 'fahrer_kunde'),
      ...lines(pickupPreorder, 'single'),
      ...lines(takeawayWithoutTime, 'single'),
    ];
    const textLines = rendered.filter(
      (line): line is Extract<ReceiptLine, { kind: 'text' }> => line.kind === 'text',
    );

    expect(textLines.length).toBeGreaterThan(0);
    for (const line of textLines) {
      expect(line.text.length, line.text).toBeLessThanOrEqual(MAX_WIDTH[line.size]);
      expect(line.text.trim(), 'empty line').not.toBe('');
    }
  });

  it('rejects a copy that does not belong to the order type', () => {
    expect(() => lines(deliveryNow, 'single')).toThrow();
    expect(() => lines(pickupPreorder, 'station')).toThrow();
    expect(() => lines(takeawayWithoutTime, 'fahrer_kunde')).toThrow();
  });
});
