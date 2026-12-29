import { z } from 'zod';
import {
  MAX_ITEM_NUMBER_LENGTH,
  MenuCategorySchema,
  MenuItemIngredientSchema,
  MenuItemSchema,
  MenuItemVariantSchema,
  MenuOptionSchema,
  MenuOptionVariantPriceSchema,
} from '../menu.js';
import { MAX_CHOICE_GROUPS, MAX_CHOICES_PER_GROUP } from '../create-order.js';
import { NonNegativeCentsSchema } from '../money.js';
import { StoredIdSchema } from './read-shared.js';
import { CONTROL_OR_FORMAT } from '../text-rules.js';

// Lesewege der Annahme zum Bestellen: die Karte (`GET /menu`) und die Artikelsuche
// (`POST /menu/search`). Ohne Allergene und Beschreibung (Q17) und ohne Steuersatz —
// die Annahme braucht zum Erfassen nur, was sie auswaehlt. Felder kommen aus den Karten-Schemas.

// --- Karte -----------------------------------------------------------------------------------------

// Ausgabe wie gespeichert: ohne die Trim-Umformung der Eingabe (`ItemNumberSchema`), damit die Antwort
// genau den Wert zeigt, den die Karte fuehrt. `null` = Artikel ohne Nummer.
const ItemNumberOutputSchema = z.string().min(1).max(MAX_ITEM_NUMBER_LENGTH).nullable();

export const OrderingMenuVariantSchema = MenuItemVariantSchema.pick({
  name: true,
  price_cents: true,
})
  .extend({ id: StoredIdSchema })
  .strict();
export type OrderingMenuVariant = z.infer<typeof OrderingMenuVariantSchema>;

// Aufpreis eines Extras fuer eine Groesse. Fehlt eine Groesse, ist dieses Paar nicht bestellbar (wie
// `price_missing` beim Anlegen) — nie still 0 EUR. Die oeffentliche Karte zeigt dieselbe Form.
export const OrderingMenuSurchargeSchema = MenuOptionVariantPriceSchema.pick({
  surcharge_cents: true,
})
  .extend({ variant_id: StoredIdSchema })
  .strict();

export const OrderingMenuOptionSchema = MenuOptionSchema.pick({ name: true })
  .extend({ id: StoredIdSchema, surcharges: z.array(OrderingMenuSurchargeSchema).readonly() })
  .strict();
export type OrderingMenuOption = z.infer<typeof OrderingMenuOptionSchema>;

// Der Ausgleich ist nur Anzeige: Was abgezogen wird, nennt allein die Rechnung (ADR 0049 Punkt 6).
export const OrderingMenuIngredientSchema = MenuItemIngredientSchema.pick({
  name: true,
  credit_cents: true,
})
  .extend({ id: StoredIdSchema })
  .strict();
export type OrderingMenuIngredient = z.infer<typeof OrderingMenuIngredientSchema>;

// Pflicht-Auswahl am Gericht (ADR 0055): eine Wahlgruppe mit ihren aktiven Optionen. Eine Gruppe ohne Option bietet
// die Karte nicht an; das Gericht steht dann unter `incomplete`.
export const OrderingMenuChoiceSchema = z
  .object({ id: StoredIdSchema, name: z.string().min(1), surcharge_cents: NonNegativeCentsSchema })
  .strict();
export type OrderingMenuChoice = z.infer<typeof OrderingMenuChoiceSchema>;

// Huelle der Wahlen einer Gruppe, fuer die Annahme und die oeffentliche Karte gleich: mindestens eine, hoechstens so
// viele, wie eine Bestellung annimmt.
export function choiceListOf<T extends z.ZodType>(choice: T) {
  return z.array(choice).min(1).max(MAX_CHOICES_PER_GROUP).readonly();
}
export const OrderingMenuChoiceGroupSchema = z
  .object({
    id: StoredIdSchema,
    name: z.string().min(1),
    choices: choiceListOf(OrderingMenuChoiceSchema),
  })
  .strict();
export type OrderingMenuChoiceGroup = z.infer<typeof OrderingMenuChoiceGroupSchema>;

export function duplicates(ids: readonly string[]): number[] {
  const seen = new Set<string>();
  const repeated: number[] = [];
  ids.forEach((value, index) => {
    if (seen.has(value)) repeated.push(index);
    seen.add(value);
  });
  return repeated;
}

// Regeln an Groessen, Extras und Aufpreisen eines Artikels, fuer die Annahme und die oeffentliche Karte gleich: Eine
// Groesse und ein Extra stehen hoechstens einmal da; ein Aufpreis gilt nur fuer eine Groesse desselben Artikels, je Groesse hoechstens einer.
export function addRepeatedSizeIssues(
  variants: readonly { readonly id: string }[],
  ctx: z.core.$RefinementCtx,
): void {
  for (const index of duplicates(variants.map((v) => v.id))) {
    ctx.addIssue({
      code: 'custom',
      path: ['variants', index, 'id'],
      message: 'size listed twice',
    });
  }
}

