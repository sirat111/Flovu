import {
  countMenuImport,
  countMenuImportElements,
  ImportGroupLabelSchema,
  ImportColumnNameSchema,
  ImportHintSchema,
  ImportIssueSchema,
  importLookupKey,
  ImportSheetSchema,
  MAX_CHOICE_GROUPS,
  MAX_CHOICES_PER_GROUP,
  MAX_IMPORT_CATEGORIES,
  MAX_IMPORT_EXTRAS_PER_ITEM,
  MAX_IMPORT_INGREDIENTS_PER_ITEM,
  MAX_IMPORT_ISSUES_PER_SHEET,
  MAX_IMPORT_ITEMS,
  MAX_IMPORT_PLAN_ELEMENTS,
  MAX_IMPORT_SIZES,
  MENU_IMPORT_SHEETS,
  MenuImportFilesSchema,
  MenuImportPlanSchema,
  parseImportAllergens,
  parseImportCents,
  parseImportTaxRate,
  PlannedCategorySchema,
  PlannedChoiceSchema,
  PlannedExtraSchema,
  PlannedIngredientSchema,
  PlannedItemSchema,
  PlannedSurchargeSchema,
  PlannedVariantSchema,
  readImportCsv,
  type Allergen,
  type Cents,
  type ImportColumn,
  type ImportColumnName,
  type ImportHint,
  type ImportHintReason,
  type ImportIssue,
  type ImportIssueReason,
  type ImportSheet,
  type MenuImportFiles,
  type MenuImportPlan,
  type PlannedChoice,
  type PlannedItem,
  type PlannedVariant,
  type TaxRate,
} from '@fluvo/schemas';

// Plan eines Speisekarten-Imports aus den vier CSV-Dateien (Format in @fluvo/schemas, menu-import.ts), rein und ohne
// Datenbank: entweder ein geordneter Plan mit der Herkunft jedes Elements, oder alle Fehler auf einmal. Jede Zelle wird
// mit den Plan-Schemas geprüft; sie bauen auf den Feld-Schemas der Kern-Befehle der Kartenpflege auf und sperren
// zusätzlich Steuer- und Formatzeichen. Dazu die Querbezüge, die die Befehle gegen die Karte prüfen (Kategorie und Größe
// vorhanden, Nummer eindeutig, Aufpreis je Größe, Gruppengrenzen), und feste Obergrenzen gegen Vervielfachung.
//
// Ein Folgefehler wird nicht gemeldet: Ist eine Kategorie oder Gruppe selbst fehlerhaft oder ihre Datei nicht lesbar,
// prüft der Plan die Verweise darauf nicht weiter. Nach MAX_IMPORT_ISSUES_PER_SHEET Fehlern bricht die Prüfung einer
// Datei mit `too_many_issues` ab. Meldungen nennen nie einen Zelleninhalt.

export type MenuImportPlanResult =
  | { readonly ok: true; readonly plan: MenuImportPlan; readonly hints: readonly ImportHint[] }
  | {
      readonly ok: false;
      readonly errors: readonly ImportIssue[];
      readonly hints: readonly ImportHint[];
    };

const SHEETS = ImportSheetSchema.options;
// Je Größe eine Spalte, aus der Zahl der Größen abgeleitet; das Schema prüft, dass es die Spalte im Format gibt.
const sizeColumns = (prefix: string): readonly ImportColumnName[] =>
  Array.from({ length: MAX_IMPORT_SIZES }, (_, k) =>
    ImportColumnNameSchema.parse(`${prefix}${k + 1}`),
  );
const PRICE_COLUMNS = sizeColumns('Preis Größe ');
const SIZE_COLUMNS = sizeColumns('Größe ');
const SURCHARGE_COLUMNS = sizeColumns('Aufpreis Größe ');

