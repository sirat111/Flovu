import { z } from 'zod';
import { AllergensSchema } from './allergen.js';
import { NonNegativeCentsSchema } from './money.js';
import { TaxRateSchema } from './tax-rate.js';

// Speisekarten-Schemas (AP-018, K5). Eine Definition je Datenform; Typ per z.infer. Durchgehend
// snake_case wie DB-Spalten und die uebrigen Schemas. `.strict()` an jeder Form — keine stillen
// Extra-Daten. Zeitpunkte als ISO-String in UTC.

// Die eine Karte je Tenant ([FEST 3]); `version` ist die Cache-Marke fuer Voice-Prompt/Offline.
export const MenuSchema = z
  .object({
    id: z.uuid(),
    version: z.number().int().positive(),
    updated_at: z.iso.datetime(),
  })
  .strict();
export type Menu = z.infer<typeof MenuSchema>;

export const MenuCategorySchema = z
  .object({
    id: z.uuid(),
    menu_id: z.uuid(),
    name: z.string().min(1),
    sort_order: z.number().int().optional(),
  })
  .strict();
export type MenuCategory = z.infer<typeof MenuCategorySchema>;

// Groesse/Variante eines Artikels. Der Preis kommt IMMER aus der Variante (Ganzzahl in Cent) — der
// Artikel selbst traegt keinen Preis (Runde 55, [FEST 9]).
export const MenuItemVariantSchema = z
  .object({
    id: z.uuid(),
    item_id: z.uuid(),
    name: z.string().min(1),
    price_cents: NonNegativeCentsSchema,
    sort_order: z.number().int().optional(),
  })
  .strict();
export type MenuItemVariant = z.infer<typeof MenuItemVariantSchema>;

// Gericht. KEIN Preisfeld am Artikel (keine zweite Preis-Wahrheit). `tax_rate`/`allergens` aendert
// nur der Inhaber (Rechte-Guard im Kern); `available` ist „momentan aus"; `archived_at` ist
// „entfernt = archiviert" (null = aktiv), die Karten-Leseabfrage filtert Archiviertes heraus.
export const MenuItemSchema = z
  .object({
    id: z.uuid(),
    category_id: z.uuid(),
    name: z.string().min(1),
    description: z.string().optional(),
    tax_rate: TaxRateSchema,
    allergens: AllergensSchema,
    available: z.boolean(),
    archived_at: z.iso.datetime().nullable(),
    sort_order: z.number().int().optional(),
  })
  .strict();
export type MenuItem = z.infer<typeof MenuItemSchema>;
