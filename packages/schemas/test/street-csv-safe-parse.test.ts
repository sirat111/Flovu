import { describe, expect, it } from 'vitest';
import {
  MAX_STREET_CSV_BYTES,
  parseStreetCsv,
  safeParseStreetCsv,
  streetRowsToCsv,
  type StreetRow,
} from '@fluvo/schemas';

// Pruefung einer ganzen Strassen-CSV ohne Wurf (ADR 0029, Regel 10): Der Betreiber-Befehl braucht ALLE kaputten
// Zeilen auf einmal, je mit Zeilennummer und Feldname, damit er die Datei in einem Durchgang berichtigen kann. Werte
// stehen nie im Ergebnis: Eine falsch belegte Quelle koennte etwas anderes als Strassennamen enthalten. Erfundene
// Strassen, Orte und PLZ.

const HEADER = 'street,city,district,postal_code';
const MARKER = 'Teststraße Unsichtbar (erfunden)';

const ROWS: StreetRow[] = [
  {
    street: 'Teststraße (erfunden)',
    city: 'Testort (erfunden)',
    district: null,
    postal_code: '10115',
  },
  {
    street: 'Ringweg, Nord (erfunden)',
    city: null,
    district: 'Viertel "X" (erfunden)',
    postal_code: '10117',
  },
];

describe('safeParseStreetCsv', () => {
  it('returns the rows of a valid file, the same as parseStreetCsv', () => {
    const csv = streetRowsToCsv(ROWS);
    expect(safeParseStreetCsv(csv)).toEqual({ ok: true, rows: ROWS });
    expect(safeParseStreetCsv(csv)).toEqual({ ok: true, rows: parseStreetCsv(csv) });
  });

  it('accepts Windows line ends and a file without a final line break', () => {
    const csv = streetRowsToCsv(ROWS).trimEnd().replace(/\n/g, '\r\n');
    expect(safeParseStreetCsv(csv)).toEqual({ ok: true, rows: ROWS });
  });

  it('a file with only the header has no rows', () => {
    expect(safeParseStreetCsv(`${HEADER}\n`)).toEqual({ ok: true, rows: [] });
  });

  it('lists every broken row with its line number and field names, in file order', () => {
    const csv = [
      HEADER,
      `${MARKER},Testort (erfunden),,10115`,
      `${MARKER},Testort (erfunden),,`,
      `"${MARKER},Testort (erfunden),,10115`,
      `${MARKER},Testort (erfunden),,10115,zu viel`,
      `,Testort (erfunden),,ABCDE`,
      `Ringweg (erfunden),Testort (erfunden),,10117`,
    ].join('\n');

    expect(safeParseStreetCsv(csv)).toEqual({
      ok: false,
      errors: [
        { line: 3, problem: 'invalid_fields', fields: ['postal_code'] },
        { line: 4, problem: 'malformed' },
        { line: 5, problem: 'malformed' },
        { line: 6, problem: 'invalid_fields', fields: ['street', 'postal_code'] },
      ],
      errorCount: 4,
    });
  });

  it('never carries a value of the file in its result', () => {
    const csv = [
      HEADER,
      `${MARKER},Geheimort (erfunden),,`,
      `"${MARKER},Geheimort (erfunden),,10115`,
    ].join('\n');
    const text = JSON.stringify(safeParseStreetCsv(csv));
    expect(text).not.toContain('Teststraße');
    expect(text).not.toContain('Unsichtbar');
    expect(text).not.toContain('Geheimort');
  });

  it('reports a wrong header as line 1 and checks no further line', () => {
    const csv = ['strasse,ort,ortsteil,plz', `${MARKER},Testort (erfunden),,`].join('\n');
    expect(safeParseStreetCsv(csv)).toEqual({
      ok: false,
      errors: [{ line: 1, problem: 'header' }],
      errorCount: 1,
    });
  });

  it('reports an empty file as a missing header', () => {
    expect(safeParseStreetCsv('')).toEqual({
      ok: false,
      errors: [{ line: 1, problem: 'header' }],
      errorCount: 1,
    });
  });

  it('keeps at most 1000 broken rows, the first ones in file order, and counts all of them', () => {
    const csv = [
      HEADER,
      ...Array.from({ length: 1500 }, (_, i) => (i % 2 === 0 ? '' : `${MARKER},,,`)),
    ].join('\n');
    const result = safeParseStreetCsv(csv);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errorCount).toBe(1500);
    expect(result.errors).toHaveLength(1000);
    expect(result.errors[0]).toEqual({ line: 2, problem: 'malformed' });
    expect(result.errors[999]?.line).toBe(1001);
  });
});

describe('parseStreetCsv stays as it was', () => {
  it('throws at the first broken row with its line number and without values', () => {
    const csv = [HEADER, `${MARKER},Testort (erfunden),,`, `"${MARKER},,,10115`].join('\n');
    expect(() => parseStreetCsv(csv)).toThrow(/Zeile 2/);
    expect(() => parseStreetCsv(csv)).toThrow(/postal_code/);
    expect(() => parseStreetCsv(csv)).not.toThrow(/Teststraße/);
  });

  it('throws on a wrong header', () => {
    expect(() => parseStreetCsv('strasse,ort,ortsteil,plz\n')).toThrow(/Kopf/);
  });
});

describe('MAX_STREET_CSV_BYTES', () => {
  // Grenze fuer eine Datei des Betreiber-Befehls: Strassen einiger PLZ, nicht ganz Deutschland auf einmal.
  it('is 20 MiB', () => {
    expect(MAX_STREET_CSV_BYTES).toBe(20 * 1024 * 1024);
  });
});
