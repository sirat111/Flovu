import { describe, expect, it } from 'vitest';
import {
  AreaCodeSchema,
  DEFAULT_COUNTRY_CALLING_CODE,
  MAX_PHONE_KEY_DIGITS,
  phoneKeyOf,
} from '@fluvo/schemas';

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
    expect(phoneKeyOf('01 23125 201', { countryCallingCode: '43' })).toBe('43123125201');
    // Die internationale Form bleibt unabhaengig von der Landesvorwahl des Restaurants.
    expect(phoneKeyOf('+49 30 23125 201', { countryCallingCode: '43' })).toBe('493023125201');
  });

  it('keeps a number without any prefix as its digits when the restaurant has no area code', () => {
    expect(phoneKeyOf('23125 201')).toBe('23125201');
    expect(phoneKeyOf('23125 201', { areaCode: null })).toBe('23125201');
  });

  // E16: Die Annahme tippt die Nummer oft ohne Vorwahl, das Telefon liefert sie voll. Mit der Ortsvorwahl des
  // Restaurants fallen beide auf denselben Schluessel; eine Suche „mit und ohne Vorwahl" gibt es nicht.
  it('puts the area code of the restaurant in front of a number without 0 and without +', () => {
    const rule = { areaCode: '30' };
    const expected = '493023125201';
    expect(phoneKeyOf('23125 201', rule)).toBe(expected);
    expect(phoneKeyOf('23125-201', rule)).toBe(expected);
    expect(phoneKeyOf('030 23125 201', rule)).toBe(expected);
    expect(phoneKeyOf('+49 30 23125 201', rule)).toBe(expected);
    expect(phoneKeyOf('0049 30 23125 201', rule)).toBe(expected);
  });

  it('leaves numbers with a prefix alone, whatever the area code', () => {
    const rule = { areaCode: '40' };
    expect(phoneKeyOf('030 23125 201', rule)).toBe('493023125201');
    expect(phoneKeyOf('0171 23125 20', rule)).toBe('491712312520');
    expect(phoneKeyOf('+43 1 23125 201', rule)).toBe('43123125201');
  });

  it('uses the country calling code together with the area code', () => {
    expect(phoneKeyOf('23125 201', { countryCallingCode: '43', areaCode: '316' })).toBe(
      '4331623125201',
    );
  });

  it('adds no area code when the key would grow beyond the limit', () => {
    // Was mit Vorwahl zu lang wuerde, behaelt seine Ziffern: Merken und Suchen bilden denselben Schluessel.
    const long = '3'.repeat(17);
    expect(phoneKeyOf(long, { areaCode: '30' })).toBe(long);
    expect(phoneKeyOf('3'.repeat(16), { areaCode: '30' })).toBe(`4930${'3'.repeat(16)}`);
  });

  it('rejects an invalid area code loudly, as a programming error', () => {
    expect(() => phoneKeyOf('23125 201', { areaCode: '030' })).toThrow();
    expect(() => phoneKeyOf('23125 201', { areaCode: 'x' })).toThrow();
  });

  it('accepts German area codes without the leading zero: 2 to 5 digits, never a mobile prefix', () => {
    for (const valid of ['30', '89', '221', '3991', '39999']) {
      expect(AreaCodeSchema.safeParse(valid).success, valid).toBe(true);
    }
    for (const invalid of ['', '3', '030', '151', '171', '123456', '0', ' 30', '3a']) {
      expect(AreaCodeSchema.safeParse(invalid).success, invalid).toBe(false);
    }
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
    expect(() => phoneKeyOf('030 23125 201', { countryCallingCode: '' })).toThrow(
      /country calling code/,
    );
    expect(() => phoneKeyOf('030 23125 201', { countryCallingCode: '+49' })).toThrow(
      /country calling code/,
    );
    expect(() => phoneKeyOf('030 23125 201', { countryCallingCode: '4949' })).toThrow(
      /country calling code/,
    );
    expect(() => phoneKeyOf('030 23125 201', { countryCallingCode: '049' })).toThrow(
      /country calling code/,
    );
  });
});