export function addRepeatedExtraIssues(
  options: readonly { readonly id: string }[],
  ctx: z.core.$RefinementCtx,
): void {
  for (const index of duplicates(options.map((o) => o.id))) {
    ctx.addIssue({
      code: 'custom',
      path: ['options', index, 'id'],
      message: 'extra listed twice',
    });
  }
}

export function addSurchargeIssues(
  item: {
    readonly variants: readonly { readonly id: string }[];
    readonly options: readonly {
      readonly surcharges: readonly { readonly variant_id: string }[];
    }[];
  },
  ctx: z.core.$RefinementCtx,
): void {
  const sizes = new Set(item.variants.map((v) => v.id));
  item.options.forEach((option, optionIndex) => {
    const priced = new Set<string>();
    option.surcharges.forEach((surcharge, surchargeIndex) => {
      const path = ['options', optionIndex, 'surcharges', surchargeIndex, 'variant_id'];
      if (!sizes.has(surcharge.variant_id)) {
        ctx.addIssue({ code: 'custom', path, message: 'surcharge for a size of another item' });
      } else if (priced.has(surcharge.variant_id)) {
        ctx.addIssue({ code: 'custom', path, message: 'second surcharge for the same size' });
      }
      priced.add(surcharge.variant_id);
    });
  });
}

export const OrderingMenuItemSchema = MenuItemSchema.pick({ name: true, available: true })
  .extend({
    id: StoredIdSchema,
    item_number: ItemNumberOutputSchema,
    // Ein Artikel ohne Groesse steht nicht hier, sondern unter `incomplete`.
    variants: z.array(OrderingMenuVariantSchema).min(1).readonly(),
    options: z.array(OrderingMenuOptionSchema).readonly(),
    // Leer heisst: Fuer dieses Gericht ist keine Zutat festgelegt.
    ingredients: z.array(OrderingMenuIngredientSchema).readonly(),
    // Je Gruppe genau eine Wahl ist Pflicht. Ein Lesestand von vor der Wahl kennt keine (ADR 0051, 0055).
    choice_groups: z
      .array(OrderingMenuChoiceGroupSchema)
      .max(MAX_CHOICE_GROUPS)
      .readonly()
      .default([]),
  })
  .strict()
  .superRefine((item, ctx) => {
    addRepeatedSizeIssues(item.variants, ctx);
    addRepeatedExtraIssues(item.options, ctx);
    for (const index of duplicates(item.ingredients.map((i) => i.id))) {
      ctx.addIssue({
        code: 'custom',
        path: ['ingredients', index, 'id'],
        message: 'ingredient listed twice',
      });
    }
    addSurchargeIssues(item, ctx);
  });
export type OrderingMenuItem = z.infer<typeof OrderingMenuItemSchema>;

export const OrderingMenuCategorySchema = MenuCategorySchema.pick({ name: true })
  .extend({ id: StoredIdSchema, items: z.array(OrderingMenuItemSchema).min(1).readonly() })
  .strict();
export type OrderingMenuCategory = z.infer<typeof OrderingMenuCategorySchema>;

// Fehlpflege kippt die Karte nicht: ein Artikel, der sich nicht anbieten laesst, faellt einzeln heraus
// und steht nur mit ID und Grund hier, damit die Pflege ihn findet. Ein Extra ohne Aufpreis fuer eine
// Groesse bleibt bei den anderen Groessen waehlbar und wird ebenfalls gemeldet.
export const IncompleteMenuItemSchema = z.discriminatedUnion('problem', [
  z.object({ item_id: StoredIdSchema, problem: z.literal('no_size') }).strict(),
  z.object({ item_id: StoredIdSchema, problem: z.literal('invalid_item') }).strict(),
  // Eine Wahlgruppe ohne aktive Option (ADR 0055): Die Pflicht-Auswahl liesse sich nicht treffen.
  z.object({ item_id: StoredIdSchema, problem: z.literal('no_choice') }).strict(),
  z
    .object({
      item_id: StoredIdSchema,
      option_id: StoredIdSchema,
      problem: z.literal('surcharge_missing'),
    })
    .strict(),
  // Ein kaputt gepflegtes Extra faellt einzeln heraus; der Artikel bleibt ohne dieses Extra.
  z
    .object({
      item_id: StoredIdSchema,
      option_id: StoredIdSchema,
      problem: z.literal('invalid_option'),
    })
    .strict(),
  // Eine kaputt gepflegte Zutat faellt einzeln heraus; das Gericht bleibt ohne sie bestellbar.
  z
    .object({
      item_id: StoredIdSchema,
      ingredient_id: StoredIdSchema,
      problem: z.literal('invalid_ingredient'),
    })
    .strict(),
  // Eine kaputt gepflegte Kategorie nimmt ihre Artikel von der Karte, nicht die Karte.
  z
    .object({
      item_id: StoredIdSchema,
      category_id: StoredIdSchema,
      problem: z.literal('invalid_category'),
    })
    .strict(),
]);
export type IncompleteMenuItem = z.infer<typeof IncompleteMenuItemSchema>;

