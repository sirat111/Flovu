import { describe, expect, it } from 'vitest';
// AP-034, Schritt 2b: Aufbereitungswerkzeug OSM → CSV (unter tools/, getrennt vom Server). Die REINE,
// DB- und netzfreie Umwandlung lebt im Werkzeug selbst (`tools/osm-streets/src`, OSM-Tag-Wissen gehoert
// nicht in den Kern); das unit-Projekt nimmt `tools/osm-streets/**/*.test.ts` mit. Das duenne CLI
// (Overpass holen, Wiederholung bei 5xx, Node-fetch, CSV schreiben) ruft nur diese Funktion.
//
// Vertrag fuer die Bau-Phase (aus `tools/osm-streets/src/overpass-to-rows.ts`):
//   overpassElementsToStreetRows(
//     elements: readonly { type: string; tags?: Record<string, string> }[],
//     postalCode: string,
//   ): readonly { street: string; city: string | null; district: string | null; postal_code: string }[]
//
// Erwartung (AP-033 „Weg A ∪ B"):
//   - Weg A: benannte Ways mit ADRESS-TAUGLICHER highway-Art (residential, living_street, …) → Strasse.
//   - Weg B: Adress-Elemente mit addr:street (+ addr:postcode) → Strasse, Ort aus addr:city,
//     Ortsteil aus addr:suburb WO VORHANDEN (sonst null).
//   - footway / track / service / platform werden NICHT als Strasse aufgenommen.
//   - Vereinigung ohne Dubletten: dieselbe Strasse aus A und B wird EINE Zeile, mit Ort/Ortsteil aus B.
//   - Alle Zeilen tragen die abgefragte PLZ.
// Oeffentliche, erfundene Beispieldaten — keine Personendaten, keine Hausnummern.
import { overpassElementsToStreetRows } from '../src/overpass-to-rows.js';

const PLZ = '10115';

describe('overpassElementsToStreetRows (Weg A ∪ B, tools/osm-streets)', () => {
  const elements = [
    // Weg A: adress-taugliche Strassen (haben nur name + highway, keinen Ort).
    { type: 'way', tags: { name: 'Hauptstraße', highway: 'residential' } },
    { type: 'way', tags: { name: 'Nebenallee (erfunden)', highway: 'living_street' } },
    // Nicht adress-taugliche Arten: muessen draussen bleiben.
    { type: 'way', tags: { name: 'Trampelpfad (erfunden)', highway: 'footway' } },
    { type: 'way', tags: { name: 'Feldweg (erfunden)', highway: 'track' } },
    { type: 'way', tags: { name: 'Zufahrt (erfunden)', highway: 'service' } },
    { type: 'way', tags: { name: 'Bahnsteig (erfunden)', highway: 'platform' } },
    // Weg B: Adresse zu „Hauptstraße" (Ort + Ortsteil) — vereinigt mit der A-Zeile, keine Dublette.
    {
      type: 'node',
      tags: {
        'addr:street': 'Hauptstraße',
        'addr:postcode': PLZ,
        'addr:city': 'Berlin-Mitte (erfunden)',
        'addr:suburb': 'Spandauer Vorstadt (erfunden)',
      },
    },
    // Weg B ohne addr:suburb → Ortsteil bleibt null.
    {
      type: 'node',
      tags: {
        'addr:street': 'Gartenweg (erfunden)',
        'addr:postcode': PLZ,
        'addr:city': 'Berlin-Mitte (erfunden)',
      },
    },
  ];

  const rows = overpassElementsToStreetRows(elements, PLZ);
  const names = rows.map((r) => r.street);

  it('includes address-worthy A streets and B streets', () => {
    expect(names).toContain('Hauptstraße');
    expect(names).toContain('Nebenallee (erfunden)');
    expect(names).toContain('Gartenweg (erfunden)');
  });

  it('drops footway / track / service / platform names', () => {
    for (const excluded of [
      'Trampelpfad (erfunden)',
      'Feldweg (erfunden)',
      'Zufahrt (erfunden)',
      'Bahnsteig (erfunden)',
    ]) {
      expect(names).not.toContain(excluded);
    }
  });

  it('unites A and B without duplicates (one Hauptstraße, three rows total)', () => {
    expect(names.filter((n) => n === 'Hauptstraße')).toHaveLength(1);
    expect(rows).toHaveLength(3);
  });

  it('takes Ort from addr:city and Ortsteil from addr:suburb where present', () => {
    const haupt = rows.find((r) => r.street === 'Hauptstraße');
    expect(haupt?.city).toBe('Berlin-Mitte (erfunden)');
    expect(haupt?.district).toBe('Spandauer Vorstadt (erfunden)');
    const garten = rows.find((r) => r.street === 'Gartenweg (erfunden)');
    expect(garten?.district).toBeNull();
  });

  it('stamps every row with the queried postal code', () => {
    for (const r of rows) {
      expect(r.postal_code).toBe(PLZ);
    }
  });
});
