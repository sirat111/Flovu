import { describe, expect, it } from 'vitest';
import { formatListAddress } from './format';

// Adresszeile der Liste, auch wenn Straße oder Hausnummer noch fehlen (Q62): Sie zeigt, was da ist, und
// nie das Wort „null“. Daran hängen die Spalten der Übersicht, die Tabelle „Heute“ und die Jetzt-Leiste.
// Erfundene Testdaten.

const STREET = 'Linienweg (erfunden)';
const HOUSE = '7a';
const DISTRICT = 'Altdorf (erfunden)';

describe('formatListAddress: vollständige Adresse', () => {
  it('nennt Straße, Hausnummer und Ortsteil wie bisher', () => {
    expect(
      formatListAddress({ street: STREET, house_number: HOUSE, city_district: DISTRICT }),
    ).toBe(`${STREET} ${HOUSE}, ${DISTRICT}`);
  });

  it('lässt den Ortsteil weg, wenn es keinen gibt', () => {
    expect(formatListAddress({ street: STREET, house_number: HOUSE, city_district: null })).toBe(
      `${STREET} ${HOUSE}`,
    );
  });
});

describe('formatListAddress: Adresse mit Lücke', () => {
  it.each([
    {
      title: 'ohne Straße und Hausnummer nur den Ortsteil',
      address: { street: null, house_number: null, city_district: DISTRICT },
      expected: DISTRICT,
    },
    {
      title: 'nur die Straße und den Ortsteil',
      address: { street: STREET, house_number: null, city_district: DISTRICT },
      expected: `${STREET}, ${DISTRICT}`,
    },
    {
      title: 'nur die Straße',
      address: { street: STREET, house_number: null, city_district: null },
      expected: STREET,
    },
    {
      title: 'nur die Hausnummer und den Ortsteil',
      address: { street: null, house_number: HOUSE, city_district: DISTRICT },
      expected: `${HOUSE}, ${DISTRICT}`,
    },
    {
      title: 'nur die Hausnummer',
      address: { street: null, house_number: HOUSE, city_district: null },
      expected: HOUSE,
    },
  ])('nennt $title', ({ address, expected }) => {
    expect(formatListAddress(address)).toBe(expected);
  });

  it('sagt ganz ohne Straße, Hausnummer und Ortsteil „ohne Adresse“', () => {
    expect(formatListAddress({ street: null, house_number: null, city_district: null })).toBe(
      'ohne Adresse',
    );
  });
});
