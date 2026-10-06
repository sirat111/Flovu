import { z } from 'zod';

// Die 14 Allergene nach LMIV / EU-VO 1169/2011 Anhang II (AP-018, Entscheidung Sirat 2026-10-06:
// feste Liste, kein Freitext). Code-Bezeichner Englisch (K5 `menu_items.allergens`). String-Literal-
// Union aus dem Schema; die Aenderung der Allergene darf nur der Inhaber (Rechte-Guard im Kern), mit
// Warnung + Protokoll (FA-12).
export const AllergenSchema = z.enum([
  'gluten',
  'crustaceans',
  'eggs',
  'fish',
  'peanuts',
  'soybeans',
  'milk',
  'nuts',
  'celery',
  'mustard',
  'sesame',
  'sulphites',
  'lupin',
  'molluscs',
]);
export type Allergen = z.infer<typeof AllergenSchema>;

// Liste der Allergene eines Artikels — ohne Dubletten (Set-Semantik je Artikel): dasselbe Allergen
// darf nicht zweimal vorkommen.
export const AllergensSchema = z
  .array(AllergenSchema)
  .refine((list) => new Set(list).size === list.length, {
    message: 'allergens must not contain duplicates',
  });
export type Allergens = z.infer<typeof AllergensSchema>;