function columnLetter(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    letters = String.fromCharCode(65 + rest) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

// Umkehrung von columnLetter: Platz ab 0.
function letterIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function listCell(text: string): string[] {
  // Nur Leerzeichen am Rand fallen weg; ein Steuerzeichen am Rand bleibt stehen und wird vom Namens-Schema abgelehnt.
  return text
    .split(',')
    .map((piece) => piece.replace(/^ +| +$/g, ''))
    .filter((piece) => piece !== '');
}

interface SheetRow {
  readonly row: number;
  readonly cells: ReadonlyMap<ImportColumnName, string>;
}

type SheetState =
  | { readonly kind: 'absent' }
  | { readonly kind: 'broken' }
  | { readonly kind: 'ok'; readonly rows: readonly SheetRow[] };

const findingKey = (f: ImportIssue | ImportHint) => `${f.sheet}|${f.row}|${f.column}|${f.reason}`;

// Sammelt Fehler und Hinweise, jede Meldung einmal, je Datei höchstens MAX_IMPORT_ISSUES_PER_SHEET. Danach steht
// einmal `too_many_issues` da, und die Datei gilt als abgebrochen.
class Findings {
  readonly errors: ImportIssue[] = [];
  readonly hints: ImportHint[] = [];
  private readonly seen = new Set<string>();
  private readonly errorCount = new Map<ImportSheet, number>();
  private readonly hintCount = new Map<ImportSheet, number>();
  private readonly stopped = new Set<ImportSheet>();

  error(
    sheet: ImportSheet,
    row: number | null,
    column: ImportColumn | null,
    reason: ImportIssueReason,
  ) {
    if (this.stopped.has(sheet)) return;
    const issue: ImportIssue = { sheet, row, column, reason };
    if (this.seen.has(findingKey(issue))) return;
    const count = this.errorCount.get(sheet) ?? 0;
    if (count >= MAX_IMPORT_ISSUES_PER_SHEET) {
      this.stopped.add(sheet);
      this.errors.push({ sheet, row: null, column: null, reason: 'too_many_issues' });
      return;
    }
    this.seen.add(findingKey(issue));
    this.errorCount.set(sheet, count + 1);
    this.errors.push(issue);
  }

  hint(sheet: ImportSheet, row: number, column: ImportColumnName, reason: ImportHintReason) {
    const hint: ImportHint = { sheet, row, column, reason };
    if (this.seen.has(findingKey(hint))) return;
    const count = this.hintCount.get(sheet) ?? 0;
    if (count >= MAX_IMPORT_ISSUES_PER_SHEET) {
      if (count === MAX_IMPORT_ISSUES_PER_SHEET) {
        this.hints.push({ sheet, row: null, column: null, reason: 'too_many_hints' });
        this.hintCount.set(sheet, count + 1);
      }
      return;
    }
    this.seen.add(findingKey(hint));
    this.hintCount.set(sheet, count + 1);
    this.hints.push(hint);
  }

  isStopped(sheet: ImportSheet): boolean {
    return this.stopped.has(sheet);
  }
}

const cellOf = (row: SheetRow, column: ImportColumnName): string => row.cells.get(column) ?? '';

function readSheet(
  sheet: ImportSheet,
  bytes: Uint8Array | undefined,
  findings: Findings,
): SheetState {
  const spec = MENU_IMPORT_SHEETS[sheet];
  if (bytes === undefined) {
    if (spec.required) findings.error(sheet, null, null, 'file_missing');
    return { kind: 'absent' };
  }
  const read = readImportCsv(bytes);
  if (!read.ok) {
    findings.error(sheet, read.row, null, read.error);
    return { kind: 'broken' };
  }
  const [header, ...records] = read.records;
  if (header === undefined) {
    if (!spec.required) return { kind: 'absent' };
    findings.error(sheet, 1, null, 'header_mismatch');
    return { kind: 'broken' };
  }

  // Spalte → Platz in der Kopfzeile. Leere Kopfzellen bleiben namenlos; was darunter steht, ist ein Fehler.
  const known = new Map(
    [...spec.columns, ...spec.optional].map((c) => [importLookupKey(c), c] as const),
  );
  const ignored = new Set(spec.ignored.map(importLookupKey));
  const positions = new Map<ImportColumnName, number>();
  const unnamed = new Set<number>();
  let headerOk = true;
  header.cells.forEach((label, index) => {
    const key = importLookupKey(label);
    if (key === '') {
      unnamed.add(index);
      return;
    }
    if (ignored.has(key)) return;
    const column = known.get(key);
    if (column === undefined || positions.has(column)) {
      findings.error(sheet, header.row, columnLetter(index), 'header_mismatch');
      headerOk = false;
      return;
    }
    positions.set(column, index);
  });
  for (const column of spec.columns) {
    if (!positions.has(column)) {
      findings.error(sheet, header.row, column, 'header_mismatch');
      headerOk = false;
    }
  }
  if (!headerOk) return { kind: 'broken' };

  const rows: SheetRow[] = [];
  for (const record of records) {
    if (findings.isStopped(sheet)) break;
    record.cells.forEach((value, index) => {
      if ((unnamed.has(index) || index >= header.cells.length) && value.trim() !== '') {
        findings.error(sheet, record.row, columnLetter(index), 'header_mismatch');
      }
    });
    const cells = new Map<ImportColumnName, string>();
    for (const [column, index] of positions) cells.set(column, record.cells[index] ?? '');
    rows.push({ row: record.row, cells });
  }
  return { kind: 'ok', rows };
}

// --- Kategorien ------------------------------------------------------------------------------------------------------

interface CategoryDraft {
  readonly row: number;
  readonly name: string;
  readonly sortOrder: number;
  readonly sizes: readonly string[];
  readonly items: PlannedItem[];
  // Namen der Gerichte, verglichen ohne Groß/klein: Ein zweites gleichnamiges Gericht ist erlaubt, aber auffällig.
  readonly itemNames: Set<string>;
}

interface Categories {
  readonly valid: ReadonlyMap<string, CategoryDraft>;
  // Kategorien mit eigenem Fehler: Gerichte darin werden nicht weiter geprüft.
  readonly broken: ReadonlySet<string>;
}

const SHEET_CATEGORIES = 'kategorien.csv';
const CategoryNameSchema = PlannedCategorySchema.shape.name;
const SizeNameSchema = PlannedCategorySchema.shape.sizes.element;

function planCategories(rows: readonly SheetRow[], findings: Findings): Categories {
  const valid = new Map<string, CategoryDraft>();
  const broken = new Set<string>();
  const sortOrders = new Set<number>();
  const fail = (row: number, column: ImportColumnName | null, reason: ImportIssueReason) => {
    findings.error(SHEET_CATEGORIES, row, column, reason);
    return false;
  };
  const beyond = rows[MAX_IMPORT_CATEGORIES];
  if (beyond !== undefined) fail(beyond.row, null, 'too_many_categories');

  for (const r of rows) {
    if (findings.isStopped(SHEET_CATEGORIES)) break;
    let ok = true;
    // Drei Ziffern: mehr Plätze hat keine Karte (MAX_MENU_CATEGORY_POSITION).
    const sortText = cellOf(r, 'Reihenfolge').trim();
    const sortOrder = /^\d{1,3}$/.test(sortText) ? Number(sortText) : undefined;
    if (sortOrder === undefined) {
      ok = fail(r.row, 'Reihenfolge', 'sort_order_invalid');
    } else if (sortOrders.has(sortOrder)) {
      ok = fail(r.row, 'Reihenfolge', 'sort_order_duplicate');
    } else {
      sortOrders.add(sortOrder);
    }

    const rawName = cellOf(r, 'Kategorie');
    const key = importLookupKey(rawName);
    const name = CategoryNameSchema.safeParse(rawName);
    if (!name.success) {
      ok = fail(r.row, 'Kategorie', 'name_invalid');
    } else if (valid.has(key) || broken.has(key)) {
      ok = fail(r.row, 'Kategorie', 'category_duplicate');
      // Zwei gleichnamige Kategorien: Welche ein Gericht meint, ist offen.
      valid.delete(key);
    }

    const sizeCells = SIZE_COLUMNS.map((c) => cellOf(r, c).trim());
    let lastFilled = -1;
    sizeCells.forEach((s, k) => {
      if (s !== '') lastFilled = k;
    });
    const sizes: string[] = [];
    const sizeKeys = new Set<string>();
    SIZE_COLUMNS.slice(0, lastFilled + 1).forEach((column, k) => {
      const text = sizeCells[k] ?? '';
      if (text === '') {
        ok = fail(r.row, column, 'size_gap');
        return;
      }
      const size = SizeNameSchema.safeParse(text);
      if (!size.success) {
        ok = fail(r.row, column, 'name_invalid');
      } else if (sizeKeys.has(size.data.toLowerCase())) {
        ok = fail(r.row, column, 'name_duplicate');
      } else {
        sizeKeys.add(size.data.toLowerCase());
        sizes.push(size.data);
      }
    });

    if (ok && name.success && sortOrder !== undefined) {
      valid.set(key, {
        row: r.row,
        name: name.data,
        sortOrder,
        sizes,
        items: [],
        itemNames: new Set(),
      });
    } else if (key !== '') {
      broken.add(key);
    }
  }
  return { valid, broken };
}

// --- Extras und Wahlgruppen ----------------------------------------------------------------------------------------

interface GroupDraft<Member> {
  readonly row: number;
  readonly name: string;
  readonly members: Member[];
  readonly memberKeys: Set<string>;
  rows: number;
  broken: boolean;
  used: boolean;
}

interface ExtraDraft {
  readonly row: number;
  readonly name: string;
  // Aufpreis je Größen-Spalte; `undefined` = leer.
  readonly surcharges: readonly (Cents | undefined)[];
}

type Groups<Member> = Map<string, GroupDraft<Member>>;

// Die Gruppe einer Zeile; bei ungültigem Gruppennamen `undefined` (gemeldet), eine so benannte Gruppe gilt als
// fehlerhaft.
function groupOf<Member>(
  groups: Groups<Member>,
  sheet: ImportSheet,
  r: SheetRow,
  column: ImportColumnName,
  findings: Findings,
): GroupDraft<Member> | undefined {
  const raw = cellOf(r, column);
  const key = importLookupKey(raw);
  const label = ImportGroupLabelSchema.safeParse(raw);
  let group = groups.get(key);
  if (group === undefined && key !== '') {
    group = {
      row: r.row,
      name: label.success ? label.data : '',
      members: [],
      memberKeys: new Set(),
      rows: 0,
      broken: false,
      used: false,
    };
    groups.set(key, group);
  }
  if (!label.success) {
    findings.error(sheet, r.row, column, 'name_invalid');
    if (group !== undefined) group.broken = true;
    return undefined;
  }
  return group;
}

function planExtras(rows: readonly SheetRow[], findings: Findings): Groups<ExtraDraft> {
  const sheet = 'extras.csv';
  const groups: Groups<ExtraDraft> = new Map();
  for (const r of rows) {
    if (findings.isStopped(sheet)) break;
    const group = groupOf(groups, sheet, r, 'Extras-Gruppe', findings);
    if (group === undefined) continue;
    let ok = true;
    const name = PlannedExtraSchema.shape.name.safeParse(cellOf(r, 'Extra'));
    if (!name.success) {
      findings.error(sheet, r.row, 'Extra', 'name_invalid');
      ok = false;
    } else if (group.memberKeys.has(name.data.toLowerCase())) {
      findings.error(sheet, r.row, 'Extra', 'name_duplicate');
      ok = false;
    }
    const surcharges = SURCHARGE_COLUMNS.map((column) => {
      const amount = parseImportCents(cellOf(r, column));
      if (amount.kind === 'empty') return undefined;
      const cents =
        amount.kind === 'cents'
          ? PlannedSurchargeSchema.shape.surcharge_cents.safeParse(amount.cents)
          : undefined;
      if (cents === undefined || !cents.success) {
        findings.error(sheet, r.row, column, 'price_invalid');
        ok = false;
        return undefined;
      }
      return cents.data;
    });
    if (ok && name.success) {
      group.memberKeys.add(name.data.toLowerCase());
      group.members.push({ row: r.row, name: name.data, surcharges });
    } else {
      group.broken = true;
    }
  }
  return groups;
}

function planChoices(rows: readonly SheetRow[], findings: Findings): Groups<PlannedChoice> {
  const sheet = 'pflichtauswahl.csv';
  const groups: Groups<PlannedChoice> = new Map();
  for (const r of rows) {
    if (findings.isStopped(sheet)) break;
    const group = groupOf(groups, sheet, r, 'Wahlgruppe', findings);
    if (group === undefined) continue;
    group.rows++;
    let ok = true;
    if (group.rows === MAX_CHOICES_PER_GROUP + 1) {
      findings.error(sheet, r.row, 'Auswahl', 'too_many_choices');
      ok = false;
    }
    const name = PlannedChoiceSchema.shape.name.safeParse(cellOf(r, 'Auswahl'));
    if (!name.success) {
      findings.error(sheet, r.row, 'Auswahl', 'name_invalid');
      ok = false;
    } else if (group.memberKeys.has(name.data.toLowerCase())) {
      findings.error(sheet, r.row, 'Auswahl', 'name_duplicate');
      ok = false;
    }
    // Leer heißt ohne Aufpreis: Die meisten Auswahlen kosten nichts extra.
    const amount = parseImportCents(cellOf(r, 'Aufpreis'));
    const cents =
      amount.kind === 'empty'
        ? PlannedChoiceSchema.shape.surcharge_cents.safeParse(0)
        : amount.kind === 'cents'
          ? PlannedChoiceSchema.shape.surcharge_cents.safeParse(amount.cents)
          : undefined;
    if (cents === undefined || !cents.success) {
      findings.error(sheet, r.row, 'Aufpreis', 'price_invalid');
      ok = false;
    }
    if (ok && name.success && cents?.success === true) {
      group.memberKeys.add(name.data.toLowerCase());
      group.members.push({
        source: { sheet, row: r.row },
        name: name.data,
        surcharge_cents: cents.data,
      });
    } else {
      group.broken = true;
    }
  }
  return groups;
}

// --- Gerichte ----------------------------------------------------------------------------------------------------

const SHEET_ITEMS = 'gerichte.csv';

interface ItemContext {
  readonly categories: Categories | undefined;
  readonly extras: Groups<ExtraDraft> | undefined;
  readonly choices: Groups<PlannedChoice> | undefined;
  readonly itemNumbers: Set<string>;
  readonly findings: Findings;
}

// Preise je Größen-Spalte. `undefined`, wenn die Kategorie unbekannt ist und sich die Größen nicht prüfen lassen.
function itemVariants(
  r: SheetRow,
  category: CategoryDraft | undefined,
  findings: Findings,
): PlannedVariant[] | undefined {
  const fail = (column: ImportColumnName, reason: ImportIssueReason) =>
    findings.error(SHEET_ITEMS, r.row, column, reason);
  let filled = false;
  let invalid = false;
  const prices = PRICE_COLUMNS.map((column) => {
    const amount = parseImportCents(cellOf(r, column));
    if (amount.kind === 'empty') return undefined;
    filled = true;
    const cents =
      amount.kind === 'cents'
        ? PlannedVariantSchema.shape.price_cents.safeParse(amount.cents)
        : undefined;
    if (cents === undefined || !cents.success) {
      fail(column, 'price_invalid');
      invalid = true;
      return undefined;
    }
    return cents.data;
  });
  if (!filled) {
    fail('Preis Größe 1', 'price_missing');
    return undefined;
  }
  if (category === undefined) return undefined;

  // Ohne Größen gilt nur die erste Preisspalte, als Einheitspreis.
  const withSizes = category.sizes.length > 0;
  const allowed = withSizes ? category.sizes.length : 1;
  const variants: PlannedVariant[] = [];
  PRICE_COLUMNS.forEach((column, k) => {
    const filledHere = cellOf(r, column).trim() !== '';
    if (k >= allowed) {
      if (filledHere) fail(column, 'price_without_size');
      return;
    }
    const price = prices[k];
    if (price !== undefined)
      variants.push({ size_index: withSizes ? k : null, price_cents: price });
  });
  if (variants.length === 0 && !invalid) fail('Preis Größe 1', 'price_missing');
  return variants;
}

// Spalten, deren Inhalt nicht übernommen wird; gefüllt gibt es einen Hinweis.
const NOT_IMPORTED: readonly (readonly [ImportColumnName, ImportHintReason])[] = [
  ['Beschreibung', 'description_ignored'],
  ['Zusatzstoffe', 'additives_ignored'],
  ['Kennzeichnung', 'labeling_ignored'],
];

function planItem(r: SheetRow, context: ItemContext): void {
  const { categories, findings } = context;
  const fail = (column: ImportColumnName, reason: ImportIssueReason) =>
    findings.error(SHEET_ITEMS, r.row, column, reason);

  const categoryKey = importLookupKey(cellOf(r, 'Kategorie'));
  const category = categories?.valid.get(categoryKey);
  if (category === undefined && categories !== undefined && !categories.broken.has(categoryKey)) {
    fail('Kategorie', 'category_unknown');
  }

  let itemNumber: string | null = null;
  const numberText = cellOf(r, 'Nr.');
  if (numberText.trim() !== '') {
    const parsed = PlannedItemSchema.shape.item_number.safeParse(numberText);
    if (!parsed.success || parsed.data === null) {
      fail('Nr.', 'item_number_invalid');
    } else if (context.itemNumbers.has(parsed.data.toLowerCase())) {
      fail('Nr.', 'item_number_duplicate');
    } else {
      context.itemNumbers.add(parsed.data.toLowerCase());
      itemNumber = parsed.data;
    }
  }

  const name = PlannedItemSchema.shape.name.safeParse(cellOf(r, 'Name'));
  if (!name.success) fail('Name', 'name_invalid');
  else if (category !== undefined) {
    const nameKey = importLookupKey(name.data);
    if (category.itemNames.has(nameKey)) {
      findings.hint(SHEET_ITEMS, r.row, 'Name', 'item_name_duplicate');
    }
    category.itemNames.add(nameKey);
  }

  for (const [column, reason] of NOT_IMPORTED) {
    if (cellOf(r, column).trim() !== '') findings.hint(SHEET_ITEMS, r.row, column, reason);
  }

  const variants = itemVariants(r, category, findings);

  let allergens: readonly Allergen[] | undefined;
  const parsedAllergens = parseImportAllergens(cellOf(r, 'Allergene'));
  if (parsedAllergens.ok) allergens = parsedAllergens.allergens;
  else fail('Allergene', parsedAllergens.reason);

  const taxRate: TaxRate | null = parseImportTaxRate(cellOf(r, 'Steuersatz'));
  if (taxRate === null) fail('Steuersatz', 'tax_rate_unknown');

  const ingredients = itemIngredients(r, findings);
  const choiceGroups = itemChoiceGroups(r, context);
  const extras = itemExtras(r, variants, context);

  if (
    category === undefined ||
    !name.success ||
    variants === undefined ||
    allergens === undefined ||
    taxRate === null ||
    ingredients === undefined ||
    choiceGroups === undefined ||
    extras === undefined
  ) {
    return;
  }
  category.items.push({
    source: { sheet: SHEET_ITEMS, row: r.row },
    name: name.data,
    item_number: itemNumber,
    tax_rate: taxRate,
    allergens: [...allergens],
    variants,
    ingredients,
    extras,
    choice_groups: choiceGroups,
  });
}

function itemIngredients(r: SheetRow, findings: Findings): PlannedItem['ingredients'] | undefined {
  const fail = (column: ImportColumnName, reason: ImportIssueReason) =>
    findings.error(SHEET_ITEMS, r.row, column, reason);
  const pieces = listCell(cellOf(r, 'Zutaten'));
  if (pieces.length > MAX_IMPORT_INGREDIENTS_PER_ITEM) {
    fail('Zutaten', 'too_many_ingredients');
    return undefined;
  }
  let ok = true;
  const names: string[] = [];
  const keys = new Set<string>();
  for (const piece of pieces) {
    const name = PlannedIngredientSchema.shape.name.safeParse(piece);
    if (!name.success) {
      fail('Zutaten', 'name_invalid');
      ok = false;
    } else if (keys.has(name.data.toLowerCase())) {
      fail('Zutaten', 'name_duplicate');
      ok = false;
    } else {
      keys.add(name.data.toLowerCase());
      names.push(name.data);
    }
  }

  // Leer heißt 0: Die Zutat lässt sich weglassen, ohne dass der Preis sinkt.
  const amount = parseImportCents(cellOf(r, 'Ausgleich'));
  const credit =
    amount.kind === 'empty'
      ? PlannedIngredientSchema.shape.credit_cents.safeParse(0)
      : amount.kind === 'cents'
        ? PlannedIngredientSchema.shape.credit_cents.safeParse(amount.cents)
        : undefined;
  if (credit === undefined || !credit.success) {
    fail('Ausgleich', 'price_invalid');
    return undefined;
  }
  if (credit.data > 0 && names.length === 0 && ok) {
    fail('Ausgleich', 'credit_without_ingredients');
    return undefined;
  }
  return ok ? names.map((name) => ({ name, credit_cents: credit.data })) : undefined;
}

// Die Gruppen, die ein Gericht nennt, in seiner Reihenfolge. `undefined` bei einem Fehler oder einem Verweis auf eine
// fehlerhafte Gruppe.
function referencedGroups<Member>(
  r: SheetRow,
  column: 'Pflichtauswahl' | 'Extras-Gruppe',
  groups: Groups<Member> | undefined,
  unknown: ImportIssueReason,
  findings: Findings,
): GroupDraft<Member>[] | undefined {
  const fail = (reason: ImportIssueReason) => findings.error(SHEET_ITEMS, r.row, column, reason);
  let ok = true;
  const found: GroupDraft<Member>[] = [];
  const keys = new Set<string>();
  for (const piece of listCell(cellOf(r, column))) {
    const key = importLookupKey(piece);
    if (keys.has(key)) {
      fail('name_duplicate');
      ok = false;
      continue;
    }
    keys.add(key);
    // Ohne lesbare Datei bleibt der Verweis ungeprüft; die Datei selbst ist schon gemeldet.
    if (groups === undefined) {
      ok = false;
      continue;
    }
    const group = groups.get(key);
    if (group === undefined) {
      fail(unknown);
      ok = false;
      continue;
    }
    group.used = true;
    if (group.broken) ok = false;
    else found.push(group);
  }
  return ok ? found : undefined;
}

function itemChoiceGroups(
  r: SheetRow,
  context: ItemContext,
): PlannedItem['choice_groups'] | undefined {
  const groups = referencedGroups(
    r,
    'Pflichtauswahl',
    context.choices,
    'choice_group_unknown',
    context.findings,
  );
  if (groups === undefined) return undefined;
  if (groups.length > MAX_CHOICE_GROUPS) {
    context.findings.error(SHEET_ITEMS, r.row, 'Pflichtauswahl', 'too_many_groups');
    return undefined;
  }
  return groups.map((g) => ({
    source: { sheet: 'pflichtauswahl.csv', row: g.row },
    name: g.name,
    choices: [...g.members],
  }));
}

function itemExtras(
  r: SheetRow,
  variants: readonly PlannedVariant[] | undefined,
  context: ItemContext,
): PlannedItem['extras'] | undefined {
  const { findings } = context;
  const groups = referencedGroups(
    r,
    'Extras-Gruppe',
    context.extras,
    'extras_group_unknown',
    findings,
  );
  if (groups === undefined) return undefined;
  const extras = groups.flatMap((g) => g.members);
  if (extras.length > MAX_IMPORT_EXTRAS_PER_ITEM) {
    findings.error(SHEET_ITEMS, r.row, 'Extras-Gruppe', 'too_many_extras');
    return undefined;
  }
  // Je Gericht jeder Name einmal, wie der Unique-Index der Extras.
  const names = new Set(extras.map((e) => e.name.toLowerCase()));
  if (names.size !== extras.length) {
    findings.error(SHEET_ITEMS, r.row, 'Extras-Gruppe', 'name_duplicate');
    return undefined;
  }
  if (variants === undefined) return undefined;

  let ok = true;
  const planned = extras.map((extra) => {
    // Ein Aufpreis je Preis des Gerichts; Aufpreise in Größen ohne Preis fallen weg.
    const surcharges = variants.flatMap((variant) => {
      const k = variant.size_index ?? 0;
      const cents = extra.surcharges[k];
      if (cents === undefined) {
        findings.error(
          'extras.csv',
          extra.row,
          SURCHARGE_COLUMNS[k] ?? 'Aufpreis Größe 1',
          'extras_surcharge_missing',
        );
        ok = false;
        return [];
      }
      return [{ size_index: variant.size_index, surcharge_cents: cents }];
    });
    return {
      source: { sheet: 'extras.csv' as const, row: extra.row },
      name: extra.name,
      surcharges,
    };
  });
  return ok ? planned : undefined;
}

// --- Zusammenführen ----------------------------------------------------------------------------------------------

function sortKey(finding: ImportIssue | ImportHint): [number, number, number] {
  const spec = MENU_IMPORT_SHEETS[finding.sheet];
  const columns: readonly string[] = [...spec.columns, ...spec.optional];
  const known = finding.column === null ? -1 : columns.indexOf(finding.column);
  // Excel-Buchstaben stehen hinter den bekannten Spalten, in Buchstabenfolge.
  const column =
    finding.column !== null && known === -1 ? columns.length + letterIndex(finding.column) : known;
  // Der Abbruch einer Datei steht hinter ihren Meldungen.
  const row =
    finding.reason === 'too_many_issues' || finding.reason === 'too_many_hints'
      ? Number.MAX_SAFE_INTEGER
      : (finding.row ?? 0);
  return [SHEETS.indexOf(finding.sheet), row, column];
}

function ordered<T extends ImportIssue | ImportHint>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => {
    const [sa, ra, ca] = sortKey(a);
    const [sb, rb, cb] = sortKey(b);
    return sa - sb || ra - rb || ca - cb;
  });
}

