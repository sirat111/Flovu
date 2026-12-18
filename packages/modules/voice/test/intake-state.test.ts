import { decideAiIntake } from '@fluvo/module-voice';
import { describe, expect, it } from 'vitest';

// Die Regel, ob die KI abnimmt (FA-13, Q15, Regel 5): nur eingeschaltet und geoeffnet. Ist sie ausgeschaltet, zaehlt
// das vor der Oeffnungszeit: Der Inhaber soll „aus" sehen, nicht „geschlossen".

describe('decideAiIntake', () => {
  it.each([
    [true, true, 'active'],
    [true, false, 'closed'],
    [false, true, 'switched_off'],
    [false, false, 'switched_off'],
  ] as const)('switched on %s and open %s gives %s', (switchedOn, open, expected) => {
    expect(decideAiIntake({ switched_on: switchedOn, open })).toBe(expected);
  });
});
