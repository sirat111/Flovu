import { describe, expect, it } from 'vitest';
// Reine, DB-freie Zuordnung Adresse → Lieferzone (AP-020, Plan B3; FA-17 Runde 60, T10/T11/T11b).
// `resolveDeliveryZone(address, areas)` bestimmt die Zone DETERMINISTISCH ueber die PLZ-/Ortsteil-
// Liste (`delivery_zone_areas`) — nie per Geocoder, nie geraten.
//
// Vertrag (festgeschrieben durch diese Tests):
//  - `address` traegt mindestens `postal_code` und optional `city_district` (der Adress-Ortsteil).
//  - `areas` ist eine Liste `{ zone_id, postal_code, district }` (`district` nullable = „nur PLZ").
//  - Ein Satz TRIFFT bei gleicher NORMALISIERTER PLZ (Leerzeichen entfernt) und (`district` leer ODER
//    `district` gleich dem Adress-Ortsteil, jeweils trim + Kleinschreibung).
//  - GENAUERE GEWINNT: ein Ortsteil-Treffer (Spezifitaet 1) schlaegt einen Nur-PLZ-Treffer (0).
//  - Bleiben auf der obersten Spezifitaet >= 2 verschiedene Zonen → `{ kind: 'ambiguous' }`
//    (nichts raten). Kein Treffer → `{ kind: 'none' }`. Genau eine Zone → `{ kind: 'zone', zone_id }`.
// Rot aus dem richtigen Grund, solange der Export fehlt (Phase 3).
import { resolveDeliveryZone } from '@fluvo/core';

const ZONE_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const ZONE_B = 'bbbbbbbb-0000-4000-8000-000000000002';

describe('resolveDeliveryZone (pure, deterministic PLZ/Ortsteil matching)', () => {
  it('matches exactly one zone by postal code and district', () => {
    const areas = [{ zone_id: ZONE_A, postal_code: '99901', district: 'Testviertel-Nord' }];
    const address = { postal_code: '99901', city_district: 'Testviertel-Nord' };
    expect(resolveDeliveryZone(address, areas)).toEqual({ kind: 'zone', zone_id: ZONE_A });
  });

  it('matches a postal-only area (null district) regardless of the address district', () => {
    const areas = [{ zone_id: ZONE_A, postal_code: '99901', district: null }];
    expect(
      resolveDeliveryZone({ postal_code: '99901', city_district: 'Irgendwo (erfunden)' }, areas),
    ).toEqual({ kind: 'zone', zone_id: ZONE_A });
    // Auch ohne Adress-Ortsteil greift der Nur-PLZ-Satz.
    expect(resolveDeliveryZone({ postal_code: '99901', city_district: null }, areas)).toEqual({
      kind: 'zone',
      zone_id: ZONE_A,
    });
  });

  it('returns none when no area matches the postal code', () => {
    const areas = [{ zone_id: ZONE_A, postal_code: '99901', district: null }];
    expect(
      resolveDeliveryZone({ postal_code: '99999', city_district: 'X (erfunden)' }, areas),
    ).toEqual({ kind: 'none' });
  });

  it('is ambiguous when two different zones match at the same specificity', () => {
    // Zwei Nur-PLZ-Saetze verschiedener Zonen fuer dieselbe PLZ → kein Vorrang, nichts raten.
    const areas = [
      { zone_id: ZONE_A, postal_code: '99901', district: null },
      { zone_id: ZONE_B, postal_code: '99901', district: null },
    ];
    expect(resolveDeliveryZone({ postal_code: '99901', city_district: null }, areas)).toEqual({
      kind: 'ambiguous',
    });
  });

  it('lets the more specific (district) match win over a postal-only match', () => {
    const areas = [
      { zone_id: ZONE_A, postal_code: '99901', district: null },
      { zone_id: ZONE_B, postal_code: '99901', district: 'Testviertel-Nord' },
    ];
    expect(
      resolveDeliveryZone({ postal_code: '99901', city_district: 'Testviertel-Nord' }, areas),
    ).toEqual({ kind: 'zone', zone_id: ZONE_B });
  });

  it('normalises postal code (spaces) and district (trim + case) on both sides', () => {
    const areas = [{ zone_id: ZONE_A, postal_code: '99901', district: 'Testviertel-Nord' }];
    expect(
      resolveDeliveryZone({ postal_code: ' 999 01 ', city_district: '  testVIERTEL-nord ' }, areas),
    ).toEqual({ kind: 'zone', zone_id: ZONE_A });
  });

  // Nachbesserung Phase 2: Umlaut-Ortsteil greift case-insensitiv — belegt vorhandenes Verhalten
  // (gruen). Vorkomponiertes ö (U+00F6) auf beiden Seiten, nur Gross-/Kleinschreibung weicht ab.
  it('matches an umlaut district case-insensitively (precomposed ö on both sides)', () => {
    const areas = [
      { zone_id: ZONE_A, postal_code: '99901', district: 'Testviertel-Hö (erfunden)' },
    ];
    expect(
      resolveDeliveryZone(
        { postal_code: '99901', city_district: 'testviertel-hö (erfunden)' },
        areas,
      ),
    ).toEqual({ kind: 'zone', zone_id: ZONE_A });
  });

  // Nachbesserung Phase 2 (ROT bis NFC-Normalisierung umgesetzt ist): derselbe Ortsteil, einmal mit
  // VORKOMPONIERTEM ü (U+00FC) im Gebietssatz und einmal als u + KOMBINIERENDES Trema (U+0075 U+0308)
  // in der Adresse. Visuell identisch, als Bytes verschieden — ohne beidseitige NFC-Normalisierung
  // treffen sie nicht aufeinander. Verlangt geaendertes Verhalten → muss zuerst rot sein.
  it('normalises Unicode (NFC) on both sides: precomposed ü matches combining diacritic', () => {
    const precomposed = 'Testviertel-Süd (erfunden)'; // „Süd" mit ü = U+00FC
    const decomposed = 'Testviertel-Süd (erfunden)'; // „Süd" mit u + U+0308 (combining diaeresis)
    expect(precomposed).not.toBe(decomposed); // Belegt: die Rohformen sind wirklich verschiedene Strings.
    const areas = [{ zone_id: ZONE_A, postal_code: '99901', district: precomposed }];
    expect(resolveDeliveryZone({ postal_code: '99901', city_district: decomposed }, areas)).toEqual(
      {
        kind: 'zone',
        zone_id: ZONE_A,
      },
    );
  });
});