function unusedGroupHints<Member>(
  groups: Groups<Member> | undefined,
  sheet: ImportSheet,
  column: ImportColumnName,
  reason: ImportHintReason,
  findings: Findings,
): void {
  for (const group of groups?.values() ?? []) {
    if (!group.used) findings.hint(sheet, group.row, column, reason);
  }
}

function planItems(rows: readonly SheetRow[], context: ItemContext): void {
  const { findings } = context;
  if (rows.length === 0) findings.error(SHEET_ITEMS, null, null, 'no_items');
  const beyond = rows[MAX_IMPORT_ITEMS];
  if (beyond !== undefined) findings.error(SHEET_ITEMS, beyond.row, null, 'too_many_items');
  for (const r of rows) {
    if (findings.isStopped(SHEET_ITEMS)) break;
    planItem(r, context);
  }
}

function sortedCategories(categories: Categories): CategoryDraft[] {
  return [...categories.valid.values()].sort((a, b) => a.sortOrder - b.sortOrder);
}

export function planMenuImport(files: MenuImportFiles): MenuImportPlanResult {
  const input = MenuImportFilesSchema.safeParse(files);
  if (!input.success) throw new Error('planMenuImport: expected the four CSV files as bytes');
  const findings = new Findings();
  const state = (sheet: ImportSheet) => readSheet(sheet, input.data[sheet], findings);
  const categorySheet = state('kategorien.csv');
  const itemSheet = state('gerichte.csv');
  const extrasSheet = state('extras.csv');
  const choicesSheet = state('pflichtauswahl.csv');

  // Fehlt eine Gruppen-Datei, gibt es keine Gruppen; ist sie unlesbar, bleiben Verweise darauf ungeprüft.
  const rowsOr = (sheet: SheetState) =>
    sheet.kind === 'ok' ? sheet.rows : sheet.kind === 'absent' ? [] : undefined;
  const categoryRows = categorySheet.kind === 'ok' ? categorySheet.rows : undefined;
  const categories =
    categoryRows === undefined ? undefined : planCategories(categoryRows, findings);
  const extraRows = rowsOr(extrasSheet);
  const extras = extraRows === undefined ? undefined : planExtras(extraRows, findings);
  const choiceRows = rowsOr(choicesSheet);
  const choices = choiceRows === undefined ? undefined : planChoices(choiceRows, findings);

  if (itemSheet.kind === 'ok') {
    const context: ItemContext = { categories, extras, choices, itemNumbers: new Set(), findings };
    planItems(itemSheet.rows, context);
    unusedGroupHints(extras, 'extras.csv', 'Extras-Gruppe', 'extras_group_unused', findings);
    unusedGroupHints(choices, 'pflichtauswahl.csv', 'Wahlgruppe', 'choice_group_unused', findings);
  }

  // Die Größe des ganzen Plans: Jedes Extra und jede Zutat zählt je Gericht.
  if (categories !== undefined) {
    const drafts = sortedCategories(categories);
    const elements = countMenuImportElements(countMenuImport({ categories: drafts }));
    if (elements > MAX_IMPORT_PLAN_ELEMENTS) {
      findings.error(SHEET_ITEMS, null, null, 'plan_too_large');
    }
  }

  // Meldungen tragen nur Werte aus dem Format; die Prüfung am Schema hält das fest.
  const hints = ImportHintSchema.array().parse(ordered(findings.hints));
  if (findings.errors.length > 0 || categories === undefined) {
    return {
      ok: false,
      errors: ImportIssueSchema.array().parse(ordered(findings.errors)),
      hints,
    };
  }
  // Die Plan-Schemas bauen auf den Feld-Schemas der Kern-Befehle auf; scheitert der fertige Plan daran, ist oben eine
  // Regel verletzt.
  const plan = MenuImportPlanSchema.parse({
    categories: sortedCategories(categories).map((c) => ({
      source: { sheet: SHEET_CATEGORIES, row: c.row },
      name: c.name,
      sizes: c.sizes,
      items: c.items,
    })),
  });
  return { ok: true, plan, hints };
}
