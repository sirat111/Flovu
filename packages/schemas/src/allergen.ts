import { z } from 'zod';

// Die 14 Allergene nach LMIV / EU-VO 1169/2011 Anhang II als feste Liste, kein Freitext. Aendern darf
// sie nur der Inhaber, mit Warnung und Protokoll (FA-12).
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

// Ohne Dubletten: dasselbe Allergen darf je Artikel nicht zweimal vorkommen.
export const AllergensSchema = z
  .array(AllergenSchema)
  // Mehr als die Liste hat, kann es ohne Dublette nicht geben; die Grenze greift vor der Dublettenpruefung.
  .max(AllergenSchema.options.length)
  .refine((list) => new Set(list).size === list.length, {
    message: 'allergens must not contain duplicates',
  });
export type Allergens = z.infer<typeof AllergensSchema>;
