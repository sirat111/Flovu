import { z } from 'zod';
import {
  ALLERGEN_LABELS_DE,
  ALLERGEN_SHORT_NAMES_DE,
  AllergenSchema,
  AllergensSchema,
  type Allergen,
} from './allergen.js';
import { MAX_CHOICE_GROUPS, MAX_CHOICES_PER_GROUP } from './create-order.js';
import { MenuCategoryNameSchema } from './menu-category-commands.js';
import {
  ChoiceGroupCreateFields,
  MenuChoiceNameSchema,
  NewMenuChoiceSchema,
} from './menu-choice-commands.js';
import { CreateMenuItemFields, SizePriceSchema } from './menu-commands.js';
import {
  CreateMenuItemIngredientInputSchema,
  IngredientNameSchema,
} from './menu-ingredient-commands.js';
import { MenuOptionCreateFields, OptionSurchargeSchema } from './menu-option-commands.js';
import { MenuSizeNameSchema } from './menu-size-commands.js';
import { ItemNumberSchema } from './menu.js';
import type { Cents } from './money.js';
import { NO_CONTROL_OR_FORMAT_CHARS } from './street.js';
import type { TaxRate } from './tax-rate.js';

// Speisekarten-Import aus vier CSV-Dateien (Lesen: import-csv.ts). Die Dateien sind eine Einmal-Quelle für eine leere
// Karte; danach gilt die Datenbank (ADR 0057). Die Vorlage mit erfundenen Zeilen liegt in
// docs/vorlagen/speisekarte-import/.
//
// kategorien.csv   Reihenfolge;Kategorie;Größe 1;Größe 2;Größe 3;Größe 4
//                  Reihenfolge ist eine ganze Zahl, je Kategorie eine andere. Leere Größen = Kategorie ohne Größen;
//                  eine Lücke (Größe 1 leer, Größe 2 gefüllt) ist ein Fehler.
// gerichte.csv     Kategorie;Nr.;Name;Beschreibung;Preis Größe 1;…;Preis Größe 4;Allergene;Steuersatz;Zutaten;Ausgleich;
//                  Pflichtauswahl;Extras-Gruppe
//                  Ohne Größen gilt nur Preis Größe 1 (Einheitspreis). Leere Preiszelle = in dieser Größe nicht
//                  erhältlich; ohne jeden Preis ein Fehler. Allergene sind Pflicht: ohne Allergene steht „keine“ da,
//                  eine leere Zelle ist ein Fehler. Die Beschreibung wird nicht übernommen (Hinweis). Zutaten,
//                  Pflichtauswahl und Extras-Gruppe sind kommagetrennt; der Ausgleich gilt für jede Zutat des Gerichts,
//                  leer = 0.
// extras.csv       Extras-Gruppe;Extra;Aufpreis Größe 1;…;Aufpreis Größe 4 — der Gruppenname steht in jeder Zeile. Ein
//                  Extra braucht einen Aufpreis in jeder Größe, in der ein Gericht der Gruppe einen Preis hat; ein
//                  Aufpreis in einer Größe ohne Preis wird ignoriert. Bei Gerichten ohne Größen gilt Aufpreis Größe 1.
// pflichtauswahl.csv  Wahlgruppe;Auswahl;Aufpreis — der Gruppenname steht in jeder Zeile; leerer Aufpreis = 0.
//
// extras.csv und pflichtauswahl.csv dürfen fehlen, solange kein Gericht auf sie verweist. Spalten werden am Namen
// erkannt (Groß/klein egal), die Reihenfolge ist frei. Zusätzlich erlaubt: in gerichte.csv `Zusatzstoffe` und
// `Kennzeichnung` (gefüllt ein Hinweis, nicht übernommen) und `Hinweis`, in den anderen Dateien `Hinweis`, in
// extras.csv und pflichtauswahl.csv dazu `Gilt für`. Jede andere Spalte ist `header_mismatch`. Gruppennamen dürfen
// kein Komma enthalten, weil ein Gericht sie kommagetrennt nennt.
//
// Meldungen nennen Blatt, Excel-Zeile, Spalte und einen Grund aus einer festen Liste, nie einen Zelleninhalt.

