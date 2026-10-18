import { describe, expect, it } from 'vitest';
// AP-032, Schritt 1: EINE gemeinsame Such-Normalisierung `normalizeSearchText` in `@fluvo/schemas`.
// Sie bildet Eingabe und durchsuchte Felder auf eine Form ab: NFC, Kleinschreibung (de), ß→ss,
// Mehrfach-Leerzeichen zu einem, trim. Sie ist bewusst SCHLANKER als `normalizeStreetName`: KEINE
// „str"→„strasse"-Erweiterung — die gehoert nur zur Strassensuche, nicht zur Artikelsuche.
//
// Vertrag fuer die Bau-Phase (`@fluvo/schemas`):
//   normalizeSearchText(raw: string): string
//
// Verhalten, nicht Umsetzung: geprueft werden Gleichheit zwischen Schreibvarianten und das Fehlen der
// str-Erweiterung. `normalizeStreetName` bleibt unveraendert (eigener Test street-normalize.test.ts).
import { normalizeSearchText, normalizeStreetName } from '@fluvo/schemas';

describe('normalizeSearchText (shared article search normalization)', () => {
  it('lowercases with German rules', () => {
    expect(normalizeSearchText('Pizza SALAMI')).toBe('pizza salami');
    expect(normalizeSearchText('ÄÖÜ')).toBe('äöü');
  });

  it('maps ß to ss', () => {
    expect(normalizeSearchText('Straße')).toBe('strasse');
    expect(normalizeSearchText('weiß')).toBe('weiss');
  });

  it('collapses multiple spaces to one and trims', () => {
    expect(normalizeSearchText('  Pizza   Salami  ')).toBe('pizza salami');
  });

  it('normalises Unicode to NFC (precomposed ü equals base letter + combining diaeresis)', () => {
    // Explizite Code-Punkte, damit der Editor die beiden Rohformen nicht selbst angleicht.
    const precomposed = 'Müsli'; // ü = U+00FC
    const decomposed = 'Müsli'; // u + U+0308
    expect(precomposed).not.toBe(decomposed);
    expect(normalizeSearchText(precomposed)).toBe(normalizeSearchText(decomposed));
  });

  it('does NOT expand "str" to "strasse" (unlike normalizeStreetName)', () => {
    // Die Artikelsuche sucht Namen am Wortanfang, nicht Strassen. Eine str-Erweiterung wuerde
    // „Pizza Strozzapreti" o. Ae. verfaelschen. Darum bleibt „str" hier stehen.
    expect(normalizeSearchText('hauptstr')).toBe('hauptstr');
    expect(normalizeSearchText('Str.')).toBe('str.');
    // Beleg der Abgrenzung: die Strassen-Normalisierung erweitert, die Suche nicht.
    expect(normalizeStreetName('hauptstr')).not.toBe(normalizeSearchText('hauptstr'));
  });

  it('leaves an already-normal string unchanged', () => {
    expect(normalizeSearchText('pizza salami')).toBe('pizza salami');
  });
});
