import { describe, expect, it } from 'vitest';
import { ALLERGEN_LABELS_DE } from '@fluvo/schemas';
import { PublicMenuSchema } from '@fluvo/schemas/site';
import { NO_ALLERGEN_DATA_TEXT } from '../src/lib/format.js';
import { toMenuView } from '../src/lib/menu-view.js';
import { EMPTY_TEST_MENU, TEST_MENU } from './fixtures/menu.js';

// Aus der geprüften Karte wird das, was die gemeinsamen Bausteine zeigen: alles als fertiger Text, Preise nur
// formatiert, nie gerechnet. Die Reihenfolge kommt aus der Karte.

const NBSP = '\u00a0';
const menu = PublicMenuSchema.parse(TEST_MENU);

describe('toMenuView', () => {
  it('keeps categories and items in the order of the menu', () => {
    const view = toMenuView(menu);
    expect(view.categories.map((c) => c.name)).toEqual([
      'Testpizzen (erfunden)',
      'Testgetränke (erfunden)',
    ]);
    expect(view.categories[0]?.items.map((i) => i.name)).toEqual([
      'Pizza Probelauf (erfunden)',
      'Calzone Attrappe (erfunden)',
    ]);
    expect(view.isEmpty).toBe(false);
  });

  it('gives each category a heading id that carries no menu text', () => {
    const ids = toMenuView(menu).categories.map((c) => c.headingId);
    expect(ids).toEqual(['kategorie-1', 'kategorie-2']);
  });

  it('shows number and description only when the menu has them', () => {
    const [probelauf, calzone] = toMenuView(menu).categories[0]?.items ?? [];
    expect(probelauf?.number).toBe('17');
    expect(probelauf?.description).toBe('Mit Tomaten vom Testfeld (erfunden)');
    expect(calzone?.number).toBeNull();
    expect(calzone?.description).toBeNull();
  });

  it('spells out allergens and uses the fixed wording when none are recorded', () => {
    const [probelauf, calzone] = toMenuView(menu).categories[0]?.items ?? [];
    expect(probelauf?.allergenText).toBe(
      `${ALLERGEN_LABELS_DE.gluten}, ${ALLERGEN_LABELS_DE.milk}`,
    );
    expect(calzone?.allergenText).toBe(NO_ALLERGEN_DATA_TEXT);
  });

  it('marks an item that is switched off with text, not only a flag', () => {
    const [probelauf, calzone] = toMenuView(menu).categories[0]?.items ?? [];
    expect(probelauf?.availabilityText).toBeNull();
    expect(calzone?.available).toBe(false);
    expect(calzone?.availabilityText).toBe('momentan aus');
  });

  it('lists sizes with their formatted price', () => {
    const [probelauf] = toMenuView(menu).categories[0]?.items ?? [];
    expect(probelauf?.sizes).toEqual([
      { name: 'klein', price: `7,50${NBSP}€` },
      { name: 'groß', price: `10,50${NBSP}€` },
    ]);
  });

  it('lists extras with their surcharge per size, in the order of the sizes', () => {
    const [probelauf] = toMenuView(menu).categories[0]?.items ?? [];
    expect(probelauf?.extras).toEqual([
      {
        name: 'Extra Testkäse (erfunden)',
        surcharges: [
          { size: 'klein', price: `+1,00${NBSP}€` },
          { size: 'groß', price: `+1,50${NBSP}€` },
        ],
      },
    ]);
  });

  // Der Aufpreis einer Wahl trägt das Wort, wie bei den Extras „gegen Aufpreis“: Ein bloßes Pluszeichen liest ein
  // Vorleser als „plus“ und sagt nicht, wofür.
  it('lists required choices and shows a surcharge in words only when there is one', () => {
    const calzone = toMenuView(menu).categories[0]?.items[1];
    expect(calzone?.choiceGroups).toEqual([
      {
        name: 'Teig (erfunden)',
        choices: [
          { name: 'dünn (erfunden)', surcharge: null },
          { name: 'dick (erfunden)', surcharge: `Aufpreis 0,50${NBSP}€` },
        ],
      },
    ]);
  });

  it('says when the menu has no categories', () => {
    const view = toMenuView(PublicMenuSchema.parse(EMPTY_TEST_MENU));
    expect(view.isEmpty).toBe(true);
    expect(view.categories).toEqual([]);
  });
});
