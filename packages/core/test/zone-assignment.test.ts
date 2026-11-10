import { describe, expect, it } from 'vitest';
// Reine, DB-freie Zuordnung Adresse → Lieferzone (FA-17, ADR 0053).
// `resolveDeliveryZone(address, zones)` bestimmt die Zone DETERMINISTISCH ueber die PLZ und den Namen der
// Zone — nie per Geocoder, nie geraten. Eine Zone ist ein benannter Ortsteil mit genau einer PLZ.
//
// Vertrag (festgeschrieben durch diese Tests):
//  - `address` traegt `postal_code` und optional `city_district` (der Adress-Ortsteil).
//  - `zones` ist eine Liste `{ zone_id, name, postal_code }`; `postal_code` null = Zone ohne PLZ (Pflege-Hinweis),
//    sie trifft nie.
//  - Kandidaten: Zonen mit gleicher NORMALISIERTER PLZ (Leerzeichen entfernt). Keine → `none`.
//  - Adress-Ortsteil gleich dem Zonennamen (NFC, trim, Kleinschreibung) → diese Zone.
//  - Sonst genau ein Kandidat → diese Zone; sie gilt fuer die ganze PLZ.
//  - Sonst `ambiguous` (nichts raten).
import { resolveDeliveryZone } from '@fluvo/core';

const ZONE_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const ZONE_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const ZONE_C = 'cccccccc-0000-4000-8000-000000000003';

const NORTH = { zone_id: ZONE_A, name: 'Neudorf/Nord (erfunden)', postal_code: '99901' };
const SOUTH = { zone_id: ZONE_B, name: 'Neudorf/Süd (erfunden)', postal_code: '99901' };
const ALONE = { zone_id: ZONE_C, name: 'Altdorf (erfunden)', postal_code: '99902' };

describe('resolveDeliveryZone (pure, deterministic postal code and zone name)', () => {
  it('lets the only zone of a postal code cover the whole postal code, whatever the district', () => {
    const zones = [NORTH, SOUTH, ALONE];
    expect(resolveDeliveryZone({ postal_code: '99902' }, zones)).toEqual({
      kind: 'zone',
      zone_id: ZONE_C,
    });
    expect(
      resolveDeliveryZone({ postal_code: '99902', city_district: 'Irgendwo (erfunden)' }, zones),
    ).toEqual({ kind: 'zone', zone_id: ZONE_C });
    expect(resolveDeliveryZone({ postal_code: '99902', city_district: null }, zones)).toEqual({
      kind: 'zone',
      zone_id: ZONE_C,
    });
  });

  it('picks the zone whose name equals the district when zones share a postal code', () => {
    const zones = [NORTH, SOUTH, ALONE];
    expect(
      resolveDeliveryZone({ postal_code: '99901', city_district: 'Neudorf/Süd (erfunden)' }, zones),
    ).toEqual({ kind: 'zone', zone_id: ZONE_B });
  });

  it('is ambiguous when zones share a postal code and the district names none of them', () => {
    const zones = [NORTH, SOUTH];
    expect(resolveDeliveryZone({ postal_code: '99901' }, zones)).toEqual({ kind: 'ambiguous' });
    expect(
      resolveDeliveryZone({ postal_code: '99901', city_district: 'Neudorf (erfunden)' }, zones),
    ).toEqual({ kind: 'ambiguous' });
  });

  it('returns none when no zone has the postal code', () => {
    expect(
      resolveDeliveryZone({ postal_code: '99999', city_district: NORTH.name }, [NORTH, ALONE]),
    ).toEqual({ kind: 'none' });
  });

  it('never matches a zone without a postal code, not even by its name', () => {
    const noPostal = { zone_id: ZONE_A, name: 'Ohne PLZ (erfunden)', postal_code: null };
    expect(
      resolveDeliveryZone({ postal_code: '99901', city_district: 'Ohne PLZ (erfunden)' }, [
        noPostal,
      ]),
    ).toEqual({ kind: 'none' });
    // Sie zaehlt auch nicht als zweiter Kandidat: die andere Zone gilt fuer die ganze PLZ.
    expect(resolveDeliveryZone({ postal_code: '99902' }, [noPostal, ALONE])).toEqual({
      kind: 'zone',
      zone_id: ZONE_C,
    });
  });

  it('normalises postal code (spaces) and name (trim + case) on both sides', () => {
    expect(
      resolveDeliveryZone(
        { postal_code: ' 999 01 ', city_district: '  neudorf/NORD (Erfunden) ' },
        [NORTH, { ...SOUTH, postal_code: '999 01' }],
      ),
    ).toEqual({ kind: 'zone', zone_id: ZONE_A });
  });

  // NFC-Normalisierung: derselbe Name einmal mit VORKOMPONIERTEM ü (U+00FC) an der Zone und einmal als u +
  // KOMBINIERENDES Trema (U+0075 U+0308) in der Adresse. Visuell identisch, als Bytes verschieden.
  it('normalises Unicode (NFC) on both sides: precomposed ü matches combining diacritic', () => {
    const decomposed = 'Neudorf/Su\u0308d (erfunden)';
    expect(decomposed).not.toBe(SOUTH.name);
    expect(
      resolveDeliveryZone({ postal_code: '99901', city_district: decomposed }, [NORTH, SOUTH]),
    ).toEqual({ kind: 'zone', zone_id: ZONE_B });
  });

  it('is ambiguous when two zones of the same postal code carry the same normalised name', () => {
    // Der Unique-Index vergleicht ohne NFC; zwei Namen, die erst nach NFC gleich sind, kommen an ihm vorbei. Eine
    // solche Fehlpflege wird nicht geraten.
    const twin = { ...SOUTH, name: SOUTH.name.normalize('NFD') };
    const north = { ...NORTH, name: SOUTH.name };
    expect(
      resolveDeliveryZone({ postal_code: '99901', city_district: SOUTH.name }, [north, twin]),
    ).toEqual({ kind: 'ambiguous' });
  });
});