export const ImportSheetSchema = z.enum([
  'kategorien.csv',
  'gerichte.csv',
  'extras.csv',
  'pflichtauswahl.csv',
]);
export type ImportSheet = z.infer<typeof ImportSheetSchema>;

// Mehr Größen nimmt die Tabelle nicht auf; die Karte selbst erlaubt mehr (MAX_CATEGORY_SIZES).
export const MAX_IMPORT_SIZES = 4;
// Feste Obergrenzen gegen Vervielfachung: Jedes Extra und jede Zutat wird je Gericht angelegt, eine Gruppe mit vielen
// Gerichten schreibt sonst ein Vielfaches ihrer Zeilen. Eine echte Lieferkarte bleibt weit darunter.
export const MAX_IMPORT_CATEGORIES = 100;
export const MAX_IMPORT_ITEMS = 1000;
export const MAX_IMPORT_EXTRAS_PER_ITEM = 50;
export const MAX_IMPORT_INGREDIENTS_PER_ITEM = 30;
export const MAX_IMPORT_PLAN_ELEMENTS = 20_000;
// Danach bricht die Prüfung einer Datei ab: Eine falsch gewählte Datei soll keine Flut an Meldungen erzeugen.
export const MAX_IMPORT_ISSUES_PER_SHEET = 200;

export const ImportColumnNameSchema = z.enum([
  'Reihenfolge',
  'Kategorie',
  'Größe 1',
  'Größe 2',
  'Größe 3',
  'Größe 4',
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
  'Zusatzstoffe',
  'Kennzeichnung',
  'Extra',
  'Aufpreis Größe 1',
  'Aufpreis Größe 2',
  'Aufpreis Größe 3',
  'Aufpreis Größe 4',
  'Wahlgruppe',
  'Auswahl',
  'Aufpreis',
]);
export type ImportColumnName = z.infer<typeof ImportColumnNameSchema>;

export interface ImportSheetSpec {
  // Pflichtspalten.
  readonly columns: readonly ImportColumnName[];
  // Erkannte Spalten, die fehlen dürfen.
  readonly optional: readonly ImportColumnName[];
  // Erlaubte Spalten, deren Inhalt nie gelesen wird.
  readonly ignored: readonly string[];
  readonly required: boolean;
}

export const MENU_IMPORT_SHEETS: Readonly<Record<ImportSheet, ImportSheetSpec>> = {
  'kategorien.csv': {
    columns: ['Reihenfolge', 'Kategorie', 'Größe 1', 'Größe 2', 'Größe 3', 'Größe 4'],
    optional: [],
    ignored: ['Hinweis'],
    required: true,
  },
  'gerichte.csv': {
    columns: [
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
    ],
    optional: ['Zusatzstoffe', 'Kennzeichnung'],
    ignored: ['Hinweis'],
    required: true,
  },
  'extras.csv': {
    columns: [
      'Extras-Gruppe',
      'Extra',
      'Aufpreis Größe 1',
      'Aufpreis Größe 2',
      'Aufpreis Größe 3',
      'Aufpreis Größe 4',
    ],
    optional: [],
    ignored: ['Gilt für', 'Hinweis'],
    required: false,
  },
  'pflichtauswahl.csv': {
    columns: ['Wahlgruppe', 'Auswahl', 'Aufpreis'],
    optional: [],
    ignored: ['Gilt für', 'Hinweis'],
    required: false,
  },
};

// Die Spalte einer Meldung: ihr fester Name aus dem Format, oder bei einer unbekannten oder namenlosen Spalte der
// Excel-Buchstabe (bei höchstens MAX_IMPORT_CSV_COLUMNS Spalten zwei Buchstaben). Der Text einer fremden Kopfzelle
// erscheint nie.
export const ImportColumnSchema = z.union([
  ImportColumnNameSchema,
  z.string().regex(/^[A-Z]{1,2}$/),
]);
export type ImportColumn = z.infer<typeof ImportColumnSchema>;

