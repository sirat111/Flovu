import { describe, expect, it } from 'vitest';
import { CancelReasonSchema, EndedUnpaidReasonSchema, OrderTypeSchema } from '@fluvo/schemas';
import { REASON_LABEL } from './reason-labels';
import { CANCEL_REASON_OPTIONS, unpaidReasonOptions } from './reason-options';

// Welche Gründe die Annahme anbietet (Prototyp shared/data.js, CANCEL_REASONS / UNPAID_REASONS). Die
// Codes kommen aus den Zod-Unions; dieser Test sichert, dass jede angebotene Option gültig ist und dass
// keine Schema-Option unbemerkt fehlt. „Reklamation" ist dem Inhaber aus einem Endzustand vorbehalten
// (Kern-Regel), die Übersicht zeigt nur offene Bestellungen.

const CANCEL_CODES: readonly string[] = CancelReasonSchema.options;
const UNPAID_CODES: readonly string[] = EndedUnpaidReasonSchema.options;

describe('CANCEL_REASON_OPTIONS', () => {
  it('bietet nur Codes des Storno-Schemas an, jeden einmal', () => {
    for (const code of CANCEL_REASON_OPTIONS) expect(CANCEL_CODES).toContain(code);
    expect(new Set(CANCEL_REASON_OPTIONS).size).toBe(CANCEL_REASON_OPTIONS.length);
  });

  it('lässt „reklamation" weg', () => {
    expect(CANCEL_REASON_OPTIONS).not.toContain('reklamation');
  });

  it('deckt bis auf „reklamation" jede Schema-Option ab (neue Codes fallen auf)', () => {
    expect([...CANCEL_REASON_OPTIONS, 'reklamation'].sort()).toEqual([...CANCEL_CODES].sort());
  });

  it('folgt der Reihenfolge des Prototyps, „sonstiges" zuletzt', () => {
    expect(CANCEL_REASON_OPTIONS).toEqual([
      'kunde_abgesagt',
      'fehleingabe',
      'artikel_nicht_lieferbar',
      'restaurant_kann_nicht_liefern',
      'sonstiges',
    ]);
  });

  it('hat für jede Option einen Text', () => {
    for (const code of CANCEL_REASON_OPTIONS) expect(REASON_LABEL[code].length).toBeGreaterThan(0);
  });
});

describe('unpaidReasonOptions', () => {
  for (const type of OrderTypeSchema.options) {
    it(`bietet für ${type} nur Codes des ended_unpaid-Schemas an, jeden einmal, mit Text`, () => {
      const options = unpaidReasonOptions(type);
      expect(options.length).toBeGreaterThan(0);
      for (const code of options) {
        expect(UNPAID_CODES).toContain(code);
        expect(REASON_LABEL[code].length).toBeGreaterThan(0);
      }
      expect(new Set(options).size).toBe(options.length);
    });

    it(`bietet für ${type} „annahme_verweigert" und zuletzt „sonstiges" an`, () => {
      const options = unpaidReasonOptions(type);
      expect(options).toContain('annahme_verweigert');
      expect(options[options.length - 1]).toBe('sonstiges');
    });
  }

  it('gibt einer Lieferung „nicht_zustellbar", nicht „nicht_abgeholt"', () => {
    expect(unpaidReasonOptions('delivery')).toEqual([
      'nicht_zustellbar',
      'annahme_verweigert',
      'sonstiges',
    ]);
  });

  for (const type of ['pickup', 'takeaway'] as const) {
    it(`gibt ${type} „nicht_abgeholt", nicht „nicht_zustellbar"`, () => {
      expect(unpaidReasonOptions(type)).toEqual([
        'nicht_abgeholt',
        'annahme_verweigert',
        'sonstiges',
      ]);
    });
  }

  it('deckt über alle Bestellarten jede Schema-Option ab (neue Codes fallen auf)', () => {
    const all = new Set(OrderTypeSchema.options.flatMap((type) => [...unpaidReasonOptions(type)]));
    expect([...all].sort()).toEqual([...UNPAID_CODES].sort());
  });
});
