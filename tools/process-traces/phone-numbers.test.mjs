import { describe, expect, it } from 'vitest';
import { findUnreservedMobiles } from './phone-numbers.mjs';

// Gemeldet werden soll, was vergeben sein kann: Diese Nummern stehen hier nur in zwei Teilen.
const outside = (prefix, rest = '2345678') => `${prefix}${rest}`;

describe('findUnreservedMobiles', () => {
  it.each([
    ['the national form', outside('0171 ')],
    ['the international form', outside('+49 171 ')],
    ['the form with 00', outside('0049 171 ')],
    ['the search key without a plus', outside('49171')],
    ['separators inside', outside('0171/', '234-56 78')],
    ['the trunk 0 in brackets', outside('+49 (0)171 ')],
    ['015x', outside('0151 ')],
    ['0160', outside('0160 ')],
    ['0162', outside('0162 ')],
    ['0163', outside('0163 ')],
    ['dots between the parts', outside('0171.', '234.56.78')],
    ['a dash between the parts', outside('0171 – ', '2345678')],
    ['a hyphen with spaces', outside('0171 - ', '2345678')],
    ['a plus written as in an address', outside('%2B49', '1712345678')],
    ['a trunk 0 set apart', outside('0 171 ')],
    ['the neighbour of a reserved range', outside('0171 ', '39201 00')],
  ])('reports %s', (_label, phone) => {
    const found = findUnreservedMobiles(`const a = 1;\nconst phone = '${phone}';`);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ line: 2, match: phone });
  });

  it.each([
    "'0171 39200 20'",
    "'+491713920020'",
    "'491713920099'",
    "'0176 040690 12'",
    "'0152 28817386'",
    "'0172 9925904'",
    "'0174 9464308'",
  ])('accepts the reserved number %s', (line) => {
    expect(findUnreservedMobiles(line)).toEqual([]);
  });

  it.each([
    "'+49 30 23125 301'",
    "'0162 23125' // zu kurz für einen Anschluss",
    "'0164 23125 805'",
    "'00000000-0000-0171-8000-000000000217'",
    'const at = 1715678901234;',
    "'01712345-6789-4abc-8def-000000000217'",
    'window(0 1700000000)',
    'const lat = 49.17123456789;',
    'const ratio = 0.17123456789;',
    'const cents = 4917;',
  ])('leaves %s alone', (line) => {
    expect(findUnreservedMobiles(line)).toEqual([]);
  });

  it('reports every number of a line', () => {
    expect(findUnreservedMobiles(`${outside('0171 ')}, ${outside('0160 ')}`)).toHaveLength(2);
  });
});