export const ImportIssueReasonSchema = z.enum([
  'file_missing',
  'file_too_large',
  'not_utf8',
  'null_byte',
  'too_many_rows',
  'too_many_columns',
  'csv_malformed',
  'header_mismatch',
  'too_many_issues',
  'no_items',
  'sort_order_invalid',
  'sort_order_duplicate',
  'category_duplicate',
  'category_unknown',
  'size_gap',
  'name_invalid',
  'name_duplicate',
  'item_number_invalid',
  'item_number_duplicate',
  'price_missing',
  'price_invalid',
  'price_without_size',
  'allergen_missing',
  'allergen_unknown',
  'allergen_duplicate',
  'tax_rate_unknown',
  'credit_without_ingredients',
  'extras_group_unknown',
  'extras_surcharge_missing',
  'choice_group_unknown',
  'too_many_choices',
  'too_many_groups',
  'too_many_extras',
  'too_many_ingredients',
  'too_many_items',
  'too_many_categories',
  'plan_too_large',
]);
export type ImportIssueReason = z.infer<typeof ImportIssueReasonSchema>;

// Hinweise halten den Import nicht auf.
export const ImportHintReasonSchema = z.enum([
  'description_ignored',
  'additives_ignored',
  'labeling_ignored',
  'extras_group_unused',
  'choice_group_unused',
  'item_name_duplicate',
  'too_many_hints',
]);
export type ImportHintReason = z.infer<typeof ImportHintReasonSchema>;

const ImportFindingShape = {
  sheet: ImportSheetSchema,
  // null: Die Meldung betrifft die ganze Datei.
  row: z.number().int().min(1).nullable(),
  column: ImportColumnSchema.nullable(),
} as const;

export const ImportIssueSchema = z
  .object({ ...ImportFindingShape, reason: ImportIssueReasonSchema })
  .strict();
export type ImportIssue = z.infer<typeof ImportIssueSchema>;

export const ImportHintSchema = z
  .object({ ...ImportFindingShape, reason: ImportHintReasonSchema })
  .strict();
export type ImportHint = z.infer<typeof ImportHintSchema>;

