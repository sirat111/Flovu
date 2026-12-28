import { describe, expect, it } from 'vitest';
import { sitePortFrom, siteUrl } from '../site-env.mjs';

// Die Restaurant-Website läuft im Ende-zu-Ende-Lauf als eigener Server neben dem der Restaurant-App. Ihr Port folgt aus
// dem Port des Laufs, damit ein Lauf auf einem anderen Port auch die Website mitnimmt. Die Auflösung ist rein: Die
// Umgebung wird hereingereicht.

describe('sitePortFrom', () => {
  it('liegt ohne FLOVU_E2E_PORT zwei über dem Standard, über dem TLS-Vorsatz', () => {
    expect(sitePortFrom({})).toBe(4180);
    expect(sitePortFrom({ FLOVU_E2E_PORT: '' })).toBe(4180);
  });

  it('wandert mit dem gewählten Port des Laufs', () => {
    expect(sitePortFrom({ FLOVU_E2E_PORT: '4191' })).toBe(4193);
    expect(sitePortFrom({ FLOVU_E2E_PORT: '65533' })).toBe(65535);
  });

  it('beachtet nur FLOVU_E2E_PORT, nicht den Port eines Servers', () => {
    expect(sitePortFrom({ FLOVU_PORT: '4300', PORT: '4400' })).toBe(4180);
  });

  it.each(['abc', '0', '65536', '41.78', '-4178', '4178abc', ' 4179', '0x1052', '1e3'])(
    'lehnt den ungültigen Wert %j mit einem Fehler ab, der die Variable nennt',
    (value) => {
      expect(() => sitePortFrom({ FLOVU_E2E_PORT: value })).toThrow(/FLOVU_E2E_PORT/);
    },
  );

  it.each(['65534', '65535'])(
    'lehnt %j ab, weil darüber kein Port für die Website bleibt',
    (value) => {
      expect(() => sitePortFrom({ FLOVU_E2E_PORT: value })).toThrow(/FLOVU_E2E_PORT/);
    },
  );
});

describe('siteUrl', () => {
  it('baut die Adresse eines Auftritts ohne Schrägstrich am Ende', () => {
    expect(siteUrl('beispiel-lumen.localhost', {})).toBe('http://beispiel-lumen.localhost:4180');
    expect(siteUrl('beispiel-funke.localhost', { FLOVU_E2E_PORT: '4191' })).toBe(
      'http://beispiel-funke.localhost:4193',
    );
  });

  it('lehnt einen ungültigen Port genauso ab', () => {
    expect(() => siteUrl('beispiel-lumen.localhost', { FLOVU_E2E_PORT: 'abc' })).toThrow(
      /FLOVU_E2E_PORT/,
    );
  });
});