// Eindeutiger Schluessel eines Eintrags — auch fuer das einmalige Log der Route.
export function incompleteMenuItemKey(entry: IncompleteMenuItem): string {
  if ('option_id' in entry) return `${entry.item_id}:${entry.option_id}:${entry.problem}`;
  if ('ingredient_id' in entry) return `${entry.item_id}:${entry.ingredient_id}:${entry.problem}`;
  return `${entry.item_id}:${entry.problem}`;
}

export const OrderingMenuSchema = z
  .object({
    categories: z.array(OrderingMenuCategorySchema).readonly(),
    incomplete: z.array(IncompleteMenuItemSchema).readonly(),
  })
  .strict()
  .superRefine((menu, ctx) => {
    for (const index of duplicates(menu.categories.map((c) => c.id))) {
      ctx.addIssue({
        code: 'custom',
        path: ['categories', index, 'id'],
        message: 'category listed twice',
      });
    }
    const listed = menu.categories.flatMap((c) => c.items.map((i) => i.id));
    for (const index of duplicates(listed)) {
      ctx.addIssue({
        code: 'custom',
        path: ['categories'],
        message: `item listed twice (${index})`,
      });
    }
    const onMenu = new Set(listed);
    menu.incomplete.forEach((entry, index) => {
      // Ein herausgefallener Artikel steht nicht zugleich auf der Karte; ein fehlender Aufpreis nur zu
      // einem Artikel darauf. Ein kaputtes Extra oder eine kaputte Zutat kann zu beiden gehoeren.
      if (entry.problem === 'invalid_option' || entry.problem === 'invalid_ingredient') return;
      const expectedOnMenu = entry.problem === 'surcharge_missing';
      if (onMenu.has(entry.item_id) !== expectedOnMenu) {
        ctx.addIssue({
          code: 'custom',
          path: ['incomplete', index, 'item_id'],
          message: expectedOnMenu ? 'extra of an item not on the menu' : 'left out but listed',
        });
      }
    });
    for (const index of duplicates(menu.incomplete.map(incompleteMenuItemKey))) {
      ctx.addIssue({
        code: 'custom',
        path: ['incomplete', index],
        message: 'incomplete entry listed twice',
      });
    }
  });
export type OrderingMenu = z.infer<typeof OrderingMenuSchema>;

// --- Pflege ----------------------------------------------------------------------------------------

// Was die Pflege-Ansicht des Inhabers zusaetzlich zur Karte braucht (`GET /menu/maintenance`): alle Kategorien,
// auch leere, zum Anlegen, die von der Karte genommenen Gerichte mit Groessen und Preisen in Cent zum
// Wiederherstellen und Steuersatz und Allergene der Gerichte auf der Karte. Die bestellbare Karte selbst liest sie
// ueber `GET /menu`, wie die Annahme (Regel 9); dort bleiben Allergene und Steuersatz weg (Q17).
// Groesse einer Kategorie in der Pflege (ADR 0054). `priced_items`: Gerichte mit Preis in dieser Groesse;
// `sole_items`: Gerichte auf der Karte, fuer die sie der einzige Preis ist (Entfernen waere dann abgelehnt). Fehlen
// die Zahlen (aelterer Server), sind sie unbekannt, nicht 0.
export const MaintenanceSizeSchema = z
  .object({
    id: StoredIdSchema,
    name: z.string().min(1),
    priced_items: z.number().int().nonnegative().optional(),
    sole_items: z.number().int().nonnegative().optional(),
  })
  .strict();
export type MaintenanceSize = z.infer<typeof MaintenanceSizeSchema>;

export const MaintenanceCategorySchema = MenuCategorySchema.pick({ name: true })
  .extend({
    id: StoredIdSchema,
    // In der Reihenfolge der Kategorie; leer heisst: Jedes Gericht hat einen Einheitspreis. Fehlt die Liste (aelterer
    // Server), sind keine Groessen bekannt.
    sizes: z.array(MaintenanceSizeSchema).readonly().optional(),
    // Gerichte in der Kategorie, auch die von der Karte genommenen: Nur eine leere laesst sich entfernen. Fehlt die Zahl
    // (aelterer Server), ist sie unbekannt, nicht 0; dann entscheidet allein der Server.
    item_count: z.number().int().nonnegative().optional(),
  })
  .strict();