// Erklärung je Grund für den Betreiber. Kein Zelleninhalt, nur was zu tun ist.
export const IMPORT_ISSUE_TEXT: Readonly<Record<ImportIssueReason | ImportHintReason, string>> = {
  file_missing: 'Die Datei fehlt im Ordner.',
  file_too_large: 'Die Datei ist zu groß für eine Speisekarte.',
  not_utf8:
    'Die Datei ist nicht in UTF-8 gespeichert. In Excel „Speichern unter“ → Dateityp „CSV UTF-8 (durch Trennzeichen getrennt)“ wählen.',
  null_byte: 'Die Datei enthält ein Nullzeichen; sie ist keine Text-Tabelle.',
  too_many_rows: 'Die Datei hat mehr Zeilen, als eine Speisekarte braucht.',
  too_many_columns: 'Eine Zeile hat mehr Spalten, als die Vorlage kennt.',
  csv_malformed: 'Ein Anführungszeichen ist nicht geschlossen oder steht mitten im Feld.',
  header_mismatch:
    'Die Kopfzeile passt nicht zur Vorlage: Spalte fehlt, ist doppelt oder unbekannt.',
  too_many_issues: `Mehr als ${MAX_IMPORT_ISSUES_PER_SHEET} Fehler; die Prüfung dieser Datei wurde abgebrochen.`,
  no_items: 'Die Datei enthält kein Gericht.',
  sort_order_invalid: 'Die Reihenfolge muss eine ganze Zahl sein.',
  sort_order_duplicate: 'Diese Reihenfolge hat schon eine andere Kategorie.',
  category_duplicate: 'Diese Kategorie steht zweimal in der Liste.',
  category_unknown: 'Diese Kategorie steht nicht in kategorien.csv.',
  size_gap: 'Vor einer gefüllten Größe ist eine Größe leer.',
  name_invalid: 'Der Name fehlt, ist zu lang, enthält Steuerzeichen oder (bei Gruppen) ein Komma.',
  name_duplicate: 'Dieser Name kommt hier zweimal vor (Groß/klein zählt nicht).',
  item_number_invalid: 'Die Nummer ist zu lang oder enthält Steuerzeichen.',
  item_number_duplicate: 'Diese Nummer hat schon ein anderes Gericht (Groß/klein zählt nicht).',
  price_missing: 'Das Gericht hat keinen Preis.',
  price_invalid: 'Der Betrag ist nicht lesbar (Beispiel: 12,50), negativ oder zu groß.',
  price_without_size: 'Preis in einer Größe, die die Kategorie nicht hat.',
  allergen_missing: 'Allergene fehlen; enthält das Gericht keine, „keine“ eintragen.',
  allergen_unknown:
    'Unbekanntes Allergen; erlaubt sind die 14 amtlichen Bezeichnungen, ihre Kurzform oder „keine“.',
  allergen_duplicate: 'Ein Allergen steht zweimal in der Zelle.',
  tax_rate_unknown:
    'Steuersatz fehlt oder ist unbekannt; erlaubt sind 7 % (reduziert) und 19 % (Standard).',
  credit_without_ingredients: 'Ausgleich ohne Zutaten.',
  extras_group_unknown: 'Diese Extras-Gruppe steht nicht in extras.csv.',
  extras_surcharge_missing:
    'Aufpreis fehlt für eine Größe, in der ein Gericht dieser Gruppe einen Preis hat.',
  choice_group_unknown: 'Diese Wahlgruppe steht nicht in pflichtauswahl.csv.',
  too_many_choices: `Mehr als ${MAX_CHOICES_PER_GROUP} Auswahlen in einer Wahlgruppe.`,
  too_many_groups: `Mehr als ${MAX_CHOICE_GROUPS} Wahlgruppen an einem Gericht.`,
  too_many_extras: `Mehr als ${MAX_IMPORT_EXTRAS_PER_ITEM} Extras an einem Gericht.`,
  too_many_ingredients: `Mehr als ${MAX_IMPORT_INGREDIENTS_PER_ITEM} Zutaten an einem Gericht.`,
  too_many_items: `Mehr als ${MAX_IMPORT_ITEMS} Gerichte.`,
  too_many_categories: `Mehr als ${MAX_IMPORT_CATEGORIES} Kategorien.`,
  plan_too_large: `Die Karte ergäbe mehr als ${MAX_IMPORT_PLAN_ELEMENTS} Einträge.`,
  description_ignored: 'Die Beschreibung wird nicht übernommen.',
  additives_ignored: 'Zusatzstoffe werden nicht übernommen.',
  labeling_ignored: 'Die Kennzeichnung wird nicht übernommen.',
  extras_group_unused: 'Kein Gericht verwendet diese Extras-Gruppe.',
  choice_group_unused: 'Kein Gericht verwendet diese Wahlgruppe.',
  item_name_duplicate: 'Ein Gericht gleichen Namens steht schon in dieser Kategorie; gewollt?',
  too_many_hints: `Mehr als ${MAX_IMPORT_ISSUES_PER_SHEET} Hinweise; weitere werden nicht gezeigt.`,
};

// --- Zellregeln ---------------------------------------------------------------------------------------------------

