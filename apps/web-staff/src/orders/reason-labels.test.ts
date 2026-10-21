import { describe, expect, it } from 'vitest';
import { OrderEndReasonCodeSchema } from '@fluvo/schemas';
import { REASON_LABEL } from './reason-labels';

// Grund-Codes stehen im Ereignis nur als Code; die Annahme liest sie als deutschen Text. Die
// Zuordnung ist app-lokal und muss jede Code-Variante der Schema-Union abdecken — der Typprüfer
// sichert das über `Record`, dieser Test zusätzlich zur Laufzeit gegen die echte Zod-Union.

const ALL_CODES = OrderEndReasonCodeSchema.options.flatMap((member) => [...member.options]);

describe('REASON_LABEL', () => {
  it('kennt die Union überhaupt (Schutz gegen eine leere Iteration)', () => {
    expect(ALL_CODES.length).toBeGreaterThanOrEqual(9);
  });

  for (const code of ALL_CODES) {
    it(`hat für ${code} einen lesbaren Text, der nicht der Code ist`, () => {
      const label = REASON_LABEL[code];
      expect(typeof label).toBe('string');
      expect(label.trim().length).toBeGreaterThan(0);
      expect(label).not.toBe(code);
      expect(label).not.toContain('_');
    });
  }

  it('übernimmt die Wortwahl der Annahme für häufige Gründe', () => {
    expect(REASON_LABEL.kunde_abgesagt).toBe('Kunde hat abgesagt');
    expect(REASON_LABEL.nicht_abgeholt).toBe('Nicht abgeholt');
    expect(REASON_LABEL.sonstiges).toBe('Sonstiges');
  });
});
