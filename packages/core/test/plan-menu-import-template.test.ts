import { describe, expect, it } from 'vitest';
import { planMenuImport } from '@fluvo/core';
import { countMenuImport } from '@fluvo/schemas';
import { templateFiles } from './helpers/menu-import-template.js';

// Die Vorlage im Repo ist zugleich das Format-Beispiel und die Testdaten: eine erfundene „Testpizzeria" mit Größen,
// Einheitspreisen, Extras je Größe, Pflichtauswahl und Zutaten. Gespeichert wie Excel „CSV UTF-8" (BOM, Semikolon).

describe('menu import template', () => {
  const result = planMenuImport(templateFiles());

  it('plans without errors or hints', () => {
    expect(result.ok ? [] : result.errors).toEqual([]);
    expect(result.hints).toEqual([]);
  });

  it('contains every part of the format', () => {
    if (!result.ok) throw new Error('template has errors');
    const categories = result.plan.categories;
    expect(categories.map((c) => [c.name, c.sizes, c.items.length])).toEqual([
      ['Pizza', ['26 cm', '32 cm'], 3],
      ['Nudeln', [], 1],
      ['Getränke', ['0,33 l', '1,0 l'], 2],
    ]);
    const items = categories.flatMap((c) => c.items);
    const byNumber = new Map(items.map((i) => [i.item_number, i]));

    const salami = byNumber.get('2');
    expect(salami?.variants).toEqual([
      { size_index: 0, price_cents: 850 },
      { size_index: 1, price_cents: 1050 },
    ]);
    expect(salami?.tax_rate).toBe('reduced');
    expect(salami?.allergens).toEqual(['gluten', 'milk']);
    expect(salami?.ingredients.map((i) => i.credit_cents)).toEqual([100, 100]);
    expect(salami?.extras.map((e) => e.name)).toEqual(['Extra Käse', 'Oliven', 'Peperoni']);

    expect(byNumber.get('2a')?.extras[0]?.surcharges).toEqual([
      { size_index: 0, surcharge_cents: 100 },
    ]);
    expect(byNumber.get('10')?.choice_groups.map((g) => [g.name, g.choices.length])).toEqual([
      ['Nudelsorte', 3],
      ['Soße', 2],
    ]);
    expect(byNumber.get('50')?.variants).toEqual([{ size_index: 1, price_cents: 250 }]);
    expect(byNumber.get('51')?.tax_rate).toBe('standard');
  });

  it('counts what an import writes', () => {
    if (!result.ok) throw new Error('template has errors');
    expect(countMenuImport(result.plan)).toEqual({
      categories: 3,
      sizes: 4,
      items: 6,
      ingredients: 4,
      extras: 7,
      choice_groups: 2,
      choices: 5,
    });
  });
});
