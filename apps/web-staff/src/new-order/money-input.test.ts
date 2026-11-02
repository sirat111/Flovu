import { describe, expect, it } from 'vitest';
import { MAX_ORDER_TOTAL_CENTS } from '@fluvo/schemas';
import { parseEuroInput } from './money-input';

// Eingabe eines Gesamtpreises in Euro, wie sie am Tablet getippt wird, als Ganzzahl in Cent. Nur
// Umwandlung, keine Preisrechnung: ob der Betrag gilt, entscheidet der Server (Regel 5). Komma und Punkt
// der Tablet-Tastatur trennen die Cent ab, höchstens zwei Nachkommastellen; Tausenderpunkte, Vorzeichen,
// Exponenten und Text sind keine Eingabe. Die Obergrenze kommt aus dem Schema (ADR 0048). Was nicht
// passt, ist `null` — nichts wird geworfen.

describe('parseEuroInput: angenommen', () => {
  it.each([
    ['12,50', 1250],
    ['12', 1200],
    ['12,5', 1250],
    ['0,99', 99],
    ['12.50', 1250],
    ['12.5', 1250],
    ['12,05', 1205],
    ['0', 0],
    ['0,00', 0],
    [' 12,50 ', 1250],
    ['\t7,10\n', 710],
  ])('„%s“ → %i Cent', (text, cents) => {
    expect(parseEuroInput(text)).toBe(cents);
  });

  it.each([
    ['1,15', 115],
    ['4,35', 435],
    ['0,29', 29],
    ['9999,99', 999_999],
  ])('rechnet ohne Gleitkomma-Fehler: „%s“ → %i Cent', (text, cents) => {
    expect(parseEuroInput(text)).toBe(cents);
  });

  it('nimmt die Obergrenze selbst an (10.000 € als „10000“)', () => {
    expect(parseEuroInput('10000')).toBe(MAX_ORDER_TOTAL_CENTS);
    expect(parseEuroInput('10000,00')).toBe(MAX_ORDER_TOTAL_CENTS);
  });

  it('liefert immer eine Ganzzahl', () => {
    for (const text of ['12,50', '0,99', '1,15', '4,35', '12.5']) {
      expect(Number.isInteger(parseEuroInput(text))).toBe(true);
    }
  });
});

describe('parseEuroInput: abgelehnt', () => {
  it.each([
    ['leer', ''],
    ['nur Leerraum', '   '],
    ['Text', 'abc'],
    ['Zahl mit Text', '12abc'],
    ['negativ', '-1'],
    ['negativ mit Komma', '-0,50'],
    ['drei Nachkommastellen', '12,345'],
    ['Tausenderpunkt mit Komma', '1.250,00'],
    ['Tausenderpunkt ohne Komma', '1.250'],
    ['mehrere Kommas', '1,2,3'],
    ['Exponent', '1e3'],
    ['Unendlich', 'Infinity'],
  ])('%s („%s“) → null', (_label, text) => {
    expect(parseEuroInput(text)).toBeNull();
  });

  it('lehnt einen Betrag über der Obergrenze ab (10.000,01 €)', () => {
    expect(parseEuroInput('10000,01')).toBeNull();
    expect(parseEuroInput('10000.01')).toBeNull();
    expect(parseEuroInput('123456789')).toBeNull();
  });
});
