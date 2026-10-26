import {
  placeDisplayNames,
  placeForStreet,
  resolveDeliveryZone,
  type PlaceArea,
} from '@fluvo/core';
import { describe, expect, it } from 'vitest';

// Orte des Liefergebiets für die Annahme: die Anzeigenamen werden abgeleitet (keine eigene Spalte)
// und ein Straßenvorschlag bekommt den Ort, zu dem er eindeutig gehört. Beides vergleicht PLZ und
// Ortsteil wie die Zonen-Zuordnung (NFC, Groß/klein, Leerzeichen). Rein, ohne DB.

const id = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;
const ZONE_A = id(901);
const ZONE_B = id(902);

function area(
  n: number,
  postal_code: string,
  district: string | null,
  zone_id = ZONE_A,
): PlaceArea {
  return { place_id: id(n), zone_id, postal_code, district };
}

function namesOf(areas: readonly PlaceArea[], towns: Record<string, readonly string[]> = {}) {
  const names = placeDisplayNames(areas, (postal) => towns[postal] ?? []);
  return areas.map((a) => names.get(a.place_id));
}

describe('placeDisplayNames', () => {
  it('uses the district of an area', () => {
    expect(namesOf([area(1, '99901', 'Mitte (erfunden)')])).toEqual(['Mitte (erfunden)']);
  });

  it('adds the postal code when the same district stands in two postal codes', () => {
    // Andere Schreibweise desselben Ortsteils (Groß/klein, Leerzeichen am Rand).
    expect(
      namesOf([area(1, '99901', 'Mitte (erfunden)'), area(2, '99902', ' mitte (ERFUNDEN) ')]),
    ).toEqual(['Mitte (erfunden) (99901)', 'mitte (ERFUNDEN) (99902)']);
  });

  it('treats composed and decomposed umlauts as the same district', () => {
    expect(
      namesOf([area(1, '99901', 'Süd (erfunden)'), area(2, '99902', 'Süd (erfunden)')]),
    ).toEqual(['Süd (erfunden) (99901)', 'Süd (erfunden) (99902)']);
  });

  it('names an area of a whole postal code after its only town in the street list', () => {
    // Gleicher Ort in verschiedenen Schreibweisen zählt als ein Ort.
    const towns = {
      '99901': ['Testdorf (erfunden)', 'TESTDORF (erfunden)', ' Testdorf (erfunden)'],
    };
    expect(namesOf([area(1, '99901', null)], towns)).toEqual(['Testdorf (erfunden)']);
  });

  it('falls back to the postal code when the street list knows several towns or none', () => {
    const towns = { '99901': ['Testdorf (erfunden)', 'Nachbarort (erfunden)'] };
    expect(namesOf([area(1, '99901', null), area(2, '99902', null)], towns)).toEqual([
      'PLZ 99901',
      'PLZ 99902',
    ]);
  });

  it('adds the postal code to two whole postal codes of the same town', () => {
    const towns = { '99901': ['Teststadt (erfunden)'], '99902': ['Teststadt (erfunden)'] };
    expect(namesOf([area(1, '99901', null), area(2, '99902', null)], towns)).toEqual([
      'Teststadt (erfunden) (99901)',
      'Teststadt (erfunden) (99902)',
    ]);
  });

  it('adds the postal code when a town has the name of a district elsewhere', () => {
    const towns = { '99901': ['Altstadt (erfunden)'] };
    expect(
      namesOf([area(1, '99901', null), area(2, '99902', 'Altstadt (erfunden)')], towns),
    ).toEqual(['Altstadt (erfunden) (99901)', 'Altstadt (erfunden) (99902)']);
  });

  it('keeps names apart when a town and a district of the same postal code share a name', () => {
    const towns = { '99901': ['Mitte (erfunden)'] };
    expect(namesOf([area(1, '99901', null), area(2, '99901', 'Mitte (erfunden)')], towns)).toEqual([
      'PLZ 99901',
      'Mitte (erfunden) (99901)',
    ]);
  });

  it('always gives every area its own name', () => {
    // Auch Groß/klein- und Unicode-Varianten desselben Ortsteils; wie die Ortsliste wird je PLZ und
    // normalisiertem Ortsteil nur ein Gebiet angeboten.
    const districts = [
      null,
      'Mitte (erfunden)',
      'mitte (erfunden)',
      'Nord (erfunden)',
      'S\u00fcd (erfunden)',
      'Su\u0308d (erfunden)',
    ];
    const postals = ['99901', '99902', '99903'];
    const towns = {
      '99901': ['Mitte (erfunden)'],
      '99902': ['Nord (erfunden)', 'NORD (erfunden)'],
      '99903': ['Mitte (erfunden)', 'S\u00fcd (erfunden)'],
    };
    const key = (postal: string, district: string | null) =>
      `${postal}:${(district ?? '').normalize('NFC').trim().toLocaleLowerCase('de-DE')}`;
    let tried = 0;
    for (let mask = 1; mask < 1 << (postals.length * districts.length); mask += 37) {
      const areas: PlaceArea[] = [];
      const seen = new Set<string>();
      let n = 0;
      for (const postal of postals) {
        for (const district of districts) {
          n += 1;
          if ((mask & (1 << (n - 1))) === 0) continue;
          if (seen.has(key(postal, district))) continue;
          seen.add(key(postal, district));
          areas.push(area(n, postal, district));
        }
      }
      tried += 1;
      const names = namesOf(areas, towns).map((x) =>
        x?.normalize('NFC').trim().toLocaleLowerCase('de-DE'),
      );
      expect(new Set(names).size, JSON.stringify(areas)).toBe(areas.length);
    }
    expect(tried).toBeGreaterThan(5000);
  });
});

