import { describe, expect, it } from 'vitest';
import { DEFAULT_E2E_PORT, e2ePortFrom } from '../e2e-port.js';

// Der Ende-zu-Ende-Lauf startet einen eigenen Server. Damit er neben einem laufenden Vorführ-Server
// (Standard 4178) laufen kann, ist der Port über `FLUVO_E2E_PORT` wählbar. Die Auflösung ist rein:
// die Umgebung wird hereingereicht.

describe('e2ePortFrom', () => {
  it('nimmt ohne FLUVO_E2E_PORT den Standard 4178', () => {
    expect(DEFAULT_E2E_PORT).toBe(4178);
    expect(e2ePortFrom({})).toBe(4178);
  });

  it('behandelt ein leeres FLUVO_E2E_PORT wie nicht gesetzt', () => {
    expect(e2ePortFrom({ FLUVO_E2E_PORT: '' })).toBe(4178);
  });

  it('nimmt einen gesetzten Port', () => {
    expect(e2ePortFrom({ FLUVO_E2E_PORT: '4179' })).toBe(4179);
    expect(e2ePortFrom({ FLUVO_E2E_PORT: '1' })).toBe(1);
    expect(e2ePortFrom({ FLUVO_E2E_PORT: '65535' })).toBe(65535);
  });

  it('beachtet nur FLUVO_E2E_PORT, nicht den Port des Servers', () => {
    expect(e2ePortFrom({ FLUVO_PORT: '4300' })).toBe(4178);
  });

  it.each(['abc', '0', '65536', '41.78', '-4178', '4178abc', ' 4179', '0x1052', '1e3'])(
    'lehnt den ungültigen Wert %j mit einem Fehler ab, der die Variable nennt',
    (value) => {
      expect(() => e2ePortFrom({ FLUVO_E2E_PORT: value })).toThrow(/FLUVO_E2E_PORT/);
    },
  );
});
