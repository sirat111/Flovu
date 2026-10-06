import { z } from 'zod';

// Geld ist IMMER eine Ganzzahl in Cent ([FEST], typescript.md) — nie Gleitkomma. Typname `Cents`.
// Bewusst ein reiner `number`-Alias (kein Branding): Rechenkerne im Kern arbeiten mit Ganzzahlen,
// die Ganzzahligkeit sichert das Schema an der Grenze bzw. die DB-Spalte.
export type Cents = number;

// Preis als nicht-negative Ganzzahl in Cent (0 erlaubt, z. B. Gratis-Beilage; negativ nie).
export const NonNegativeCentsSchema = z.number().int().nonnegative();
