import { z } from 'zod';
import { MenuCategorySchema, MenuItemSchema, MenuOptionSchema } from '../menu.js';
import { MAX_CHOICE_GROUPS } from '../create-order.js';
import {
  addRepeatedSizeIssues,
  addSurchargeIssues,
  choiceListOf,
  OrderingMenuChoiceGroupSchema,
  OrderingMenuChoiceSchema,
  OrderingMenuItemSchema,
  OrderingMenuSurchargeSchema,
  OrderingMenuVariantSchema,
} from './menu-reads.js';

// Oeffentliche Antwortform der Karte fuer die Website (ADR 0078 Punkt 5 und 6): Kategorien → Artikel mit
// Beschreibung, Allergenen und „momentan aus" → Groessen mit Preis → Extras mit Aufpreis je Groesse → Pflicht-Auswahl
// mit Aufpreis (ADR 0055). Nur Anzeige, kein Auswaehlen: ohne „Ohne"-Zutaten. Ohne `tenant_id`, Steuersatz, Archiv-
// und Sortierfelder und ohne die Liste fehlgepflegter Artikel. Eine Kennung traegt nur die Groesse, weil der Aufpreis
// eines Extras sich auf sie bezieht. Zusatzstoffe fuehrt die Karte nicht (Q88). Felder kommen aus den Karten-Schemas.

// Namen ohne Gross/klein, wie der Unique-Index der Datenbank sie vergleicht (Migration 0032): Ohne Kennung ist der
// Name das Einzige, woran ein Gast eine Wahl unterscheidet.
function repeatedNames(names: readonly string[]): number[] {
  const seen = new Set<string>();
  const repeated: number[] = [];
  names.forEach((name, index) => {
    const key = name.toLowerCase();
    if (seen.has(key)) repeated.push(index);
    seen.add(key);
  });
  return repeated;
}

export const PublicMenuChoiceSchema = OrderingMenuChoiceSchema.omit({ id: true }).strict();
export type PublicMenuChoice = z.infer<typeof PublicMenuChoiceSchema>;

export const PublicMenuChoiceGroupSchema = OrderingMenuChoiceGroupSchema.pick({ name: true })
  .extend({
    choices: choiceListOf(PublicMenuChoiceSchema),
  })
  .strict()
  .superRefine((group, ctx) => {
    for (const index of repeatedNames(group.choices.map((c) => c.name))) {
      ctx.addIssue({
        code: 'custom',
        path: ['choices', index, 'name'],
        message: 'choice listed twice',
      });
    }
  });
export type PublicMenuChoiceGroup = z.infer<typeof PublicMenuChoiceGroupSchema>;

// Groesse und Aufpreis wie auf der Karte der Annahme: Aendert sich dort die Form, zieht die oeffentliche Karte mit.
export const PublicMenuVariantSchema = OrderingMenuVariantSchema;
export type PublicMenuVariant = z.infer<typeof PublicMenuVariantSchema>;

export const PublicMenuOptionSchema = MenuOptionSchema.pick({ name: true })
  // Ohne jeden Aufpreis waere das Extra bei keiner Groesse bestellbar (`price_missing`); dann steht es nicht hier.
  .extend({ surcharges: z.array(OrderingMenuSurchargeSchema).min(1).readonly() })
  .strict();
export type PublicMenuOption = z.infer<typeof PublicMenuOptionSchema>;

export const PublicMenuItemSchema = MenuItemSchema.pick({
  name: true,
  available: true,
  allergens: true,
})
  .extend({
    // Wie gespeichert, ohne Trim; `null` = Artikel ohne Nummer.
    item_number: OrderingMenuItemSchema.shape.item_number,
    // `null` = keine Beschreibung; leerer Text oder nur Leerraum ist keine, damit die Seite nur eine Form des Fehlens
    // kennt. Text mit Inhalt bleibt wie gespeichert.
    description: MenuItemSchema.shape.description
      .unwrap()
      .refine((text) => text.trim() !== '', { message: 'blank description' })
      .nullable(),
    variants: z.array(PublicMenuVariantSchema).min(1).readonly(),
    options: z.array(PublicMenuOptionSchema).readonly(),
    // Leer heisst: Das Gericht hat keine Pflicht-Auswahl.
    choice_groups: z.array(PublicMenuChoiceGroupSchema).max(MAX_CHOICE_GROUPS).readonly(),
  })
  .strict()
  .superRefine((item, ctx) => {
    for (const index of repeatedNames(item.choice_groups.map((g) => g.name))) {
      ctx.addIssue({
        code: 'custom',
        path: ['choice_groups', index, 'name'],
        message: 'group listed twice',
      });
    }
    addRepeatedSizeIssues(item.variants, ctx);
    addSurchargeIssues(item, ctx);
  });
export type PublicMenuItem = z.infer<typeof PublicMenuItemSchema>;

export const PublicMenuCategorySchema = MenuCategorySchema.pick({ name: true })
  .extend({ items: z.array(PublicMenuItemSchema).min(1).readonly() })
  .strict();
export type PublicMenuCategory = z.infer<typeof PublicMenuCategorySchema>;

export const PublicMenuSchema = z
  .object({ categories: z.array(PublicMenuCategorySchema).readonly() })
  .strict();
export type PublicMenu = z.infer<typeof PublicMenuSchema>;
