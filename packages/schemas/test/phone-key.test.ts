import { describe, expect, it } from 'vitest';
import { DEFAULT_COUNTRY_CALLING_CODE, MAX_PHONE_KEY_DIGITS, phoneKeyOf } from '@fluvo/schemas';

// Der Suchschluessel der Rufnummer (ADR 0066 Abschnitt 2): nur Ziffern, Inlands- und internationale Form
// fallen auf eine Form mit Landesvorwahl. Keine Bibliothek, kein echtes E.164 (Q70). Erfundene Rufnummern.

describe('phoneKeyOf', () => {
  it('uses 49 as the default country calling code', () => {
    expect(DEFAULT_COUNTRY_CALLING_CODE).toBe('49');
  });

  it('brings the national, the plus and the double-zero form to the same key', () => {
    const expected = '493023125201';
    expect(phoneKeyOf('030 23125 201')).toBe(expected);
    expect(phoneKeyOf('+49 30 23125 201')).toBe(expected);
    expect(phoneKeyOf('0049 30 23125 201')).toBe(expected);
  });

  it('ignores separators and the trunk zero in brackets after the country code', () => {
    const expected = '493023125201';
    expect(phoneKeyOf('030/23125-201')).toBe(expected);
    expect(phoneKeyOf('(030) 23125 201')).toBe(expected);
    expect(phoneKeyOf('+49 (0)30 23125 201')).toBe(expected);
    expect(phoneKeyOf('+49 (0) 30 23125 201')).toBe(expected);
    expect(phoneKeyOf('0049 (0)30 23125 201')).toBe(expected);
    // Vorn ist die Null in Klammern die Null der Inlandsform.
    expect(phoneKeyOf('(0)30 23125 201')).toBe(expected);
    expect(phoneKeyOf('  +49 30 23125 201  ')).toBe(expected);
  });

  it('keeps a foreign international number as it is', () => {
    expect(phoneKeyOf('+43 1 23125 201')).toBe('43123125201');
    expect(phoneKeyOf('0043 1 23125 201')).toBe('43123125201');
  });

  it('puts the given country calling code in front of a national number', () => {
    expect(phoneKeyOf('01 23125 201', '43')).toBe('43123125201');
    // Die internationale Form bleibt unabhaengig von der Landesvorwahl des Restaurants.
    expect(phoneKeyOf('+49 30 23125 201', '43')).toBe('493023125201');
  });

  it('keeps a number without any prefix as its digits, without guessing an area code', () => {
    expect(phoneKeyOf('23125 201')).toBe('23125201');
  });

  it('gives no key for an input without a usable digit', () => {
    expect(phoneKeyOf('')).toBeNull();
    expect(phoneKeyOf('   ')).toBeNull();
    expect(phoneKeyOf('keine Angabe')).toBeNull();
    expect(phoneKeyOf('+')).toBeNull();
    expect(phoneKeyOf('0')).toBeNull();
    expect(phoneKeyOf('00')).toBeNull();
    expect(phoneKeyOf('+ (0)')).toBeNull();
  });

  it('counts only the ASCII digits 0 to 9', () => {
    // Arabisch-indische Ziffern sind keine Wahl-Ziffern der Annahme; sie fallen weg wie Trennzeichen.
    expect(phoneKeyOf('030 23125 201 ١٢')).toBe('493023125201');
  });

  it('allows at most 20 digits in a key: E.164 numbers plus room for an extension', () => {
    expect(MAX_PHONE_KEY_DIGITS).toBe(20);
  });

  it('gives a key up to the limit and none above it, so an overlong number is never remembered', () => {
    expect(phoneKeyOf(`+${'3'.repeat(20)}`)).toBe('3'.repeat(20));
    expect(phoneKeyOf(`+${'3'.repeat(21)}`)).toBeNull();
    // Die Inlandsform waechst um die Landesvorwahl: 18 Ziffern nach der Null ergeben 20, 19 ergeben 21.
    expect(phoneKeyOf(`0${'3'.repeat(18)}`)).toBe(`49${'3'.repeat(18)}`);
    expect(phoneKeyOf(`0${'3'.repeat(19)}`)).toBeNull();
    // Die laengste erlaubte Eingabe (50 Zeichen) ergibt keinen Schluessel.
    expect(phoneKeyOf(`0${'3'.repeat(49)}`)).toBeNull();
  });

  it('rejects a country calling code that is not one to three digits', () => {
    expect(() => phoneKeyOf('030 23125 201', '')).toThrow(/country calling code/);
    expect(() => phoneKeyOf('030 23125 201', '+49')).toThrow(/country calling code/);
    expect(() => phoneKeyOf('030 23125 201', '4949')).toThrow(/country calling code/);
    expect(() => phoneKeyOf('030 23125 201', '049')).toThrow(/country calling code/);
  });
});
