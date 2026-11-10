import { placeForStreet, resolveDeliveryZone, type ZoneCandidate } from '@fluvo/core';
import { describe, expect, it } from 'vitest';

// Der Ort eines Straßenvorschlags (ADR 0053): die Zone, zu der die Straße eindeutig gehört — dieselbe Regel wie die
// Zuordnung einer Adresse (NFC, Groß/klein, Leerzeichen). Teilen sich Zonen die PLZ, nur die Zone, deren Name dem
// Ortsteil der Straße gleicht. Rein, ohne DB.

const id = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;

function zone(n: number, name: string, postal_code: string | null): ZoneCandidate {
  return { zone_id: id(n), name, postal_code };
}

describe('placeForStreet', () => {
  const north = zone(1, 'Nord (erfunden)', '99901');
  const south = zone(2, 'Süd (erfunden)', '99901');
  const alone = zone(3, 'Altstadt (erfunden)', '99902');
  const zones = [north, south, alone];

  it('finds the zone named like the street district on a shared postal code, in any spelling', () => {
    expect(placeForStreet({ postal_code: '99901', district: 'Nord (erfunden)' }, zones)).toBe(
      north.zone_id,
    );
    expect(placeForStreet({ postal_code: '999 01', district: ' NORD (erfunden)' }, zones)).toBe(
      north.zone_id,
    );
    expect(placeForStreet({ postal_code: '99901', district: 'Süd (erfunden)' }, zones)).toBe(
      south.zone_id,
    );
  });

  it('lets the only zone of a postal code take every street there', () => {
    expect(placeForStreet({ postal_code: '99902', district: null }, zones)).toBe(alone.zone_id);
    expect(placeForStreet({ postal_code: '99902', district: 'Neubau (erfunden)' }, zones)).toBe(
      alone.zone_id,
    );
  });

  it('gives no place when nothing or more than one zone fits', () => {
    // Geteilte PLZ, die Straße nennt keinen oder einen fremden Ortsteil.
    expect(placeForStreet({ postal_code: '99901', district: null }, zones)).toBeNull();
    expect(
      placeForStreet({ postal_code: '99901', district: 'Neubau (erfunden)' }, zones),
    ).toBeNull();
    expect(placeForStreet({ postal_code: '99999', district: null }, zones)).toBeNull();
    // Fehlpflege: zwei Zonen derselben PLZ mit demselben Namen (nur in der Unicode-Form verschieden).
    const twice = [
      zone(5, 'Mitte (erfunden)', '99903'),
      zone(6, 'Mitte (erfunden)'.normalize('NFD'), '99903'),
    ];
    expect(
      placeForStreet({ postal_code: '99903', district: 'Mitte (erfunden)' }, twice),
    ).toBeNull();
  });

  it('gives no place for a zone that is not offered', () => {
    const street = { postal_code: '99902', district: null };
    expect(placeForStreet(street, zones, (placeId) => placeId !== alone.zone_id)).toBeNull();
  });

  it('never gives a zone without a postal code', () => {
    const legacy = zone(7, 'Altbestand (erfunden)', null);
    expect(
      placeForStreet({ postal_code: '99904', district: 'Altbestand (erfunden)' }, [legacy]),
    ).toBeNull();
  });

  it('only gives a place whose zone is the zone of the address', () => {
    // Erzeugte Zonen und Straßen in vielen Schreibweisen; wo ein Ort kommt, stimmt die Zone. Fester Zufallsgenerator.
    const postals = ['99901', '999 01', '99902'];
    const names = ['Mitte (erfunden)', ' MITTE (erfunden)', 'Nord (erfunden)', 'Süd (erfunden)'];
    const districts = [null, '', '  ', ...names];
    let state = 20261110;
    const next = (bound: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      // Die oberen Bits: die unteren eines solchen Generators wiederholen sich schnell.
      return Math.floor(state / 65536) % bound;
    };
    let checked = 0;
    const shapes = new Set<string>();
    for (let round = 0; round < 400; round += 1) {
      const generated: ZoneCandidate[] = [];
      const count = 1 + next(4);
      for (let i = 0; i < count; i += 1) {
        generated.push(
          zone(
            round * 10 + i,
            names[next(names.length)] ?? 'Mitte (erfunden)',
            postals[next(postals.length)] ?? '99901',
          ),
        );
      }
      shapes.add(JSON.stringify(generated.map((g) => [g.postal_code, g.name])));
      for (const postal of postals) {
        for (const district of districts) {
          const place = placeForStreet({ postal_code: postal, district }, generated);
          if (place === null) continue;
          checked += 1;
          expect(
            resolveDeliveryZone(
              { postal_code: postal, ...(district === null ? {} : { city_district: district }) },
              generated,
            ),
          ).toEqual({ kind: 'zone', zone_id: place });
        }
      }
    }
    expect(shapes.size).toBeGreaterThan(200);
    expect(checked).toBeGreaterThan(100);
  });
});
