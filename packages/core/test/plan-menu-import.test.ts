import { describe, expect, it } from 'vitest';
import { planMenuImport, type MenuImportPlanResult } from '@fluvo/core';
import {
  MAX_IMPORT_CATEGORIES,
  MAX_IMPORT_EXTRAS_PER_ITEM,
  MAX_IMPORT_INGREDIENTS_PER_ITEM,
  MAX_IMPORT_ISSUES_PER_SHEET,
  MAX_IMPORT_ITEMS,
  MenuImportPlanSchema,
  type ImportHint,
  type ImportIssue,
} from '@fluvo/schemas';

// Der Plan eines Speisekarten-Imports aus vier CSV-Dateien, ohne Datenbank. Er prueft jede Zelle mit denselben Regeln
// wie die Kartenpflege und meldet alle Fehler auf einmal als {Blatt, Zeile, Spalte, Grund}; Zeilen zaehlen wie in Excel.
// Alle Namen sind erfunden.

const CATEGORY_HEADER = 'Reihenfolge;Kategorie;Größe 1;Größe 2;Größe 3;Größe 4';
const ITEM_COLUMNS = [
  'Kategorie',
  'Nr.',
  'Name',
  'Beschreibung',
  'Preis Größe 1',
  'Preis Größe 2',
  'Preis Größe 3',
  'Preis Größe 4',
  'Allergene',
  'Steuersatz',
  'Zutaten',
  'Ausgleich',
  'Pflichtauswahl',
  'Extras-Gruppe',
] as const;
type ItemColumn = (typeof ITEM_COLUMNS)[number];
const EXTRAS_HEADER =
  'Extras-Gruppe;Extra;Aufpreis Größe 1;Aufpreis Größe 2;Aufpreis Größe 3;Aufpreis Größe 4';
const CHOICES_HEADER = 'Wahlgruppe;Auswahl;Aufpreis';

const DEFAULT_CATEGORIES = ['1;Pizza;Klein;Groß;;', '2;Salate;;;;'];
const ITEM_DEFAULTS: Partial<Record<ItemColumn, string>> = {
  Kategorie: 'Salate',
  Name: 'Testsalat',
  'Preis Größe 1': '5,00',
  Allergene: 'keine',
  Steuersatz: '7 %',
};

