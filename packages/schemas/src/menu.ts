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

// Extra zu einem Gericht (AP-021, K5, Runde 54/55). KEIN Preisfeld am Extra — der Aufpreis haengt an
// der Groesse und steht je Paar (Extra × Variante) in `MenuOptionVariantPriceSchema`. `archived_at` ist
// „entfernt = archiviert" (null = aktiv), die Karten-Leseabfrage filtert Archiviertes heraus.
export const MenuOptionSchema = z
  .object({
    id: z.uuid(),
    item_id: z.uuid(),
    name: z.string().min(1),
    // Pflicht: die Spalte ist NOT NULL DEFAULT 0 — die gelesene Zeile traegt immer eine sort_order
    // (die deterministische Snapshot-Ordnung haengt daran), also ist `optional` hier irrefuehrend.
    sort_order: z.number().int(),
    archived_at: z.iso.datetime().nullable(),
  })
  .strict();
export type MenuOption = z.infer<typeof MenuOptionSchema>;

// Aufpreis eines Extras je Variante (AP-021). Ein direkter Wert je Paar (`option_id`, `variant_id`) —
// kein Faktor, keine Staffel (Runde 54). `item_id` wird mitgefuehrt, damit Extra UND Variante auf DB-
// Ebene an denselben Artikel gebunden sind (dreispaltige Fremdschluessel). `surcharge_cents` ist der je
// Einheit aufgeloeste, nicht-negative Betrag; `createOrder` friert ihn in `order_items` ein.
export const MenuOptionVariantPriceSchema = z
  .object({
    id: z.uuid(),
    item_id: z.uuid(),
    option_id: z.uuid(),
    variant_id: z.uuid(),
    surcharge_cents: NonNegativeCentsSchema,
  })
  .strict();
export type MenuOptionVariantPrice = z.infer<typeof MenuOptionVariantPriceSchema>;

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
