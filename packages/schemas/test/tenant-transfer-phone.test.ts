import { describe, expect, it } from 'vitest';
import { checkTransferPhone, TransferPhoneSchema } from '@fluvo/schemas';

// Die zweite Nummer zum Durchstellen (Nachtrag ADR 0013): Jedes Restaurant hat eine, an die die KI durchstellt, wenn das
// Annahme-Geraet nicht erreichbar ist. Sie kann ein privates Handy sein, also ein Personendatum: Eine Ablehnung nennt
// nur einen Code, nie die Nummer. Dieselbe Nummer wie die Hauptnummer des Restaurants ist kein Ausweg und wird
// abgelehnt — verglichen ueber den Suchschluessel, damit Leerzeichen oder die Inlandsform sie nicht verstecken.
// Rufnummern nur aus den Bereichen, die niemandem gehoeren (Bundesnetzagentur, Nummern fuer Medienproduktionen):
// +49 30 23125 xxx, +49 89 99998 xxx und mobil +49 171 39200 xx. Fuer 0160, 0162 und 0163 gibt es keine; dort stehen
// Nummern, die fuer einen Anschluss zu kurz sind.
//
// Durchgestellt wird auf Kosten des Restaurants: Erlaubt sind nur deutsche Mobil- (015x, 016x, 017x) und
// Festnetznummern mit Ortsvorwahl. Sonder- und Dienstnummern und jede andere Laendervorwahl lehnt die Pruefung mit
// eigenem Code ab, damit niemand ueber die Weiterleitung teure Nummern anwaehlen laesst.

const VALID = '+49 30 23125 301';
const VALID_COMPACT = '+493023125302';

describe('TransferPhoneSchema', () => {
  it.each([VALID, VALID_COMPACT, '+49 171 39200 20'])('accepts %s', (phone) => {
    expect(TransferPhoneSchema.safeParse(phone).success).toBe(true);
  });

  it.each([
    ['letters only', 'Ruf mich an'],
    ['a letter among digits', '+49 30 23125 3x1'],
    ['an empty text', ''],
    ['blanks only', '   '],
    ['a control character', '+49 30\u001b23125 301'],
    ['a line break inside', '+49 30\n23125 301'],
  ])('rejects %s', (_label, phone) => {
    expect(TransferPhoneSchema.safeParse(phone).success).toBe(false);
  });

  it.each([
    ['four digits', '+49 30'],
    ['five digits in the national form', '030 12'],
  ])('rejects a number that is too short (%s)', (_label, phone) => {
    expect(TransferPhoneSchema.safeParse(phone).success).toBe(false);
  });

  it.each([
    ['22 digits', '+49 30 23125 301 301 301 301'],
    // Wenige Ziffern, aber mehr als 50 Zeichen durch Trennzeichen mitten in der Nummer.
    ['more than 50 characters', `+49 30 23125${' -'.repeat(18)} 301`],
    ['51 digits', '9'.repeat(51)],
  ])('rejects a number that is too long (%s)', (_label, phone) => {
    expect(TransferPhoneSchema.safeParse(phone).success).toBe(false);
  });

  // Der Aufwand der Pruefung waechst nur mit der Laenge der Eingabe. Gemessen wird Rechenzeit in Mikrosekunden, nicht die
  // Uhr: Ein ausgelasteter Rechner laesst den Test nur warten.
  it('rejects an oversized number without delay', () => {
    const phone = `0${'1'.repeat(100_000)}x`;
    const before = process.threadCpuUsage();
    const parsed = TransferPhoneSchema.safeParse(phone);
    expect(process.threadCpuUsage(before).user).toBeLessThan(1_000_000);
    expect(parsed.success).toBe(false);
  });

  it.each([null, undefined, 493023125301, {}])('rejects a value that is not text: %s', (value) => {
    expect(TransferPhoneSchema.safeParse(value).success).toBe(false);
  });
});