export type MaintenanceCategory = z.infer<typeof MaintenanceCategorySchema>;

export const ArchivedMenuItemSchema = MenuItemSchema.pick({ name: true })
  .extend({
    id: StoredIdSchema,
    item_number: ItemNumberOutputSchema,
    category_id: StoredIdSchema,
    archived_at: z.iso.datetime(),
    variants: z.array(OrderingMenuVariantSchema).readonly(),
    // Die aktiven Extras: Wer dem Gericht einen Preis gibt, nennt ihre Aufpreise mit (ADR 0054 Nachtrag). Fehlt die
    // Liste (aelterer Server), ist kein Extra bekannt.
    options: z
      .array(MenuOptionSchema.pick({ name: true }).extend({ id: StoredIdSchema }).strict())
      .readonly()
      .optional(),
  })
  .strict();
export type ArchivedMenuItem = z.infer<typeof ArchivedMenuItemSchema>;

// Ein entferntes Extra, das der Inhaber wiederherstellen kann: nur Name und ID; die Aufpreise kommen mit dem
// Wiederherstellen zurueck auf die Karte.
export const RemovedMenuOptionSchema = MenuOptionSchema.pick({ name: true })
  .extend({ id: StoredIdSchema })
  .strict();
export type RemovedMenuOption = z.infer<typeof RemovedMenuOptionSchema>;

// Eine leere Allergenliste heisst „ohne Allergen-Angabe", nicht „frei von Allergenen".
export const MaintenanceItemSchema = MenuItemSchema.pick({ tax_rate: true, allergens: true })
  .extend({
    id: StoredIdSchema,
    // Fehlt die Liste (aelterer Server), ist kein entferntes Extra bekannt.
    removed_options: z.array(RemovedMenuOptionSchema).readonly().default([]),
    // Welche Groesse der Kategorie welcher Preis (Variante) ist; ein Einheitspreis steht hier nicht. Fehlt die Liste
    // (aelterer Server), ist keine Zuordnung bekannt.
    sizes: z
      .array(z.object({ variant_id: StoredIdSchema, size_id: StoredIdSchema }).strict())
      .readonly()
      .optional(),
  })
  .strict();
export type MaintenanceItem = z.infer<typeof MaintenanceItemSchema>;

export const MenuMaintenanceSchema = z
  .object({
    categories: z.array(MaintenanceCategorySchema).readonly(),
    archived: z.array(ArchivedMenuItemSchema).readonly(),
    // Fehlt die Liste (aelterer Server), ist zu keinem Gericht etwas bekannt; die Seite behauptet dann nichts.
    items: z.array(MaintenanceItemSchema).readonly().default([]),
  })
  .strict();
export type MenuMaintenance = z.infer<typeof MenuMaintenanceSchema>;

// --- Suche -----------------------------------------------------------------------------------------

export const MAX_MENU_QUERY_LENGTH = 50;
// Obergrenze der Rohlaenge vor jeder weiteren Pruefung: ein riesiger Body wird nicht erst Zeichen fuer
// Zeichen untersucht.
const MAX_RAW_MENU_QUERY_LENGTH = 200;
// Steuer- und Formatzeichen (`CONTROL_OR_FORMAT`) haben in einem Suchbegriff nichts verloren; abgelehnt statt still
// entfernt.

// Der Begriff steht nur im Body, nie in Pfad oder Query (ADR 0038).
export const MenuSearchBodySchema = z
  .object({
    query: z
      .string()
      .max(MAX_RAW_MENU_QUERY_LENGTH)
      .refine((raw) => !CONTROL_OR_FORMAT.test(raw), { message: 'control or format character' })
      .transform((raw) => raw.trim())
      .pipe(z.string().min(1).max(MAX_MENU_QUERY_LENGTH)),
  })
  .strict();
export type MenuSearchBody = z.infer<typeof MenuSearchBodySchema>;

export const MenuItemSuggestionSchema = z
  .object({
    item_id: StoredIdSchema,
    name: MenuItemSchema.shape.name,
    item_number: ItemNumberOutputSchema,
    // „aus" sieht die Annahme schon im Vorschlag.
    available: MenuItemSchema.shape.available,
  })
  .strict();
export type MenuItemSuggestion = z.infer<typeof MenuItemSuggestionSchema>;

export const MenuSearchResponseSchema = z
  .object({ suggestions: z.array(MenuItemSuggestionSchema).readonly() })
  .strict();
export type MenuSearchResponse = z.infer<typeof MenuSearchResponseSchema>;
