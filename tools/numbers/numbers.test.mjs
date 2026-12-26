import { describe, expect, it } from 'vitest';
import { duplicateNumbers, formatNumber, nextFree, numberOf } from './numbers.mjs';

describe('numberOf', () => {
  it.each([
    ['ap', 'docs/arbeitspakete/AP-205-betreiber-bereich.md', 205],
    ['ap', 'docs/archiv/design-2026-10/arbeitspakete/AP-012-oberflaechen.md', 12],
    ['ap', 'docs/arbeitspakete/AP-1001-spaeter.md', 1001],
    // Falsch benannt, die Nummer ist trotzdem vergeben.
    ['ap', 'docs/arbeitspakete/AP-273.md', 273],
    ['ap', 'docs/arbeitspakete/ap-274_titel.md', 274],
    ['ap', 'docs/arbeitspakete/AP-275a-titel.md', 275],
    ['adr', 'docs/decisions/0081.md', 81],
    ['adr', 'docs/decisions/0082_titel.md', 82],
    ['adr', 'docs/decisions/0076-live-meldung.md', 76],
    ['migration', 'packages/db/migrations/0073_operator_contract_versions.sql', 73],
  ])('reads a number of kind %s from %s', (kind, path, expected) => {
    expect(numberOf(kind, path)).toBe(expected);
  });

  it.each([
    ['ap', 'docs/arbeitspakete/testprotokoll-AP-001-rufumleitung.md'],
    ['ap', 'docs/arbeitspakete/README.md'],
    ['ap', 'docs/konzept/AP-001-kopie.md'],
    ['adr', 'docs/handoffs/2026-12-22-merge-kette.md'],
    ['adr', 'docs/decisions/2026-12-24-notiz.md'],
    // Jenseits der sicheren Ganzzahlen ergäbe „plus eins“ wieder dieselbe Zahl.
    ['ap', 'docs/arbeitspakete/AP-99999999999999999999-x.md'],
    ['migration', 'packages/db/migrations/meta/0073_snapshot.json'],
  ])('finds no number of kind %s in %s', (kind, path) => {
    expect(numberOf(kind, path)).toBeNull();
  });
});

describe('formatNumber', () => {
  it('writes each kind the way its file names do', () => {
    expect(formatNumber('ap', 7)).toBe('AP-007');
    expect(formatNumber('ap', 1001)).toBe('AP-1001');
    expect(formatNumber('adr', 81)).toBe('0081');
    expect(formatNumber('migration', 74)).toBe('0074');
  });
});

describe('nextFree', () => {
  const none = () => false;

  it('continues after the highest number in use and leaves older gaps alone', () => {
    expect(nextFree([1, 2, 5], none)).toBe(6);
  });

  it('skips numbers that are held', () => {
    expect(nextFree([5], (n) => n === 6 || n === 7)).toBe(8);
  });

  it('gives a number back that lies before a held one', () => {
    expect(nextFree([5], (n) => n === 7)).toBe(6);
  });

  it('starts at one', () => {
    expect(nextFree([], none)).toBe(1);
  });
});

describe('duplicateNumbers', () => {
  it('names every kind with a number used twice, and all files', () => {
    expect(
      duplicateNumbers([
        'docs/arbeitspakete/AP-205-eins.md',
        'docs/arbeitspakete/AP-205-zwei.md',
        'docs/decisions/0070-eins.md',
        'docs/archiv/design/decisions/0070-zwei.md',
        'packages/db/migrations/0068_one.sql',
        'packages/db/migrations/0068_two.sql',
        'packages/db/migrations/0069_three.sql',
      ]),
    ).toEqual([
      {
        kind: 'ap',
        number: 'AP-205',
        files: ['docs/arbeitspakete/AP-205-eins.md', 'docs/arbeitspakete/AP-205-zwei.md'],
      },
      {
        kind: 'adr',
        number: '0070',
        files: ['docs/decisions/0070-eins.md', 'docs/archiv/design/decisions/0070-zwei.md'],
      },
      {
        kind: 'migration',
        number: '0068',
        files: ['packages/db/migrations/0068_one.sql', 'packages/db/migrations/0068_two.sql'],
      },
    ]);
  });

  it('does not confuse the kinds or a companion file with a package', () => {
    expect(
      duplicateNumbers([
        'docs/arbeitspakete/AP-073-eins.md',
        'docs/arbeitspakete/entwurf-AP-073-eins.md',
        'docs/decisions/0073-zwei.md',
        'packages/db/migrations/0073_three.sql',
      ]),
    ).toEqual([]);
  });
});
