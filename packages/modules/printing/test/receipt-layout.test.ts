import type { OrderDetail, TenantProfile } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import {
  receiptCopies,
  renderReceipt,
  type ReceiptCopy,
  type ReceiptLine,
  type ReprintTimes,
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

describe('renderReceipt: characters the printer cannot print (E6)', () => {
  const MAX_WIDTH = { normal: 48, tall: 48, wide_tall: 24 } as const;
  // Was nach Codepage 1252 zum Drucker darf: ASCII ohne Steuerzeichen, die belegten Stellen 0x80-0x9F und Latin-1
  // ohne geschuetztes Leerzeichen und weiches Trennzeichen.
  const PRINTABLE_LINE = /^[\u0020-\u007e\u00a1-\u00ac\u00ae-\u00ff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/;

  // Jedes Freitextfeld und jeder Name traegt etwas, das der Drucker nicht kennt: Emoji, fremde Schrift, ESC,
  // unsichtbare Zeichen.
  const troubled = orderWith(deliveryNow, {
    positions: [
      {
        ...pizzaSalami,
        item_name: 'Pizza 🍕 Борщ',
        variant_name: 'groß ❤\ufe0f',
        choices: [{ group: 'Teig\u001b', name: 'dünn 👍', surcharge_cents: 0 }],
        options: [{ name: 'Extra Käse\u200b 😀', surcharge_cents: 100 }],
        removals: [{ name: 'Zwiebeln\u0007', credit_cents: 0 }],
        note: 'gut 🔥 durchbacken \u001b@',
      },
      tiramisu,
    ],
    customer: {
      contact_name: 'Max\u001b Mustermann',
      contact_phone: '+49 30 23125 001\u001b',
      note: 'Bitte klingeln 🔔\u0007 Иван',
      address: {
        street: 'Teststraße 🏠',
        house_number: '12\u200b',
        postal_code: '12345',
        city_district: 'Musterstadt\u202e',
        floor: '2. OG 🛗',
      },
    },
    delivery: { zone_name: 'Nord 🚗', fee_cents: 250 },
  });
  // Das Restaurant-Profil laesst Steuerzeichen schon nicht zu; Emojis und fremde Schriften aber schon.
  const troubledRestaurant = restaurantWith({
    name: 'Pizzeria 🍕 Beispiel',
    street_line: 'Musterstraße 1 Блок',
    city: 'Musterstadt ⭐',
  });

  function textLines(order: OrderDetail, copy: ReceiptCopy, profile: TenantProfile = restaurant) {
    return lines(order, copy, profile).filter(
      (line): line is Extract<ReceiptLine, { kind: 'text' }> => line.kind === 'text',
    );
  }

  it('measures an item name with emoji and Cyrillic after transliteration, so the price ends at column 48', () => {
    const order = orderWith(takeawayWithoutTime, {
      positions: [
        positionWith({
          position_no: 1,
          quantity: 1,
          item_name: 'Pizza 🍕 Борщ',
          unit_price_cents: 1250,
        }),
      ],
      subtotal_cents: 1250,
      total_cents: 1250,
    });

    expect(text(order, 'single')).toContain('HB. 1x Pizza ????                            12,50 €');
  });

  it('prints a customer name with an escape character without the escape character', () => {
    const order = orderWith(takeawayWithoutTime, {
      customer: {
        contact_name: 'Max\u001b Mustermann',
        contact_phone: null,
        note: null,
        address: null,
      },
    });

    expect(text(order, 'single')).toContain('.B. Max Mustermann');
  });

  it('keeps every price right-aligned at the line end when every free text carries unprintable characters', () => {
    const rendered = text(troubled, 'station', troubledRestaurant);

    expect(rendered).toContain('HB. 2x Pizza ????, groß                      23,00 €');
    expect(rendered).toContain('... Notiz: Bitte klingeln ????');
    expect(rendered).toContain('.B. Max Mustermann');
    expect(rendered).toContain('WB. Z O N E   N O R D');
    for (const line of textLines(troubled, 'station', troubledRestaurant)) {
      if (line.text.includes('€')) {
        expect(line.text.endsWith('€'), line.text).toBe(true);
        expect([...line.text].length, line.text).toBe(MAX_WIDTH[line.size]);
      }
    }
  });

  it('keeps every line within the width of its size and leaves only printable characters in the line model', () => {
    for (const copy of ['station', 'fahrer_kunde'] as const) {
      for (const line of textLines(troubled, copy, troubledRestaurant)) {
        expect([...line.text].length, line.text).toBeLessThanOrEqual(MAX_WIDTH[line.size]);
        expect(line.text, JSON.stringify(line.text)).toMatch(PRINTABLE_LINE);
      }
    }
  });

  it('never splits a surrogate pair when it breaks a long word hard at the line width', () => {
    const order = orderWith(takeawayWithoutTime, {
      customer: {
        contact_name: null,
        contact_phone: null,
        note: '\u{20000}'.repeat(50),
        address: null,
      },
    });
    const expected = [`... Notiz: ${'?'.repeat(41)}`, `...        ${'?'.repeat(9)}`];

    expect(blockStartingWith(text(order, 'single'), expected)).toEqual(expected);
    for (const line of textLines(order, 'single')) {
      expect(line.text, JSON.stringify(line.text)).toMatch(PRINTABLE_LINE);
    }
  });
});

describe('renderReceipt: nothing disappears silently (E6)', () => {
  const MAX_WIDTH = { normal: 48, tall: 48, wide_tall: 24 } as const;
  const UNPRINTABLE = '(nicht druckbar)';
  // Eine Lieferung braucht eine Adresse.
  const TEST_ADDRESS = {
    street: 'Teststraße',
    house_number: '12',
    postal_code: '12345',
    city_district: 'Musterstadt',
    floor: null,
  };

  // Jeder Freitext und jeder Name besteht nur aus Emojis: nach der Umschreibung bliebe nichts. Der Bon zeigt dann
  // einen Platzhalter, damit die Kueche sieht, dass dort etwas stand.
  const emojiOnly = orderWith(deliveryNow, {
    positions: [
      {
        ...pizzaSalami,
        choices: [{ group: 'Teig', name: '🌶', surcharge_cents: 0 }],
        options: [{ name: '🧀🧀', surcharge_cents: 100 }],
        removals: [{ name: '🧅', credit_cents: 0 }],
        note: '🌶🌶🌶',
      },
      tiramisu,
    ],
    customer: {
      contact_name: '🙂',
      contact_phone: '+49 30 23125 001',
      note: '🔔',
      address: {
        street: 'Teststraße',
        house_number: '12',
        postal_code: '12345',
        city_district: 'Musterstadt',
        floor: null,
      },
    },
  });

  it('prints the placeholder after "Notiz:" for an item note of emojis only', () => {
    const expected = [
      `...      Notiz: ${UNPRINTABLE}`,
      'HB. 1x Tiramisu                               4,50 €',
    ];

    expect(blockStartingWith(text(emojiOnly, 'station'), expected)).toEqual(expected);
  });

  it('prints the placeholder for an extra, a choice and a removal of emojis only', () => {
    const expected = [
      'HB. 2x Pizza Salami, groß                    23,00 €',
      `...      Teig: ${UNPRINTABLE}`,
      `...      + ${UNPRINTABLE}`,
      `...      - ohne ${UNPRINTABLE}`,
    ];

    expect(blockStartingWith(text(emojiOnly, 'station'), expected)).toEqual(expected);
  });

  it('prints the placeholder in bold for a customer name of emojis only', () => {
    expect(text(emojiOnly, 'station')).toContain(`.B. ${UNPRINTABLE}`);
  });

  it('prints the placeholder after "Notiz:" for an order note of emojis only', () => {
    const expected = [
      '... Tel. +49 30 23125 001',
      `... Notiz: ${UNPRINTABLE}`,
      '    ================================================',
    ];

    expect(blockStartingWith(text(emojiOnly, 'station'), expected)).toEqual(expected);
  });

  it('prints the placeholder for an item name of emojis only and keeps the price right-aligned', () => {
    const order = orderWith(takeawayWithoutTime, {
      positions: [
        positionWith({ position_no: 1, quantity: 1, item_name: '🍕', unit_price_cents: 1250 }),
      ],
      subtotal_cents: 1250,
      total_cents: 1250,
    });

    expect(text(order, 'single')).toContain(`HB. 1x ${UNPRINTABLE}                      12,50 €`);
  });

  it('keeps every line with a placeholder within the width of its size', () => {
    const order = orderWith(emojiOnly, {
      positions: [
        {
          ...pizzaSalami,
          choices: [{ group: 'Teigart nach Wunsch des Gastes', name: '🌶', surcharge_cents: 0 }],
          note: '🌶🌶🌶',
        },
        tiramisu,
      ],
    });
    const textLines = lines(order, 'station').filter(
      (line): line is Extract<ReceiptLine, { kind: 'text' }> => line.kind === 'text',
    );

    expect(textLines.some((line) => line.text.includes(UNPRINTABLE))).toBe(true);
    for (const line of textLines) {
      expect([...line.text].length, line.text).toBeLessThanOrEqual(MAX_WIDTH[line.size]);
    }
  });

  it('prints no placeholder when a value is missing or empty from the start', () => {
    const order = orderWith(deliveryNow, {
      positions: [{ ...pizzaSalami, note: null }, tiramisu],
      customer: {
        contact_name: null,
        contact_phone: '+49 30 23125 001',
        note: null,
        address: TEST_ADDRESS,
      },
    });

    expect(text(order, 'station').some((line) => line.includes(UNPRINTABLE))).toBe(false);
  });

  it('prints no placeholder when only part of a note is unprintable', () => {
    const order = orderWith(deliveryNow, {
      customer: {
        contact_name: 'Max 🙂 Mustermann',
        contact_phone: '+49 30 23125 001',
        note: 'Bitte klingeln\n🔔',
        address: TEST_ADDRESS,
      },
    });
    const rendered = text(order, 'station');

    expect(rendered).toContain('.B. Max Mustermann');
    expect(rendered).toContain('... Notiz: Bitte klingeln');
    expect(rendered.some((line) => line.includes(UNPRINTABLE))).toBe(false);
  });
});

// Angebot an der Position (ADR 0065 Punkt 4): eine Zeile unter der Position nennt den eingefrorenen Angebotsnamen und
// den Kartenpreis mit „je“, weil rechts bei mehreren Stueck der Zeilenbetrag steht. Der Betrag rechts bleibt
// der Zeilenbetrag zum Angebotspreis; die Rechnung aendert sich nicht.
describe('renderReceipt: offer on a position', () => {
  const MAX_WIDTH = { normal: 48, tall: 48, wide_tall: 24 } as const;
  const PIZZA_DAY = {
    offer_id: '00000000-0000-4000-8000-0000000000a1',
    name: 'Pizzatag',
    list_price_cents: 1250,
  };

  function withOffer(name: string) {
    return orderWith(deliveryNow, {
      positions: [{ ...pizzaSalami, offer: { ...PIZZA_DAY, name } }, tiramisu],
    });
  }

  it('names the offer and the menu price under the position, amount unchanged', () => {
    const expected = [
      'HB. 2x Pizza Salami, groß                    23,00 €',
      '...      Angebot Pizzatag (Karte je 12,50 €)',
      '...      Teig: dünn',
    ];

    expect(blockStartingWith(text(withOffer('Pizzatag'), 'station'), expected)).toEqual(expected);
  });

  it('adds exactly the one offer line and leaves every other line as on the receipt without the offer', () => {
    const rendered = text(withOffer('Pizzatag'), 'station');
    const plain = text(deliveryNow, 'station');

    expect(rendered.filter((line) => line.includes('Angebot'))).toHaveLength(1);
    expect(rendered.filter((line) => !line.includes('Angebot'))).toEqual(plain);
  });

  it('wraps a long offer name within the line width, under the text after "Angebot"', () => {
    const order = withOffer('Großer Familien-Pizzatag mit allen Pizzen der Karte zum halben Preis');
    const expected = [
      '...      Angebot Großer Familien-Pizzatag mit allen',
      '...              Pizzen der Karte zum halben Preis',
      '...              (Karte je 12,50 €)',
      '...      Teig: dünn',
    ];

    expect(blockStartingWith(text(order, 'station'), expected)).toEqual(expected);
    for (const line of lines(order, 'station')) {
      if (line.kind === 'text') {
        expect(line.text.length, line.text).toBeLessThanOrEqual(MAX_WIDTH[line.size]);
      }
    }
  });

  it('prints the placeholder for an offer name of emojis only', () => {
    // Genau 48 Zeichen: passt noch in eine Zeile.
    const expected = ['...      Angebot (nicht druckbar) (Karte je 12,50 €)'];

    expect(blockStartingWith(text(withOffer('🍕🍕'), 'station'), expected)).toEqual(expected);
  });

  it('never breaks inside the menu price: if the line does not fit, the price stands on its own line', () => {
    const expected = [
      '...      Angebot Pizzatag am Wochenanfang',
      '...              (Karte je 12,50 €)',
      '...      Teig: dünn',
    ];

    expect(
      blockStartingWith(text(withOffer('Pizzatag am Wochenanfang'), 'station'), expected),
    ).toEqual(expected);
  });

  it('names the offer on both copies of a delivery', () => {
    const offerLine = '...      Angebot Pizzatag (Karte je 12,50 €)';

    expect(text(withOffer('Pizzatag'), 'station')).toContain(offerLine);
    expect(text(withOffer('Pizzatag'), 'fahrer_kunde')).toContain(offerLine);
  });
});

// Nachdruck (FA-06 4d): derselbe Bon aus dem heutigen Stand der Bestellung, im Kopf deutlich als „NACHDRUCK“
// gekennzeichnet, damit die Kueche nicht doppelt kocht. Gilt fuer jedes Exemplar einzeln. Unter dem Balken steht, wann
// nachgedruckt und wann das Exemplar zuerst gedruckt wurde (Bon-Muster Nr. 8), in der Zeitzone des Restaurants.
describe('renderReceipt: reprint', () => {
  // Weiss auf schwarz ueber die volle doppelte Breite, wie der Balken der Vorbestellung.
  const REPRINT_BAR = `WBI${' '.repeat(15)}N A C H D R U C K`;
  // 20:05 und 19:43 in Berlin, am Abend der erfundenen Lieferung.
  const REPRINTED_AT = '2026-11-11T19:05:00.000Z';
  const FIRST_PRINTED_AT = '2026-11-11T18:43:00.000Z';
  const TIMES = { reprinted_at: REPRINTED_AT, first_printed_at: FIRST_PRINTED_AT };
  // Mittig in normaler Schrift, 48 Zeichen breit.
  const TIME_LINE = `...${' '.repeat(8)}Nachdruck 20:05 · Erstdruck 19:43`;

  function reprintText(
    order: OrderDetail,
    copy: ReceiptCopy,
    reprint: ReprintTimes = TIMES,
    profile: TenantProfile = restaurant,
  ) {
    return receiptToText(
      renderReceipt({ order, restaurant: profile, bon_type: 'reprint', reprint, copy }),
    );
  }

  const everyCopy: readonly [string, OrderDetail, ReceiptCopy][] = [
    ['delivery, station copy', deliveryNow, 'station'],
    ['delivery, driver/customer copy', deliveryNow, 'fahrer_kunde'],
    ['pickup preorder, single copy', pickupPreorder, 'single'],
    ['takeaway without time, single copy', takeawayWithoutTime, 'single'],
  ];

  it.each(everyCopy)(
    'adds exactly the "NACHDRUCK" bar and the time line and otherwise prints the initial receipt (%s)',
    (_label, order, copy) => {
      const reprint = reprintText(order, copy);

      expect(reprint.filter((line) => line === REPRINT_BAR)).toHaveLength(1);
      expect(reprint.filter((line) => line === TIME_LINE)).toHaveLength(1);
      expect(reprint.filter((line) => line !== REPRINT_BAR && line !== TIME_LINE)).toEqual(
        text(order, copy),
      );
    },
  );

  it.each(everyCopy)(
    'prints neither "NACHDRUCK" nor a time of reprint or first print on the initial receipt (%s)',
    (_label, order, copy) => {
      const squeezed = text(order, copy).map((line) => line.replaceAll(' ', '').toUpperCase());

      expect(squeezed.some((line) => line.includes('NACHDRUCK'))).toBe(false);
      expect(squeezed.some((line) => line.includes('ERSTDRUCK'))).toBe(false);
    },
  );

  it('places the bar in the head, below the order type and the copy line, and the times right below the bar', () => {
    const expected = [
      'WB.               L I E F E R U N G',
      '...         Exemplar Fahrer/Kunde · 2 von 2',
      REPRINT_BAR,
      TIME_LINE,
      'WB. F ü r                         2 0 : 2 7   U h r',
    ];

    expect(blockStartingWith(reprintText(deliveryNow, 'fahrer_kunde'), expected)).toEqual(expected);
  });

  it('keeps the preorder bar below the reprint bar and its time line', () => {
    const expected = [
      'WB.                 A B H O L U N G',
      REPRINT_BAR,
      TIME_LINE,
      'WBI           V O R B E S T E L L U N G',
      'WB. F ü r                         1 9 : 0 0   U h r',
    ];

    expect(blockStartingWith(reprintText(pickupPreorder, 'single'), expected)).toEqual(expected);
  });

  it('names only the time of the reprint when no first print of the copy was confirmed', () => {
    const expected = [
      REPRINT_BAR,
      `...${' '.repeat(17)}Nachdruck 20:05`,
      'WB. O h n e   Z e i t a n g a b e',
    ];

    const reprint = reprintText(takeawayWithoutTime, 'single', {
      reprinted_at: REPRINTED_AT,
      first_printed_at: null,
    });

    expect(blockStartingWith(reprint, expected)).toEqual(expected);
    expect(reprint.some((line) => line.includes('Erstdruck'))).toBe(false);
  });

  it('shows both times in the time zone of the restaurant', () => {
    const london = restaurantWith({ timezone: 'Europe/London' });

    const reprint = reprintText(deliveryNow, 'station', TIMES, london);

    expect(reprint).toContain(`...${' '.repeat(8)}Nachdruck 19:05 · Erstdruck 18:43`);
    expect(reprint).not.toContain(TIME_LINE);
  });

  it('prints the time line in plain normal type', () => {
    const lines = renderReceipt({
      order: takeawayWithoutTime,
      restaurant,
      bon_type: 'reprint',
      reprint: TIMES,
      copy: 'single',
    });

    expect(lines).toContainEqual({
      kind: 'text',
      text: `${' '.repeat(7)}Nachdruck 20:05 · Erstdruck 19:43`,
      size: 'normal',
      bold: false,
      invert: false,
    });
  });

  it('prints the reprint bar white on black across the full double width', () => {
    const bars = renderReceipt({
      order: takeawayWithoutTime,
      restaurant,
      bon_type: 'reprint',
      reprint: TIMES,
      copy: 'single',
    }).filter(
      (line): line is Extract<ReceiptLine, { kind: 'text' }> => line.kind === 'text' && line.invert,
    );

    expect(bars).toEqual([
      {
        kind: 'text',
        text: '       NACHDRUCK        ',
        size: 'wide_tall',
        bold: true,
        invert: true,
      },
    ]);
  });
});
