import { describe, expect, it } from 'vitest';
import { AREAS } from './index';
import { customersArea } from './customers/area';
import { priceListArea } from './price-list/area';

// Die Bereichsliste der App: Jeder Bereich liegt in seiner eigenen Datei und hat eine eigene, eindeutige Adresse.

describe('areas of the operator app', () => {
  it('lists the customers and the price list, each from its own file', () => {
    expect(AREAS).toEqual(expect.arrayContaining([customersArea, priceListArea]));
    expect(AREAS.filter((area) => area === customersArea)).toHaveLength(1);
    expect(AREAS.filter((area) => area === priceListArea)).toHaveLength(1);
    expect(customersArea.label).toBe('Kunden');
    expect(priceListArea.label).toBe('Preisliste');
  });

  it('gives every area a unique id and a unique path below the start page', () => {
    // Leer wäre die Prüfung grundlos grün.
    expect(AREAS.length).toBeGreaterThan(0);
    const ids = AREAS.map((area) => area.id);
    const paths = AREAS.map((area) => area.path);

    expect(ids.every((id) => id.trim() !== '')).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(paths).size).toBe(paths.length);
    for (const path of paths) {
      expect(path).toMatch(/^\/[^/]/);
    }
  });

  it('gives every area a name for the side navigation', () => {
    expect(AREAS.length).toBeGreaterThan(0);
    for (const area of AREAS) expect(area.label.trim()).not.toBe('');
  });
});
