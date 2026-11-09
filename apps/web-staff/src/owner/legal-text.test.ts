import { describe, expect, it } from 'vitest';
import { ALLERGENS, legalChangeLines } from './legal-text';

// Allergene heißen auf der Seite wie in LMIV Anhang II (Kurzform der Hauptgruppe), in dessen Reihenfolge.

describe('Allergen-Beschriftungen', () => {
  it('nennt die 14 Gruppen nach LMIV Anhang II', () => {
    expect(ALLERGENS.map((a) => a.label)).toEqual([
      'Glutenhaltiges Getreide',
      'Krebstiere',
      'Eier',
      'Fische',
      'Erdnüsse',
      'Sojabohnen',
      'Milch',
      'Schalenfrüchte',
      'Sellerie',
      'Senf',
      'Sesamsamen',
      'Schwefeldioxid und Sulfite',
      'Lupinen',
      'Weichtiere',
    ]);
  });

  it('nennt in der Warnung dieselben Beschriftungen', () => {
    expect(
      legalChangeLines(
        { allergens: ['gluten'], tax: 'reduced' },
        { allergens: ['sulphites'], tax: 'reduced' },
      ),
    ).toEqual([
      'Allergene ergänzt: Schwefeldioxid und Sulfite',
      'Allergene entfernt: Glutenhaltiges Getreide',
    ]);
  });
});
