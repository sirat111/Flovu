import { z } from 'zod';
import { OfferItemRoleSchema } from './offer.js';

// Stammdaten der Kombi-Angebote (ADR 0065, Nachtrag 2026-11-19), wie die Datenbank sie haelt (Migration 0045). Das
// Angebot selbst ist eine Zeile von `offers` mit der Art `combo` (offer.ts); hier stehen seine Bestandteile, die
// Gerichte ihrer Auswahl und die inklusiven Belaege. `tenant_id` ist eine reine DB-Spalte und steht hier nicht, ebenso
// `offer_kind` am Bestandteil: Die Spalte ist immer `combo` und dient nur dem Fremdschluessel, der einen Bestandteil
// an eine Kombi bindet.

// Ein Bestandteil: `quantity` Stueck („2 Pizzen" = 2), je Stueck `included_topping_count` Belaege inklusive. Die
// Auswahl hat dieselbe Form wie beim Tagespreis: Mit `category_id` gilt er fuer die Gerichte der Kategorie (mit
// `size_id` nur deren Groesse) ausser den `exclude`-Zeilen, ohne `category_id` fuer die `include`-Zeilen.
// `sort_order` ordnet die Bestandteile einer Kombi, unter den nicht entfernten jede Stelle einmal.
export const OfferComboComponentSchema = z
  .object({
    id: z.uuid(),
    offer_id: z.uuid(),
    sort_order: z.number().int().nonnegative(),
    quantity: z.number().int().min(1),
    included_topping_count: z.number().int().nonnegative(),
    category_id: z.uuid().nullable(),
    size_id: z.uuid().nullable(),
    archived_at: z.iso.datetime().nullable(),
  })
  .strict()
  .refine((component) => component.size_id === null || component.category_id !== null, {
    message: 'size needs a category',
    path: ['size_id'],
  });
export type OfferComboComponent = z.infer<typeof OfferComboComponentSchema>;

// Ein Gericht der Auswahl eines Bestandteils; `size_id` leer heisst: jede Groesse des Gerichts.
export const OfferComboComponentItemSchema = z
  .object({
    id: z.uuid(),
    component_id: z.uuid(),
    item_id: z.uuid(),
    size_id: z.uuid().nullable(),
    role: OfferItemRoleSchema,
    archived_at: z.iso.datetime().nullable(),
  })
  .strict();
export type OfferComboComponentItem = z.infer<typeof OfferComboComponentItemSchema>;

// Wann zwei Namen denselben Belag meinen: zugeschnitten, NFC (ein zerlegtes „ä" ist dasselbe wie ein
// zusammengesetztes), klein. `toLowerCase` statt `toLocaleLowerCase`, damit das Ergebnis nicht von der Locale des
// Rechners abhaengt. Gespeichert wird der Name in genau dieser Form; so prueft der eindeutige Index der Datenbank
// dieselbe Gleichheit wie die Rechnung, ohne `lower()` der Datenbank, das anders klein schreiben kann als JavaScript.
export function normalizeToppingName(name: string): string {
  return name.trim().normalize('NFC').toLowerCase();
}

// Ein inklusiver Belag verweist ueber den Namen auf Extras der Karte; den Aufpreis eines Mehr-Belags nimmt die
// Rechnung weiter aus der Karte. Angenommen wird nur ein nicht leerer, bereits normalisierter Name, wie
// `offer_combo_included_toppings_name_ck`; eine Laengengrenze gehoert an die Eingabe des Befehls.
export const IncludedToppingNameSchema = z
  .string()
  .min(1)
  .refine((name) => normalizeToppingName(name) === name, 'name is not normalized');

export const OfferComboIncludedToppingSchema = z
  .object({
    id: z.uuid(),
    component_id: z.uuid(),
    name: IncludedToppingNameSchema,
    archived_at: z.iso.datetime().nullable(),
  })
  .strict();
export type OfferComboIncludedTopping = z.infer<typeof OfferComboIncludedToppingSchema>;
