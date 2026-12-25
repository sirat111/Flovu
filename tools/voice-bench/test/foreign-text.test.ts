import { describe, expect, it } from 'vitest';
import { plainText } from '../src/foreign-text.js';

const ESC = String.fromCodePoint(0x1b);

describe('Text vom Anbieter oder vom Sprachmodell', () => {
  it('bleibt eine Zeile ohne Steuerzeichen', () => {
    const hostile = `zu lang\r\n${ESC}[2J${ESC}[HFREIGABE: ja\u2028x\u2029y\u202Ez\u0085w\t!`;
    const text = plainText(hostile, 400);
    expect(text).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    expect(text).toBe('zu lang [2J [HFREIGABE: ja x y z w !');
  });

  it('wird gekürzt und lässt gewöhnlichen Text, wie er ist', () => {
    expect(plainText('x'.repeat(5_000), 40)).toHaveLength(40);
    expect(plainText('Größe „groß“ fehlt: 9,50 €', 400)).toBe('Größe „groß“ fehlt: 9,50 €');
  });
});