function cell(value: string): string {
  return /[;"\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function item(cells: Partial<Record<ItemColumn, string>> = {}): string {
  return ITEM_COLUMNS.map((c) => cell(cells[c] ?? ITEM_DEFAULTS[c] ?? '')).join(';');
}

const encode = (lines: readonly string[]): Uint8Array =>
  new TextEncoder().encode(lines.join('\r\n') + '\r\n');

interface Sheets {
  readonly categories?: readonly string[] | null;
  readonly items?: readonly string[] | null;
  readonly itemHeader?: string;
  readonly extras?: readonly string[] | null;
  readonly choices?: readonly string[] | null;
}

// `null` laesst die Datei weg; ohne Angabe gibt es zwei Kategorien, ein Gericht und keine Gruppen-Dateien.
function plan(sheets: Sheets = {}): MenuImportPlanResult {
  const categories = sheets.categories === undefined ? DEFAULT_CATEGORIES : sheets.categories;
  const items = sheets.items === undefined ? [item()] : sheets.items;
  const itemHeader = sheets.itemHeader ?? ITEM_COLUMNS.join(';');
  return planMenuImport({
    ...(categories === null ? {} : { 'kategorien.csv': encode([CATEGORY_HEADER, ...categories]) }),
    ...(items === null ? {} : { 'gerichte.csv': encode([itemHeader, ...items]) }),
    ...(sheets.extras == null ? {} : { 'extras.csv': encode([EXTRAS_HEADER, ...sheets.extras]) }),
    ...(sheets.choices == null
      ? {}
      : { 'pflichtauswahl.csv': encode([CHOICES_HEADER, ...sheets.choices]) }),
  });
}

function errorsOf(result: MenuImportPlanResult): readonly ImportIssue[] {
  return result.ok ? [] : result.errors;
}

function okPlan(result: MenuImportPlanResult) {
  if (!result.ok) throw new Error(`unexpected errors ${JSON.stringify(result.errors)}`);
  return result.plan;
}

function issue(
  sheet: ImportIssue['sheet'],
  row: number | null,
  column: ImportIssue['column'],
  reason: ImportIssue['reason'],
): ImportIssue {
  return { sheet, row, column, reason };
}

// Das Gericht in Zeile 2 von gerichte.csv.
function firstItem(result: MenuImportPlanResult) {
  const found = okPlan(result)
    .categories.flatMap((c) => c.items)
    .find((i) => i.source.row === 2);
  if (found === undefined) throw new Error('item in row 2 missing');
  return found;
}

describe('planMenuImport: Grundform', () => {
  it('plans a single-price item with its source', () => {
    const result = plan();
    expect(result.ok && MenuImportPlanSchema.safeParse(result.plan).success).toBe(true);
    expect(firstItem(result)).toEqual({
      source: { sheet: 'gerichte.csv', row: 2 },
      name: 'Testsalat',
      item_number: null,
      tax_rate: 'reduced',
      allergens: [],
      variants: [{ size_index: null, price_cents: 500 }],
      ingredients: [],
      extras: [],
      choice_groups: [],
    });
  });

  it('orders categories by their sort order, sizes in column order', () => {
    const categories = okPlan(
      plan({ categories: ['2;Pizza;Klein;Groß;;', '1;Salate;;;;'] }),
    ).categories;
    expect(categories.map((c) => [c.name, c.sizes, c.source.row])).toEqual([
      ['Salate', [], 3],
      ['Pizza', ['Klein', 'Groß'], 2],
    ]);
  });

  it('prices an item per size and leaves out sizes without a price', () => {
    const result = plan({
      items: [item({ Kategorie: 'Pizza', 'Preis Größe 1': '', 'Preis Größe 2': '9,50' })],
    });
    expect(firstItem(result).variants).toEqual([{ size_index: 1, price_cents: 950 }]);
  });

  it('finds the category regardless of case and spaces', () => {
    expect(firstItem(plan({ items: [item({ Kategorie: '  salate ' })] })).name).toBe('Testsalat');
  });

  it('reports a missing required file', () => {
    expect(errorsOf(plan({ categories: null, items: null }))).toEqual([
      issue('kategorien.csv', null, null, 'file_missing'),
      issue('gerichte.csv', null, null, 'file_missing'),
    ]);
  });

  it('needs at least one item', () => {
    expect(errorsOf(plan({ items: [] }))).toEqual([issue('gerichte.csv', null, null, 'no_items')]);
  });

  it('rejects a file that is not UTF-8 and still checks the other files', () => {
    const latin1 = new Uint8Array([
      ...new TextEncoder().encode(CATEGORY_HEADER + '\n1;'),
      0xdf,
      0x0a,
    ]);
    const result = planMenuImport({
      'kategorien.csv': latin1,
      'gerichte.csv': encode([ITEM_COLUMNS.join(';'), item({ 'Preis Größe 1': 'gratis' })]),
    });
    expect(errorsOf(result)).toEqual([
      issue('kategorien.csv', null, null, 'not_utf8'),
      issue('gerichte.csv', 2, 'Preis Größe 1', 'price_invalid'),
    ]);
  });

  it('names the Excel row behind a record with a line break', () => {
    const result = plan({
      items: [item({ Beschreibung: 'Zeile eins\nZeile zwei' }), item({ 'Preis Größe 1': 'x' })],
    });
    expect(errorsOf(result)).toEqual([issue('gerichte.csv', 3, 'Preis Größe 1', 'price_invalid')]);
  });
});

describe('planMenuImport: Kopfzeilen', () => {
  it('rejects an unknown column by its letter', () => {
    const result = plan({
      itemHeader: ITEM_COLUMNS.join(';') + ';Lieblingsgericht',
      items: [item() + ';x'],
    });
    expect(errorsOf(result)).toEqual([issue('gerichte.csv', 1, 'O', 'header_mismatch')]);
  });

  it('rejects a missing column by its name', () => {
    const header = ITEM_COLUMNS.filter((c) => c !== 'Steuersatz').join(';');
    const row = ITEM_COLUMNS.filter((c) => c !== 'Steuersatz')
      .map((c) => ITEM_DEFAULTS[c] ?? '')
      .join(';');
    expect(errorsOf(plan({ itemHeader: header, items: [row] }))).toEqual([
      issue('gerichte.csv', 1, 'Steuersatz', 'header_mismatch'),
    ]);
  });

  it('rejects a column named twice', () => {
    const result = plan({
      itemHeader: ITEM_COLUMNS.join(';') + ';Name',
      items: [item() + ';Testsalat'],
    });
    expect(errorsOf(result)).toEqual([issue('gerichte.csv', 1, 'O', 'header_mismatch')]);
  });

  it('accepts the ignored columns in any order', () => {
    const result = plan({
      itemHeader: 'Zusatzstoffe;' + ITEM_COLUMNS.join(';') + ';Hinweis;Kennzeichnung',
      items: ['E 330;' + item() + ';nur Test;vegan'],
    });
    expect(firstItem(result).name).toBe('Testsalat');
  });

  it('rejects content below a column without a header', () => {
    const result = plan({ items: [item() + ';versteckt'] });
    expect(errorsOf(result)).toEqual([issue('gerichte.csv', 2, 'O', 'header_mismatch')]);
  });

  it('notes a description as not imported, without an error', () => {
    const result = plan({ items: [item({ Beschreibung: 'knackig und frisch' })] });
    expect(result.ok).toBe(true);
    expect(result.hints).toEqual<ImportHint[]>([
      { sheet: 'gerichte.csv', row: 2, column: 'Beschreibung', reason: 'description_ignored' },
    ]);
  });
});

describe('planMenuImport: Kategorien und Größen', () => {
  it('rejects a category named twice, regardless of case', () => {
    expect(errorsOf(plan({ categories: ['1;Salate;;;;', '2; salate ;;;;'] }))).toEqual([
      issue('kategorien.csv', 3, 'Kategorie', 'category_duplicate'),
    ]);
  });

  it('rejects a gap between sizes', () => {
    expect(errorsOf(plan({ categories: ['1;Pizza;;Groß;;', '2;Salate;;;;'] }))).toEqual([
      issue('kategorien.csv', 2, 'Größe 1', 'size_gap'),
    ]);
  });

  it('rejects a size named twice and the reserved name of the single price', () => {
    expect(
      errorsOf(plan({ categories: ['1;Pizza;Klein;klein;;', '2;Salate;Standard;;;'] })),
    ).toEqual([
      issue('kategorien.csv', 2, 'Größe 2', 'name_duplicate'),
      issue('kategorien.csv', 3, 'Größe 1', 'name_invalid'),
    ]);
  });

  it('rejects a missing or doubled sort order', () => {
    expect(
      errorsOf(plan({ categories: ['x;Pizza;Klein;Groß;;', '2;Salate;;;;', '2;Getränke;;;;'] })),
    ).toEqual([
      issue('kategorien.csv', 2, 'Reihenfolge', 'sort_order_invalid'),
      issue('kategorien.csv', 4, 'Reihenfolge', 'sort_order_duplicate'),
    ]);
  });

  it('rejects an item in an unknown category', () => {
    expect(errorsOf(plan({ items: [item({ Kategorie: 'Desserts' })] }))).toEqual([
      issue('gerichte.csv', 2, 'Kategorie', 'category_unknown'),
    ]);
  });

  it('reports a broken category once, not again for each of its items', () => {
    const result = plan({ categories: ['1;Salate;;Groß;;'], items: [item(), item()] });
    expect(errorsOf(result)).toEqual([issue('kategorien.csv', 2, 'Größe 1', 'size_gap')]);
  });
});

describe('planMenuImport: Gerichte', () => {
  it('rejects an item without any price', () => {
    expect(errorsOf(plan({ items: [item({ 'Preis Größe 1': '' })] }))).toEqual([
      issue('gerichte.csv', 2, 'Preis Größe 1', 'price_missing'),
    ]);
  });

  it('rejects an unreadable price', () => {
    expect(errorsOf(plan({ items: [item({ 'Preis Größe 1': '12,505' })] }))).toEqual([
      issue('gerichte.csv', 2, 'Preis Größe 1', 'price_invalid'),
    ]);
  });

  it('rejects a price above what any order may cost', () => {
    expect(errorsOf(plan({ items: [item({ 'Preis Größe 1': '10000,01' })] }))).toEqual([
      issue('gerichte.csv', 2, 'Preis Größe 1', 'price_invalid'),
    ]);
  });

  it('rejects a price in a size the category does not have', () => {
    const result = plan({
      items: [
        item({ 'Preis Größe 2': '6,00' }),
        item({ Kategorie: 'Pizza', 'Preis Größe 1': '7,00', 'Preis Größe 3': '11,00' }),
      ],
    });
    expect(errorsOf(result)).toEqual([
      issue('gerichte.csv', 2, 'Preis Größe 2', 'price_without_size'),
      issue('gerichte.csv', 3, 'Preis Größe 3', 'price_without_size'),
    ]);
  });

  it('reads allergens and the tax rate', () => {
    const found = firstItem(
      plan({ items: [item({ Allergene: 'Milch, Senf', Steuersatz: 'Standard (19 %)' })] }),
    );
    expect([found.allergens, found.tax_rate]).toEqual([['milk', 'mustard'], 'standard']);
  });

  it('rejects unknown and doubled allergens', () => {
    const result = plan({
      items: [item({ Allergene: 'Gluten, Nüsse' }), item({ Allergene: 'Ei, Ei' })],
    });
    expect(errorsOf(result)).toEqual([
      issue('gerichte.csv', 2, 'Allergene', 'allergen_unknown'),
      issue('gerichte.csv', 3, 'Allergene', 'allergen_unknown'),
    ]);
    expect(errorsOf(plan({ items: [item({ Allergene: 'Eier, eier' })] }))).toEqual([
      issue('gerichte.csv', 2, 'Allergene', 'allergen_duplicate'),
    ]);
  });

  it('has no default tax rate', () => {
    expect(
      errorsOf(plan({ items: [item({ Steuersatz: '' }), item({ Steuersatz: '16 %' })] })),
    ).toEqual([
      issue('gerichte.csv', 2, 'Steuersatz', 'tax_rate_unknown'),
      issue('gerichte.csv', 3, 'Steuersatz', 'tax_rate_unknown'),
    ]);
  });

  it('keeps the item number and rejects it twice regardless of case', () => {
    expect(firstItem(plan({ items: [item({ 'Nr.': ' 12a ' })] })).item_number).toBe('12a');
    expect(errorsOf(plan({ items: [item({ 'Nr.': '12a' }), item({ 'Nr.': '12A' })] }))).toEqual([
      issue('gerichte.csv', 3, 'Nr.', 'item_number_duplicate'),
    ]);
  });

  it('rejects an item number longer than the menu allows', () => {
    expect(errorsOf(plan({ items: [item({ 'Nr.': '1'.repeat(17) })] }))).toEqual([
      issue('gerichte.csv', 2, 'Nr.', 'item_number_invalid'),
    ]);
  });

  it('rejects an empty or too long name', () => {
    expect(
      errorsOf(plan({ items: [item({ Name: ' ' }), item({ Name: 'x'.repeat(101) })] })),
    ).toEqual([
      issue('gerichte.csv', 2, 'Name', 'name_invalid'),
      issue('gerichte.csv', 3, 'Name', 'name_invalid'),
    ]);
  });

  it('gives every ingredient the credit of the item', () => {
    const found = firstItem(
      plan({ items: [item({ Zutaten: 'Gurke, Tomate,', Ausgleich: '0,30' })] }),
    );
    expect(found.ingredients).toEqual([
      { name: 'Gurke', credit_cents: 30 },
      { name: 'Tomate', credit_cents: 30 },
    ]);
    expect(firstItem(plan({ items: [item({ Zutaten: 'Gurke' })] })).ingredients).toEqual([
      { name: 'Gurke', credit_cents: 0 },
    ]);
  });

  it('rejects an ingredient named twice and a credit without ingredients', () => {
    const result = plan({
      items: [
        item({ Zutaten: 'Gurke, gurke' }),
        item({ Ausgleich: '0,50' }),
        item({ Zutaten: 'Gurke', Ausgleich: 'viel' }),
      ],
    });
    expect(errorsOf(result)).toEqual([
      issue('gerichte.csv', 2, 'Zutaten', 'name_duplicate'),
      issue('gerichte.csv', 3, 'Ausgleich', 'credit_without_ingredients'),
      issue('gerichte.csv', 4, 'Ausgleich', 'price_invalid'),
    ]);
  });
});

describe('planMenuImport: Extras', () => {
  const pizza = (cells: Partial<Record<ItemColumn, string>>) =>
    item({ Kategorie: 'Pizza', 'Preis Größe 1': '7,00', 'Preis Größe 2': '9,00', ...cells });

  it('gives each extra a surcharge for every priced size of the item', () => {
    const found = firstItem(
      plan({
        items: [pizza({ 'Extras-Gruppe': 'Belag' })],
        extras: ['Belag;Testkäse;1,00;1,50;;', 'Belag;Oliven;0;0,50;;'],
      }),
    );
    expect(found.extras).toEqual([
      {
        source: { sheet: 'extras.csv', row: 2 },
        name: 'Testkäse',
        surcharges: [
          { size_index: 0, surcharge_cents: 100 },
          { size_index: 1, surcharge_cents: 150 },
        ],
      },
      {
        source: { sheet: 'extras.csv', row: 3 },
        name: 'Oliven',
        surcharges: [
          { size_index: 0, surcharge_cents: 0 },
          { size_index: 1, surcharge_cents: 50 },
        ],
      },
    ]);
  });

  it('uses the first surcharge for a single-price item and ignores the others', () => {
    const found = firstItem(
      plan({
        items: [item({ 'Extras-Gruppe': 'Dressing' })],
        extras: ['Dressing;Testdressing;0,50;0,70;;'],
      }),
    );
    expect(found.extras[0]?.surcharges).toEqual([{ size_index: null, surcharge_cents: 50 }]);
  });

  it('ignores a surcharge in a size the item has no price in', () => {
    const found = firstItem(
      plan({
        items: [pizza({ 'Preis Größe 2': '', 'Extras-Gruppe': 'Belag' })],
        extras: ['Belag;Testkäse;1,00;1,50;;'],
      }),
    );
    expect(found.extras[0]?.surcharges).toEqual([{ size_index: 0, surcharge_cents: 100 }]);
  });

  it('rejects a missing surcharge where the extra is used, once per cell', () => {
    const result = plan({
      items: [pizza({ 'Extras-Gruppe': 'Belag' }), pizza({ 'Extras-Gruppe': 'Belag' })],
      extras: ['Belag;Testkäse;1,00;;;'],
    });
    expect(errorsOf(result)).toEqual([
      issue('extras.csv', 2, 'Aufpreis Größe 2', 'extras_surcharge_missing'),
    ]);
  });

  it('combines several groups and rejects the same extra twice on one item', () => {
    const found = firstItem(
      plan({
        items: [pizza({ 'Extras-Gruppe': 'Belag, Schärfe' })],
        extras: ['Belag;Testkäse;1;1;;', 'Schärfe;Peperoni;0,5;0,5;;'],
      }),
    );
    expect(found.extras.map((e) => e.name)).toEqual(['Testkäse', 'Peperoni']);
    const twice = plan({
      items: [pizza({ 'Extras-Gruppe': 'Belag, Käse' })],
      extras: ['Belag;Testkäse;1;1;;', 'Käse;testkäse;1;1;;'],
    });
    expect(errorsOf(twice)).toEqual([issue('gerichte.csv', 2, 'Extras-Gruppe', 'name_duplicate')]);
  });

  it('rejects an unknown group, also when extras.csv is missing', () => {
    expect(
      errorsOf(
        plan({ items: [item({ 'Extras-Gruppe': 'Belag' })], extras: ['Soße;Testsoße;1;;;'] }),
      ),
    ).toEqual([issue('gerichte.csv', 2, 'Extras-Gruppe', 'extras_group_unknown')]);
    expect(errorsOf(plan({ items: [item({ 'Extras-Gruppe': 'Belag' })] }))).toEqual([
      issue('gerichte.csv', 2, 'Extras-Gruppe', 'extras_group_unknown'),
    ]);
  });

  it('rejects a row without a group name, an extra named twice and an unreadable surcharge', () => {
    const result = plan({
      items: [item({ 'Extras-Gruppe': 'Belag' })],
      extras: [';Testkäse;1;;;', 'Belag;Oliven;1;;;', 'Belag;oliven;1;;;', 'Belag;Mais;-1;;;'],
    });
    expect(errorsOf(result)).toEqual([
      issue('extras.csv', 2, 'Extras-Gruppe', 'name_invalid'),
      issue('extras.csv', 4, 'Extra', 'name_duplicate'),
      issue('extras.csv', 5, 'Aufpreis Größe 1', 'price_invalid'),
    ]);
  });

  it('notes a group no item uses', () => {
    const result = plan({ extras: ['Belag;Testkäse;1;;;'] });
    expect(result.hints).toEqual<ImportHint[]>([
      { sheet: 'extras.csv', row: 2, column: 'Extras-Gruppe', reason: 'extras_group_unused' },
    ]);
  });
});

describe('planMenuImport: Pflichtauswahl', () => {
  it('builds the groups in the listed order, an empty surcharge is free', () => {
    const found = firstItem(
      plan({
        items: [item({ Pflichtauswahl: 'Soße, Brot' })],
        choices: ['Brot;Weißbrot;', 'Soße;Joghurt;', 'Brot;Vollkornbrot;0,50', 'Soße;Senf;0,20'],
      }),
    );
    expect(found.choice_groups).toEqual([
      {
        source: { sheet: 'pflichtauswahl.csv', row: 3 },
        name: 'Soße',
        choices: [
          { source: { sheet: 'pflichtauswahl.csv', row: 3 }, name: 'Joghurt', surcharge_cents: 0 },
          { source: { sheet: 'pflichtauswahl.csv', row: 5 }, name: 'Senf', surcharge_cents: 20 },
        ],
      },
      {
        source: { sheet: 'pflichtauswahl.csv', row: 2 },
        name: 'Brot',
        choices: [
          { source: { sheet: 'pflichtauswahl.csv', row: 2 }, name: 'Weißbrot', surcharge_cents: 0 },
          {
            source: { sheet: 'pflichtauswahl.csv', row: 4 },
            name: 'Vollkornbrot',
            surcharge_cents: 50,
          },
        ],
      },
    ]);
  });

  it('rejects an unknown group, also when pflichtauswahl.csv is missing', () => {
    expect(errorsOf(plan({ items: [item({ Pflichtauswahl: 'Brot' })] }))).toEqual([
      issue('gerichte.csv', 2, 'Pflichtauswahl', 'choice_group_unknown'),
    ]);
  });

  it('rejects more choices in a group than an order can carry', () => {
    const choices = Array.from({ length: 21 }, (_, i) => `Brot;Brot ${i + 1};`);
    expect(errorsOf(plan({ items: [item({ Pflichtauswahl: 'Brot' })], choices }))).toEqual([
      issue('pflichtauswahl.csv', 22, 'Auswahl', 'too_many_choices'),
    ]);
  });

  it('rejects more groups on an item than an order can carry', () => {
    const names = ['A', 'B', 'C', 'D', 'E', 'F'];
    const listed = plan({
      items: [item({ Pflichtauswahl: names.map((n) => `Gruppe ${n}`).join(', ') })],
      choices: names.map((n) => `Gruppe ${n};Wahl ${n};`),
    });
    expect(errorsOf(listed)).toEqual([
      issue('gerichte.csv', 2, 'Pflichtauswahl', 'too_many_groups'),
    ]);
  });

  it('rejects a choice named twice in a group and a group listed twice on an item', () => {
    const result = plan({
      items: [item({ Pflichtauswahl: 'Brot, brot' })],
      choices: ['Brot;Weißbrot;', 'Brot; weißbrot ;'],
    });
    expect(errorsOf(result)).toEqual([
      issue('gerichte.csv', 2, 'Pflichtauswahl', 'name_duplicate'),
      issue('pflichtauswahl.csv', 3, 'Auswahl', 'name_duplicate'),
    ]);
  });
});

describe('planMenuImport: Meldungen', () => {
  it('reports all errors of all files in one list', () => {
    const result = plan({
      categories: ['1;Pizza;;Groß;;', '2;Salate;;;;'],
      items: [item({ 'Preis Größe 1': 'x', Steuersatz: '' }), item({ Kategorie: 'Desserts' })],
      extras: ['Belag;;1;;;'],
    });
    expect(errorsOf(result)).toEqual([
      issue('kategorien.csv', 2, 'Größe 1', 'size_gap'),
      issue('gerichte.csv', 2, 'Preis Größe 1', 'price_invalid'),
      issue('gerichte.csv', 2, 'Steuersatz', 'tax_rate_unknown'),
      issue('gerichte.csv', 3, 'Kategorie', 'category_unknown'),
      issue('extras.csv', 2, 'Extra', 'name_invalid'),
    ]);
  });

  it('never repeats the content of a cell', () => {
    const CANARY = 'KANARIE-7Q4Z';
    const result = plan({
      categories: [`1;${CANARY}${'x'.repeat(60)};;;;`, `${CANARY};Salate;;;;`],
      items: [
        item({
          Kategorie: CANARY,
          'Nr.': CANARY.repeat(3),
          Name: CANARY.repeat(20),
          Beschreibung: CANARY,
          'Preis Größe 1': CANARY,
          Allergene: CANARY,
          Steuersatz: CANARY,
          Zutaten: CANARY.repeat(20),
          Ausgleich: CANARY,
          Pflichtauswahl: CANARY,
          'Extras-Gruppe': CANARY,
        }) + `;${CANARY}`,
      ],
      extras: [`${CANARY};${CANARY.repeat(20)};${CANARY};;;`],
      choices: [`${CANARY};${CANARY.repeat(20)};${CANARY}`],
    });
    expect(result.ok).toBe(false);
    expect(errorsOf(result).length).toBeGreaterThan(5);
    expect(JSON.stringify(result)).not.toContain(CANARY);
  });
});

describe('planMenuImport: Allergene, Hinweise, Zeichen', () => {
  it('rejects an empty allergen cell; „keine" means none', () => {
    expect(errorsOf(plan({ items: [item({ Allergene: '' })] }))).toEqual([
      issue('gerichte.csv', 2, 'Allergene', 'allergen_missing'),
    ]);
    expect(firstItem(plan({ items: [item({ Allergene: 'Keine' })] })).allergens).toEqual([]);
  });

  it('notes filled additives and labeling as not imported', () => {
    const result = plan({
      itemHeader: ITEM_COLUMNS.join(';') + ';Zusatzstoffe;Kennzeichnung;Hinweis',
      items: [item() + ';mit Farbstoff;vegan;intern'],
    });
    expect(result.ok).toBe(true);
    expect(result.hints).toEqual<ImportHint[]>([
      { sheet: 'gerichte.csv', row: 2, column: 'Zusatzstoffe', reason: 'additives_ignored' },
      { sheet: 'gerichte.csv', row: 2, column: 'Kennzeichnung', reason: 'labeling_ignored' },
    ]);
  });

  it('ignores a note column in kategorien.csv', () => {
    const result = planMenuImport({
      'kategorien.csv': encode([CATEGORY_HEADER + ';Hinweis', '1;Salate;;;;;nur Test']),
      'gerichte.csv': encode([ITEM_COLUMNS.join(';'), item()]),
    });
    expect(errorsOf(result)).toEqual([]);
  });

  it.each(['\u001b', '\n', '‮', '​'])('rejects %j inside every name', (ch) => {
    const odd = `Test${ch}name`;
    const pizza = (cells: Partial<Record<ItemColumn, string>>) =>
      item({ Kategorie: 'Pizza', 'Preis Größe 1': '7', 'Preis Größe 2': '9', ...cells });
    const result = plan({
      categories: [`1;Pizza;Klein;Groß;;`, `2;${cell(odd)};;;;`, `3;Salate;Klein;${cell(odd)};;`],
      items: [
        pizza({ Name: odd }),
        pizza({ 'Nr.': `1${ch}2` }),
        pizza({ Zutaten: odd }),
        pizza({ 'Extras-Gruppe': 'Belag' }),
        pizza({ Pflichtauswahl: 'Rand' }),
      ],
      extras: [`Belag;${cell(odd)};1;1;;`, `${cell(odd)};Oliven;1;1;;`],
      choices: [`Rand;${cell(odd)};`, `${cell(odd)};Dick;`],
    });
    expect(errorsOf(result)).toEqual([
      issue('kategorien.csv', 3, 'Kategorie', 'name_invalid'),
      issue('kategorien.csv', 4, 'Größe 2', 'name_invalid'),
      issue('gerichte.csv', 2, 'Name', 'name_invalid'),
      issue('gerichte.csv', 3, 'Nr.', 'item_number_invalid'),
      issue('gerichte.csv', 4, 'Zutaten', 'name_invalid'),
      issue('extras.csv', 2, 'Extra', 'name_invalid'),
      issue('extras.csv', 3, 'Extras-Gruppe', 'name_invalid'),
      issue('pflichtauswahl.csv', 2, 'Auswahl', 'name_invalid'),
      issue('pflichtauswahl.csv', 3, 'Wahlgruppe', 'name_invalid'),
    ]);
  });

  it('rejects a comma in a group name, which an item could never name', () => {
    const result = plan({
      extras: ['"Belag, scharf";Peperoni;1;;;'],
      choices: ['"Brot, hell";Weißbrot;'],
    });
    expect(errorsOf(result)).toEqual([
      issue('extras.csv', 2, 'Extras-Gruppe', 'name_invalid'),
      issue('pflichtauswahl.csv', 2, 'Wahlgruppe', 'name_invalid'),
    ]);
  });
});

describe('planMenuImport: Grenzen', () => {
  it('stops reporting a file after the issue limit', () => {
    const items = Array.from({ length: MAX_IMPORT_ISSUES_PER_SHEET + 50 }, () =>
      item({ 'Preis Größe 1': 'x' }),
    );
    const errors = errorsOf(plan({ items }));
    expect(errors).toHaveLength(MAX_IMPORT_ISSUES_PER_SHEET + 1);
    expect(errors.at(-1)).toEqual(issue('gerichte.csv', null, null, 'too_many_issues'));
  });

  it('rejects a header with more columns than the limit', () => {
    const result = plan({ itemHeader: ITEM_COLUMNS.join(';') + ';x'.repeat(100) });
    expect(errorsOf(result)).toEqual([issue('gerichte.csv', 1, null, 'too_many_columns')]);
  });

  it('caps extras and ingredients per item', () => {
    const extras = Array.from(
      { length: MAX_IMPORT_EXTRAS_PER_ITEM + 1 },
      (_, i) => `Belag;Extra ${i};1;;;`,
    );
    const ingredients = Array.from(
      { length: MAX_IMPORT_INGREDIENTS_PER_ITEM + 1 },
      (_, i) => `Zutat ${i}`,
    ).join(', ');
    const result = plan({
      items: [item({ 'Extras-Gruppe': 'Belag' }), item({ Zutaten: ingredients })],
      extras,
    });
    expect(errorsOf(result)).toEqual([
      issue('gerichte.csv', 2, 'Extras-Gruppe', 'too_many_extras'),
      issue('gerichte.csv', 3, 'Zutaten', 'too_many_ingredients'),
    ]);
  });

  it('caps items and categories', () => {
    const items = Array.from({ length: MAX_IMPORT_ITEMS + 1 }, () => item());
    expect(errorsOf(plan({ items }))).toEqual([
      issue('gerichte.csv', MAX_IMPORT_ITEMS + 2, null, 'too_many_items'),
    ]);
    const categories = Array.from(
      { length: MAX_IMPORT_CATEGORIES + 1 },
      (_, i) => `${i};Kategorie ${i};;;;`,
    );
    expect(errorsOf(plan({ categories: [...categories, '999;Salate;;;;'] }))).toEqual([
      issue('kategorien.csv', MAX_IMPORT_CATEGORIES + 2, null, 'too_many_categories'),
    ]);
  });

  it('caps the size of the whole plan', () => {
    const ingredients = Array.from(
      { length: MAX_IMPORT_INGREDIENTS_PER_ITEM },
      (_, i) => `Zutat ${i}`,
    ).join(', ');
    const items = Array.from({ length: 700 }, () => item({ Zutaten: ingredients }));
    expect(errorsOf(plan({ items }))).toEqual([
      issue('gerichte.csv', null, null, 'plan_too_large'),
    ]);
  });
});

describe('planMenuImport: Rand, Hinweise', () => {
  it('rejects control characters at the edge of a cell instead of trimming them', () => {
    const result = plan({
      categories: ['1;Pizza;Klein;Groß;;', '2;Salate;;;;'],
      items: [
        item({ Name: 'Salat\n' }),
        item({ Name: '\nSalat' }),
        item({ 'Nr.': '12\n' }),
        item({ Zutaten: 'Gurke\n, Tomate' }),
        item({ 'Extras-Gruppe': 'Belag' }),
      ],
      extras: ['Belag;"Oliven\n";1;;;'],
    });
    expect(errorsOf(result)).toEqual([
      issue('gerichte.csv', 2, 'Name', 'name_invalid'),
      issue('gerichte.csv', 3, 'Name', 'name_invalid'),
      issue('gerichte.csv', 4, 'Nr.', 'item_number_invalid'),
      issue('gerichte.csv', 5, 'Zutaten', 'name_invalid'),
      issue('extras.csv', 2, 'Extra', 'name_invalid'),
    ]);
  });

  it('notes two items of the same name in one category', () => {
    const result = plan({ items: [item(), item({ Name: ' testsalat ' })] });
    expect(result.ok).toBe(true);
    expect(result.hints).toEqual<ImportHint[]>([
      { sheet: 'gerichte.csv', row: 3, column: 'Name', reason: 'item_name_duplicate' },
    ]);
  });

  it('stops noting a file after the hint limit', () => {
    const items = Array.from({ length: MAX_IMPORT_ISSUES_PER_SHEET + 50 }, (_, i) =>
      item({ Name: `Testsalat ${i}`, Beschreibung: 'frisch' }),
    );
    const hints = plan({ items }).hints;
    expect(hints).toHaveLength(MAX_IMPORT_ISSUES_PER_SHEET + 1);
    expect(hints.at(-1)).toEqual({
      sheet: 'gerichte.csv',
      row: null,
      column: null,
      reason: 'too_many_hints',
    });
  });
});