// Vergleichsschlüssel für Namen und Verweise zwischen den Tabellen: ohne Groß/klein und überzählige Leerzeichen, wie
// die Unique-Indizes der Karte. `\s` und `trim` erfassen auch das geschützte Leerzeichen.
export function importLookupKey(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export type ImportAmount =
  | { readonly kind: 'empty' }
  | { readonly kind: 'cents'; readonly cents: Cents }
  | { readonly kind: 'invalid' };

// Euro mit höchstens zwei Nachkommastellen, Komma oder Punkt, optional mit €. Tausenderpunkte gibt es nicht: „1.250“
// wäre mehrdeutig. Umgerechnet wird über den Text, nie über Gleitkomma (1,15 € × 100 ergäbe sonst 114,99…).
const AMOUNT = /^(\d{1,7})(?:[.,](\d{1,2}))?$/;

export function parseImportCents(text: string): ImportAmount {
  let s = text.trim();
  if (s === '') return { kind: 'empty' };
  if (s.endsWith('€')) s = s.slice(0, -1).trimEnd();
  else if (s.startsWith('€')) s = s.slice(1).trimStart();
  const match = AMOUNT.exec(s);
  const euros = match?.[1];
  if (euros === undefined) return { kind: 'invalid' };
  const fraction = (match?.[2] ?? '').padEnd(2, '0');
  return { kind: 'cents', cents: Number(euros) * 100 + Number(fraction) };
}

const REDUCED = new Set(['7%', 'reduziert', 'reduziert (7%)']);
const STANDARD = new Set(['19%', 'standard', 'standard (19%)']);

// `null`: unbekannt oder leer. Einen Standardwert gibt es bewusst nicht, der Steuersatz ist eine Pflichtangabe.
export function parseImportTaxRate(text: string): TaxRate | null {
  const s = importLookupKey(text).replace(/ ?%/g, '%');
  if (REDUCED.has(s)) return 'reduced';
  if (STANDARD.has(s)) return 'standard';
  return null;
}

const ALLERGEN_BY_NAME: ReadonlyMap<string, Allergen> = new Map(
  AllergenSchema.options.flatMap((id) => [
    [importLookupKey(ALLERGEN_LABELS_DE[id]), id],
    [importLookupKey(ALLERGEN_SHORT_NAMES_DE[id]), id],
  ]),
);

// Ausdrücklich ohne Allergene. Eine leere Zelle kann vergessen sein und gilt deshalb nicht als „keine“.
const NO_ALLERGENS = 'keine';

export const ImportAllergenReasonSchema = ImportIssueReasonSchema.extract([
  'allergen_missing',
  'allergen_unknown',
  'allergen_duplicate',
]);

export type ImportAllergens =
  | { readonly ok: true; readonly allergens: readonly Allergen[] }
  | { readonly ok: false; readonly reason: z.infer<typeof ImportAllergenReasonSchema> };

// Kommagetrennt, amtliche Bezeichnung oder Kurzname, Groß/klein egal; „keine“ allein = keine Allergene. Geliefert in
// der Reihenfolge der Liste, wie die Oberfläche sie zeigt.
export function parseImportAllergens(text: string): ImportAllergens {
  const whole = importLookupKey(text);
  if (whole === '') return { ok: false, reason: 'allergen_missing' };
  if (whole === NO_ALLERGENS) return { ok: true, allergens: [] };
  const keys = text.split(',').map(importLookupKey);
  // Nur Trennzeichen ist so leer wie eine leere Zelle; ein leeres Stück zwischen Allergenen ist ein Tippfehler.
  if (keys.every((key) => key === '')) return { ok: false, reason: 'allergen_missing' };
  const found = new Set<Allergen>();
  for (const key of keys) {
    if (key === '') return { ok: false, reason: 'allergen_unknown' };
    const id = ALLERGEN_BY_NAME.get(key);
    if (id === undefined) return { ok: false, reason: 'allergen_unknown' };
    if (found.has(id)) return { ok: false, reason: 'allergen_duplicate' };
    found.add(id);
  }
  return { ok: true, allergens: AllergenSchema.options.filter((id) => found.has(id)) };
}

// --- Plan ----------------------------------------------------------------------------------------------------------

// Steuer-, Format- und Richtungszeichen (Zeilenumbruch, Nullbreite, Umkehr der Schreibrichtung) haben in keinem Namen
// der importierten Karte etwas verloren; dieselbe Regel wie für Adressen und Kontaktnamen. Die Kern-Schemas der
// Kartenpflege bleiben hier unberührt, die Regel liegt zusätzlich auf den Plan-Feldern. Sie prüft den Rohtext, bevor das
// Feld-Schema Ränder wegschneidet, damit ein Zeilenumbruch am Rand abgelehnt und nicht still entfernt wird. Danach steht
// der Name in zusammengesetzter Form (NFC), damit „ä“ nur auf eine Weise vorkommt und Vergleiche stimmen.
function plain<T extends z.ZodType<string, string>>(schema: T) {
  return z
    .string()
    .regex(NO_CONTROL_OR_FORMAT_CHARS)
    .transform((text) => text.normalize('NFC'))
    .pipe(schema);
}

// Name einer Extras- oder Wahlgruppe in der Tabelle. Der Name einer Extras-Gruppe wird nicht gespeichert, er verbindet
// nur die Tabellen; vereinheitlicht wird er wie der Name einer Wahlgruppe.
export const ImportGroupLabelSchema = plain(MenuChoiceNameSchema).refine(
  (name) => !name.includes(','),
  { message: 'a group name cannot contain a comma' },
);

const lowerUnique = (names: readonly string[]): boolean =>
  new Set(names.map((n) => n.toLowerCase())).size === names.length;

// Herkunft eines Elements: Blatt und Excel-Zeile.
export const ImportSourceSchema = z
  .object({ sheet: ImportSheetSchema, row: z.number().int().min(2) })
  .strict();
export type ImportSource = z.infer<typeof ImportSourceSchema>;

// Platz der Größe in ihrer Kategorie ab 0; `null` ist der Einheitspreis eines Gerichts ohne Größen.
const SizeIndexSchema = z
  .number()
  .int()
  .min(0)
  .max(MAX_IMPORT_SIZES - 1)
  .nullable();

// Felder aus denselben Schemas wie die Kern-Befehle der Kartenpflege: Was der Plan annimmt, nehmen auch sie an.
export const PlannedVariantSchema = z
  .object({ size_index: SizeIndexSchema, price_cents: SizePriceSchema.shape.price_cents })
  .strict();
export type PlannedVariant = z.infer<typeof PlannedVariantSchema>;

export const PlannedSurchargeSchema = z
  .object({
    size_index: SizeIndexSchema,
    surcharge_cents: OptionSurchargeSchema.shape.surcharge_cents,
  })
  .strict();
export type PlannedSurcharge = z.infer<typeof PlannedSurchargeSchema>;

export const PlannedExtraSchema = z
  .object({
    source: ImportSourceSchema,
    name: plain(MenuOptionCreateFields.name),
    surcharges: z.array(PlannedSurchargeSchema).min(1).max(MAX_IMPORT_SIZES),
  })
  .strict();
export type PlannedExtra = z.infer<typeof PlannedExtraSchema>;

export const PlannedIngredientSchema = z
  .object({
    name: plain(IngredientNameSchema),
    credit_cents: CreateMenuItemIngredientInputSchema.shape.credit_cents,
  })
  .strict();
export type PlannedIngredient = z.infer<typeof PlannedIngredientSchema>;

export const PlannedChoiceSchema = z
  .object({
    source: ImportSourceSchema,
    name: plain(NewMenuChoiceSchema.shape.name),
    surcharge_cents: NewMenuChoiceSchema.shape.surcharge_cents,
  })
  .strict();
export type PlannedChoice = z.infer<typeof PlannedChoiceSchema>;

// Je Gruppe jeder Name einmal, wie `NewMenuChoicesSchema`.
export const PlannedChoiceGroupSchema = z
  .object({
    source: ImportSourceSchema,
    name: plain(ChoiceGroupCreateFields.name),
    choices: z.array(PlannedChoiceSchema).min(1).max(MAX_CHOICES_PER_GROUP),
  })
  .strict()
  .refine((g) => lowerUnique(g.choices.map((c) => c.name)), {
    message: 'choice names must be unique in a group',
  });
export type PlannedChoiceGroup = z.infer<typeof PlannedChoiceGroupSchema>;

type VariantShape = { readonly size_index: number | null };

// Genau ein Einheitspreis, oder Preise in Größen, jede höchstens einmal.
function variantsWellFormed(variants: readonly VariantShape[]): boolean {
  const indices = variants.map((v) => v.size_index);
  if (indices.includes(null)) return indices.length === 1;
  return new Set(indices).size === indices.length;
}

// Jedes Extra hat genau einen Aufpreis je Preis des Gerichts.
function surchargesMatchVariants(item: {
  readonly variants: readonly VariantShape[];
  readonly extras: readonly { readonly surcharges: readonly VariantShape[] }[];
}): boolean {
  const wanted = item.variants.map((v) => v.size_index);
  return item.extras.every(
    (e) =>
      e.surcharges.length === wanted.length &&
      wanted.every((k) => e.surcharges.some((s) => s.size_index === k)),
  );
}

export const PlannedItemSchema = z
  .object({
    source: ImportSourceSchema,
    name: plain(CreateMenuItemFields.name),
    item_number: plain(ItemNumberSchema).nullable(),
    tax_rate: CreateMenuItemFields.tax_rate,
    allergens: AllergensSchema,
    variants: z.array(PlannedVariantSchema).min(1).max(MAX_IMPORT_SIZES),
    ingredients: z.array(PlannedIngredientSchema).max(MAX_IMPORT_INGREDIENTS_PER_ITEM),
    extras: z.array(PlannedExtraSchema).max(MAX_IMPORT_EXTRAS_PER_ITEM),
    choice_groups: z.array(PlannedChoiceGroupSchema).max(MAX_CHOICE_GROUPS),
  })
  .strict()
  .refine((i) => variantsWellFormed(i.variants), { message: 'variants must be well formed' })
  .refine(surchargesMatchVariants, { message: 'each extra needs one surcharge per variant' })
  // Je Gericht jeder Name einmal, wie die Unique-Indizes der Karte.
  .refine((i) => lowerUnique(i.ingredients.map((x) => x.name)), {
    message: 'ingredient names must be unique per item',
  })
  .refine((i) => lowerUnique(i.extras.map((x) => x.name)), {
    message: 'extra names must be unique per item',
  })
  .refine((i) => lowerUnique(i.choice_groups.map((x) => x.name)), {
    message: 'choice group names must be unique per item',
  });
export type PlannedItem = z.infer<typeof PlannedItemSchema>;

// Ohne Größen hat jedes Gericht genau den Einheitspreis, mit Größen nur Preise in vorhandenen Größen.
function pricesFitSizes(category: {
  readonly sizes: readonly string[];
  readonly items: readonly { readonly variants: readonly VariantShape[] }[];
}): boolean {
  const count = category.sizes.length;
  return category.items.every((item) =>
    item.variants.every((v) =>
      count === 0 ? v.size_index === null : v.size_index !== null && v.size_index < count,
    ),
  );
}

export const PlannedCategorySchema = z
  .object({
    source: ImportSourceSchema,
    name: plain(MenuCategoryNameSchema),
    sizes: z.array(plain(MenuSizeNameSchema)).max(MAX_IMPORT_SIZES),
    items: z.array(PlannedItemSchema).max(MAX_IMPORT_ITEMS),
  })
  .strict()
  .refine((c) => lowerUnique(c.sizes), { message: 'size names must be unique per category' })
  .refine(pricesFitSizes, { message: 'prices must fit the sizes of the category' });
export type PlannedCategory = z.infer<typeof PlannedCategorySchema>;

type PlanShape = {
  readonly categories: readonly {
    readonly name: string;
    readonly sizes: readonly unknown[];
    readonly items: readonly {
      readonly item_number: string | null;
      readonly ingredients: readonly unknown[];
      readonly extras: readonly unknown[];
      readonly choice_groups: readonly { readonly choices: readonly unknown[] }[];
    }[];
  }[];
};

// Was ein Import anlegt, gezählt. Zugleich die Nutzlast von `menu.imported` (ADR 0057): nur Anzahlen, keine Namen.
const CountSchema = z.number().int().nonnegative();
export const MenuImportCountsSchema = z
  .object({
    categories: CountSchema,
    sizes: CountSchema,
    items: CountSchema,
    ingredients: CountSchema,
    extras: CountSchema,
    choice_groups: CountSchema,
    choices: CountSchema,
  })
  .strict();
export type MenuImportCounts = z.infer<typeof MenuImportCountsSchema>;

export function countMenuImport(plan: PlanShape): MenuImportCounts {
  const items = plan.categories.flatMap((c) => c.items);
  const groups = items.flatMap((i) => i.choice_groups);
  return {
    categories: plan.categories.length,
    sizes: plan.categories.reduce((n, c) => n + c.sizes.length, 0),
    items: items.length,
    ingredients: items.reduce((n, i) => n + i.ingredients.length, 0),
    extras: items.reduce((n, i) => n + i.extras.length, 0),
    choice_groups: groups.length,
    choices: groups.reduce((n, g) => n + g.choices.length, 0),
  };
}

export function countMenuImportElements(counts: MenuImportCounts): number {
  return Object.values(counts).reduce((n, c) => n + c, 0);
}

function planWithinLimits(plan: PlanShape): boolean {
  const counts = countMenuImport(plan);
  return (
    counts.items >= 1 &&
    counts.items <= MAX_IMPORT_ITEMS &&
    countMenuImportElements(counts) <= MAX_IMPORT_PLAN_ELEMENTS
  );
}

// Kategorienamen und Nummern sind je Restaurant eindeutig, verglichen wie die Unique-Indizes der Karte.
function uniqueAcrossPlan(plan: PlanShape): boolean {
  const names = plan.categories.map((c) => importLookupKey(c.name));
  const numbers = plan.categories
    .flatMap((c) => c.items.map((i) => i.item_number))
    .filter((n) => n !== null)
    .map((n) => n.toLowerCase());
  return new Set(names).size === names.length && new Set(numbers).size === numbers.length;
}

// Geordnet: Kategorien nach Reihenfolge, Gerichte und Extras in Zeilenfolge, Gruppen in der Folge am Gericht.
export const MenuImportPlanSchema = z
  .object({ categories: z.array(PlannedCategorySchema).min(1).max(MAX_IMPORT_CATEGORIES) })
  .strict()
  .refine(planWithinLimits, { message: 'a plan needs one item and stays within the limits' })
  .refine(uniqueAcrossPlan, { message: 'category names and item numbers must be unique' });
export type MenuImportPlan = z.infer<typeof MenuImportPlanSchema>;

// Nutzlast von `menu.imported`: die Anzahlen und optional der SHA-256 der vier Dateien (Hex, klein), damit sich der
// Eintrag einer aufbewahrten Quelle zuordnen lässt. Berechnet wird der Hash beim Aufrufer.
export const MenuImportedPayloadSchema = z
  .object({
    ...MenuImportCountsSchema.shape,
    source_sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .strict();
export type MenuImportedPayload = z.infer<typeof MenuImportedPayloadSchema>;

// Der Inhalt der vier Dateien als Bytes; welche fehlen, entscheidet der Plan. Auch ein Node-Buffer ist ein Uint8Array.
const FileBytesSchema = z.custom<Uint8Array>((value) => value instanceof Uint8Array);

export const MenuImportFilesSchema = z
  .object({
    'kategorien.csv': FileBytesSchema.optional(),
    'gerichte.csv': FileBytesSchema.optional(),
    'extras.csv': FileBytesSchema.optional(),
    'pflichtauswahl.csv': FileBytesSchema.optional(),
  })
  .strict();
export type MenuImportFiles = z.infer<typeof MenuImportFilesSchema>;

// Herkunft eines Imports für `source_sha256`: SHA-256 über die vier Dateien in fester Reihenfolge (kategorien, gerichte,
// extras, pflichtauswahl), je Datei 8 Byte Länge (big endian) und dann ihre Bytes; eine fehlende Datei hat die Länge 0.
// Die Länge trennt die Dateien, sonst ergäbe ein Byte am Ende der einen denselben Hash wie am Anfang der nächsten. Über
// Web Crypto, damit das Paket ohne Node-Module auskommt.
export async function menuImportSourceSha256(files: MenuImportFiles): Promise<string> {
  const parts = ImportSheetSchema.options.map((sheet) => files[sheet] ?? new Uint8Array());
  const total = parts.reduce((n, p) => n + 8 + p.byteLength, 0);
  const joined = new Uint8Array(total);
  const view = new DataView(joined.buffer);
  let offset = 0;
  for (const part of parts) {
    view.setBigUint64(offset, BigInt(part.byteLength));
    joined.set(part, offset + 8);
    offset += 8 + part.byteLength;
  }
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', joined));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}
