import { describe, expect, it } from 'vitest';
// Nachbesserung S2 (AP-034, Pruefrunde 1): Das neutrale CSV-Format hat genau EINE Definition
// (Schreiber im OSM-Werkzeug, Leser im Import). Roundtrip mit Anfuehrungszeichen, eingebetteten
// Kommas und "" — erfundene Namen, keine Personendaten.
import { parseStreetCsv, streetRowsToCsv, type StreetRow } from '@fluvo/schemas';

describe('street CSV format (writer ↔ reader roundtrip)', () => {
  const rows: StreetRow[] = [
    {
      street: 'Hauptstraße',
      city: 'Berlin-Mitte (erfunden)',
      district: null,
      postal_code: '10115',
    },
    {
      street: 'Am Markt, Nord (erfunden)',
      city: 'Ort, Teil (erfunden)',
      district: null,
      postal_code: '74405',
    },
    {
      street: 'Platz "Alte Mühle" (erfunden)',
      city: null,
      district: 'Viertel ""X"" (erfunden)',
      postal_code: '17166',
    },
    {
      street: '"Zitat" am Anfang (erfunden)',
      city: 'Dorf (erfunden)',
      district: 'Ortsteil (erfunden)',
      postal_code: '99901',
    },
  ];

  it('reads back exactly what the writer wrote', () => {
    expect(parseStreetCsv(streetRowsToCsv(rows))).toEqual(rows);
  });

  it('writes the fixed header first', () => {
    expect(streetRowsToCsv(rows).split('\n')[0]).toBe('street,city,district,postal_code');
  });

  it('rejects an unterminated quote with the line number only', () => {
    const csv = [
      'street,city,district,postal_code',
      '"Offen (erfunden),Ort (erfunden),,10115',
    ].join('\n');
    expect(() => parseStreetCsv(csv)).toThrow(/Zeile 2/);
    expect(() => parseStreetCsv(csv)).not.toThrow(/Offen/);
  });
});
