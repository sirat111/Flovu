import { describe, expect, it } from 'vitest';
import { contrastRatio, relativeLuminance } from '../src/lib/contrast.js';

// Der Kontrast der Markenfarben wird nach der Formel von WCAG 2 gerechnet (relative Leuchtdichte), nicht geschätzt.
// Die Grenzen 4,5:1 und 3:1 gelten ungerundet: 4,48:1 ist zu wenig, auch wenn es gerundet 4,5 hieße.

describe('relativeLuminance', () => {
  it('is 1 for white and 0 for black', () => {
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 10);
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 10);
  });

  it('weights green more than red and red more than blue', () => {
    expect(relativeLuminance('#00ff00')).toBeCloseTo(0.7152, 4);
    expect(relativeLuminance('#ff0000')).toBeCloseTo(0.2126, 4);
    expect(relativeLuminance('#0000ff')).toBeCloseTo(0.0722, 4);
  });

  it('reads upper and lower case alike', () => {
    expect(relativeLuminance('#9C2F1E')).toBe(relativeLuminance('#9c2f1e'));
  });

  it.each(['#fff', 'fff000', '#gggggg', 'rgb(0, 0, 0)', ''])('refuses %j', (value) => {
    expect(() => relativeLuminance(value)).toThrow(RangeError);
  });
});

describe('contrastRatio', () => {
  it('is 21 for black on white', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 10);
  });

  it('is 1 for a colour on itself', () => {
    expect(contrastRatio('#9c2f1e', '#9c2f1e')).toBeCloseTo(1, 10);
  });

  it('does not depend on which colour is the text', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBe(contrastRatio('#000000', '#ffffff'));
  });

  it('puts #767676 on white just above 4.5 and #777777 just below', () => {
    const above = contrastRatio('#767676', '#ffffff');
    const below = contrastRatio('#777777', '#ffffff');
    expect(above).toBeGreaterThanOrEqual(4.5);
    expect(above).toBeCloseTo(4.54, 2);
    expect(below).toBeLessThan(4.5);
    expect(below).toBeCloseTo(4.48, 2);
  });

  it('refuses a colour that is not a six-digit hex value', () => {
    expect(() => contrastRatio('#fff', '#000000')).toThrow(RangeError);
  });
});