describe('placeForStreet', () => {
  const north = area(1, '99901', 'Nord (erfunden)');
  const south = area(2, '99901', 'Süd (erfunden)');
  const wholePostal = area(3, '99902', null, ZONE_B);
  const districtInWhole = area(4, '99902', 'Altstadt (erfunden)');
  const areas = [north, south, wholePostal, districtInWhole];

  it('finds the area of the street district, in any spelling', () => {
    expect(placeForStreet({ postal_code: '99901', district: 'Nord (erfunden)' }, areas)).toBe(
      north.place_id,
    );
    expect(placeForStreet({ postal_code: '999 01', district: ' NORD (erfunden)' }, areas)).toBe(
      north.place_id,
    );
    expect(placeForStreet({ postal_code: '99901', district: 'Süd (erfunden)' }, areas)).toBe(
      south.place_id,
    );
  });

  it('lets a street without a district hit the area of the whole postal code', () => {
    expect(placeForStreet({ postal_code: '99902', district: null }, areas)).toBe(
      wholePostal.place_id,
    );
    // Ein unbekannter Ortsteil fällt wie bei der Zuordnung auf das PLZ-Gebiet zurück.
    expect(placeForStreet({ postal_code: '99902', district: 'Neubau (erfunden)' }, areas)).toBe(
      wholePostal.place_id,
    );
    // Der genauere Ortsteil schlägt das PLZ-Gebiet.
    expect(placeForStreet({ postal_code: '99902', district: 'Altstadt (erfunden)' }, areas)).toBe(
      districtInWhole.place_id,
    );
  });

  it('gives no place when nothing or more than one zone fits', () => {
    // Nur Ortsteil-Gebiete in dieser PLZ, die Straße nennt keinen Ortsteil.
    expect(placeForStreet({ postal_code: '99901', district: null }, areas)).toBeNull();
    expect(placeForStreet({ postal_code: '99999', district: null }, areas)).toBeNull();
    // Fehlpflege: derselbe Ortsteil in zwei Zonen (nur in der Unicode-Form verschieden).
    const twice = [
      area(5, '99903', 'Mitte (erfunden)'),
      area(6, '99903', 'Mitte (erfunden)'.normalize('NFD'), ZONE_B),
    ];
    expect(
      placeForStreet({ postal_code: '99903', district: 'Mitte (erfunden)' }, twice),
    ).toBeNull();
  });

  it('prefers the first offered area when the zone holds the same area twice', () => {
    // Das erste Gebiet verletzt seine Form und wird nicht angeboten, das zweite schon.
    const broken = area(7, '99904', 'Mitte (erfunden)');
    const offered = area(8, '99904', 'Mitte (erfunden)'.normalize('NFD'));
    const street = { postal_code: '99904', district: 'Mitte (erfunden)' };
    expect(placeForStreet(street, [broken, offered], (id) => id === offered.place_id)).toBe(
      offered.place_id,
    );
    expect(placeForStreet(street, [broken, offered], () => false)).toBeNull();
  });

  it('only gives a place whose zone is the zone of the address', () => {
    // Erzeugte Gebiete und Straßen in vielen Schreibweisen; wo ein Ort kommt, stimmt die Zone. Die
    // Indizes je Gebiet sind unabhängig voneinander (fester Zufallsgenerator).
    const postals = ['99901', '999 01', '99902'];
    const districts = [null, '', '  ', 'Mitte (erfunden)', ' MITTE (erfunden)', 'Nord (erfunden)'];
    const zones = [ZONE_A, ZONE_B];
    let state = 20261026;
    const next = (bound: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      // Die oberen Bits: die unteren eines solchen Generators wiederholen sich schnell.
      return Math.floor(state / 65536) % bound;
    };
    let checked = 0;
    const shapes = new Set<string>();
    for (let round = 0; round < 400; round += 1) {
      const generated: PlaceArea[] = [];
      const count = 1 + next(4);
      for (let i = 0; i < count; i += 1) {
        generated.push(
          area(
            round * 10 + i,
            postals[next(postals.length)] ?? '99901',
            districts[next(districts.length)] ?? null,
            zones[next(zones.length)],
          ),
        );
      }
      shapes.add(JSON.stringify(generated.map((g) => [g.postal_code, g.district, g.zone_id])));
      for (const postal of postals) {
        for (const district of districts) {
          const place = placeForStreet({ postal_code: postal, district }, generated);
          if (place === null) continue;
          checked += 1;
          const zone = generated.find((a) => a.place_id === place)?.zone_id;
          expect(
            resolveDeliveryZone(
              { postal_code: postal, ...(district === null ? {} : { city_district: district }) },
              generated,
            ),
          ).toEqual({ kind: 'zone', zone_id: zone });
        }
      }
    }
    expect(shapes.size).toBeGreaterThan(200);
    expect(checked).toBeGreaterThan(100);
  });
});
