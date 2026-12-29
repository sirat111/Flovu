import { z } from 'zod';
import { MenuCategorySchema, MenuItemSchema, MenuOptionSchema } from '../menu.js';
import { MAX_CHOICE_GROUPS } from '../create-order.js';
import { normalizeDistrict } from '../delivery-zone.js';
import { NonNegativeCentsSchema } from '../money.js';
import { TimeZoneSchema } from '../tenant.js';
import { OpeningNowSchema } from './day-summary.js';
import { DeliveryPlaceSchema } from './delivery-reads.js';
import {
  addRepeatedSizeIssues,
  addSurchargeIssues,
  addRepeatedExtraIssues,
  choiceListOf,
  duplicates,
  OrderingMenuChoiceGroupSchema,
  OrderingMenuChoiceSchema,
  OrderingMenuItemSchema,
  OrderingMenuOptionSchema,
  OrderingMenuSurchargeSchema,
  OrderingMenuVariantSchema,
} from './menu-reads.js';

// Oeffentliche Antwortform der Karte fuer die Website (ADR 0078 Punkt 5 und 6): Kategorien → Artikel mit
// Beschreibung, Allergenen und „momentan aus" → Groessen mit Preis → Extras mit Aufpreis je Groesse → Pflicht-Auswahl
// mit Aufpreis (ADR 0055), dazu Liefergebiete, Oeffnungszustand und Zeitzone (ADR 0081 Punkt 4).
//
// Kennungen tragen genau die Eintraege, die eine Bestellung nennt: Artikel, Groesse, Extra, Wahlgruppe und Wahl, nicht
// die Kategorie. Ohne „Ohne"-Zutaten, `tenant_id`, Steuersatz, Archiv- und Sortierfelder und ohne die Liste
// fehlgepflegter Artikel. Preise und Gebuehren sind Anzeige: Was eine Bestellung kostet, rechnet der Server.
// Zusatzstoffe fuehrt die Karte nicht (Q88). Felder kommen aus den Karten-Schemas.

// Namen ohne Gross/klein, wie der Unique-Index der Datenbank sie vergleicht (Migration 0032): Der Gast unterscheidet
// Wahlen und Gruppen allein am Namen.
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

// Wahl, Groesse und Aufpreis wie auf der Karte der Annahme: Aendert sich dort die Form, zieht die oeffentliche Karte mit.
export const PublicMenuChoiceSchema = OrderingMenuChoiceSchema;
export type PublicMenuChoice = z.infer<typeof PublicMenuChoiceSchema>;

export const PublicMenuChoiceGroupSchema = OrderingMenuChoiceGroupSchema.pick({
  id: true,
  name: true,
})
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

export const PublicMenuVariantSchema = OrderingMenuVariantSchema;
export type PublicMenuVariant = z.infer<typeof PublicMenuVariantSchema>;

export const PublicMenuOptionSchema = MenuOptionSchema.pick({ name: true })
  // Ohne jeden Aufpreis waere das Extra bei keiner Groesse bestellbar (`price_missing`); dann steht es nicht hier.
  .extend({
    id: OrderingMenuOptionSchema.shape.id,
    surcharges: z.array(OrderingMenuSurchargeSchema).min(1).readonly(),
  })
  .strict();
export type PublicMenuOption = z.infer<typeof PublicMenuOptionSchema>;

export const PublicMenuItemSchema = MenuItemSchema.pick({
  name: true,
  available: true,
  allergens: true,
})
  .extend({
    id: OrderingMenuItemSchema.shape.id,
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
    addRepeatedExtraIssues(item.options, ctx);
    addSurchargeIssues(item, ctx);
  });
export type PublicMenuItem = z.infer<typeof PublicMenuItemSchema>;

export const PublicMenuCategorySchema = MenuCategorySchema.pick({ name: true })
  .extend({ items: z.array(PublicMenuItemSchema).min(1).readonly() })
  .strict();
export type PublicMenuCategory = z.infer<typeof PublicMenuCategorySchema>;

// Ein Liefergebiet, wie die Annahme es anbietet (`DeliveryPlaceSchema`), mit Gebuehr und Mindestbestellwert. Ohne
// Kennung der Zone: Bestellt wird mit PLZ und Name als Ortsteil, die Zone und was sie kostet bestimmt der Server.
export const PublicDeliveryAreaSchema = DeliveryPlaceSchema.pick({ name: true, postal_code: true })
  .extend({
    delivery_fee_cents: NonNegativeCentsSchema,
    // Gilt fuer den Warenwert ohne Gebuehr (FA-01).
    min_order_cents: NonNegativeCentsSchema,
  })
  .strict();
export type PublicDeliveryArea = z.infer<typeof PublicDeliveryAreaSchema>;

export const PublicMenuSchema = z
  .object({
    categories: z.array(PublicMenuCategorySchema).readonly(),
    // Leer heisst: Das Restaurant liefert nicht (nur Abholung).
    delivery_areas: z.array(PublicDeliveryAreaSchema).readonly(),
    // `open_until` ist schon Uhrzeit des Restaurants; `reopens_at` ist UTC und wird in `timezone` angezeigt.
    opening: OpeningNowSchema,
    timezone: TimeZoneSchema,
  })
  .strict()
  .superRefine((menu, ctx) => {
    const itemIds = menu.categories.flatMap((c) => c.items.map((i) => i.id));
    for (const index of duplicates(itemIds)) {
      ctx.addIssue({
        code: 'custom',
        path: ['categories'],
        message: `item listed twice (${index})`,
      });
    }
    // Der Gast waehlt ein Gebiet nach dem Namen, verglichen wie die Zuordnung der Adresse.
    const areaNames = menu.delivery_areas.map((area) => normalizeDistrict(area.name) ?? '');
    for (const index of duplicates(areaNames)) {
      ctx.addIssue({
        code: 'custom',
        path: ['delivery_areas', index, 'name'],
        message: 'area listed twice',
      });
    }
  });
export type PublicMenu = z.infer<typeof PublicMenuSchema>;