describe('checkTransferPhone', () => {
  it('accepts a valid number that differs from the main number', () => {
    expect(checkTransferPhone(VALID_COMPACT, '+49 30 23125 100')).toMatchObject({ ok: true });
  });

  it('accepts a valid number when the restaurant has no main number yet', () => {
    expect(checkTransferPhone(VALID_COMPACT, null)).toMatchObject({ ok: true });
  });

  it.each([
    ['the same text', '+49 30 23125 100', '+49 30 23125 100'],
    ['other spacing', '+493023125100', '+49 30 23125 100'],
    ['the national form of the main number', '+49 30 23125 100', '030 23125 100'],
  ])('rejects the main number written as %s', (_label, transfer, main) => {
    expect(checkTransferPhone(transfer, main)).toEqual({
      ok: false,
      error: 'same_as_main_phone',
    });
  });

  it('rejects an invalid number with invalid_input before comparing', () => {
    expect(checkTransferPhone('Ruf mich an', '+49 30 23125 100')).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(checkTransferPhone('', null)).toEqual({ ok: false, error: 'invalid_input' });
  });

  it('returns a typed result and never throws, also for values that are not text', () => {
    for (const value of [null, undefined, 42, {}, []]) {
      expect(() => checkTransferPhone(value, null)).not.toThrow();
      expect(checkTransferPhone(value, null)).toEqual({ ok: false, error: 'invalid_input' });
    }
  });

  it('names neither number in a rejection', () => {
    const rejections = [
      checkTransferPhone('+49 30 23125 100', '+49 30 23125 100'),
      checkTransferPhone('+49 30 23125 3x1', '+49 30 23125 100'),
    ];
    const text = JSON.stringify(rejections);
    for (const forbidden of ['23125', '3023125100', '+49 30 23125 3x1']) {
      expect(text).not.toContain(forbidden);
    }
  });
});

describe('allowed destinations of the transfer phone', () => {
  it.each([
    ['a mobile number 015x', '+49 152 28817386'],
    ['a mobile number 0160', '+49 160 23125'],
    ['a mobile number 0162', '0162 23125'],
    ['a mobile number 0163', '0163 23125'],
    ['a mobile number 017x', '+49 171 39200 20'],
    ['a mobile number in the national form', '0171 39200 20'],
    ['a landline number with area code', '+49 30 23125 330'],
    ['a landline number in the national form', '089 99998 330'],
    ['a landline number with the area code in brackets', '(030) 23125 330'],
  ])('accepts %s', (_label, phone) => {
    expect(TransferPhoneSchema.safeParse(phone).success).toBe(true);
    expect(checkTransferPhone(phone, null)).toMatchObject({ ok: true });
  });

  it('stores the area code in brackets as E.164', () => {
    expect(checkTransferPhone('(030) 23125 330', null)).toEqual({
      ok: true,
      transfer_phone: '+493023125330',
    });
  });

  it('stores the accepted number as E.164', () => {
    expect(checkTransferPhone('0171 39200 20', null)).toEqual({
      ok: true,
      transfer_phone: '+491713920020',
    });
  });

  it.each([
    ['a premium rate number 0900', '0900 2312 5330'],
    ['a premium rate number 0137', '0137 2312 5330'],
    ['a service number 0180', '0180 2312 5330'],
    ['a personal number 0700', '0700 2312 5330'],
    ['a freephone number 0800', '0800 2312 5330'],
    ['a directory enquiry 0118x', '01188 23125'],
    ['a national subscriber number 032', '032 2312 5330'],
    ['another number of the block 01', '0190 2312 5330'],
    ['no mobile number 0161', '0161 2312 5330'],
    ['a paging number 0164', '0164 2312 5330'],
    ['a paging number 0168', '0168 2312 5330'],
    ['a paging number 0169', '0169 2312 5330'],
    ['a test number 0310', '0310 2312 533'],
    ['a test number 0311', '0311 2312 533'],
    ['an international network +882', '+882 2312 5330'],
    ['an international network +881', '+881 2312 5330'],
    ['an international premium rate +979', '+979 2312 5330'],
    ['a premium rate number +1 900', '+1 900 231 2533'],
    ['an Austrian number', '+43 1 2312 5330'],
    ['a Swiss number', '+41 44 231 2533'],
    ['a number abroad in the 00 form', '0044 20 2312 5330'],
  ])('refuses %s with its own code and without the number', (_label, phone) => {
    expect(TransferPhoneSchema.safeParse(phone).success).toBe(false);
    const result = checkTransferPhone(phone, null);
    expect(result).toEqual({ ok: false, error: 'transfer_phone_not_allowed' });
    expect(JSON.stringify(result)).not.toContain('2312');
  });

  it.each([
    ['a plus after a digit', '0+49 900 123456'],
    ['a plus in the middle', '+49 30 +23125 330'],
  ])('refuses %s as a format error', (_label, phone) => {
    expect(TransferPhoneSchema.safeParse(phone).success).toBe(false);
    expect(checkTransferPhone(phone, null)).toEqual({ ok: false, error: 'invalid_input' });
  });

  it('accepts a plus right after an opening bracket', () => {
    expect(checkTransferPhone('(+49) 30 23125 330', null)).toEqual({
      ok: true,
      transfer_phone: '+493023125330',
    });
  });

  it('reports a trunk 0 after +49 as a format error, not as a destination', () => {
    expect(checkTransferPhone('+49 030 2312 5330', null)).toEqual({
      ok: false,
      error: 'invalid_input',
    });
  });

  it('checks the format before the destination', () => {
    expect(checkTransferPhone('+882 2312 53x0', null)).toEqual({
      ok: false,
      error: 'invalid_input',
    });
  });
});
