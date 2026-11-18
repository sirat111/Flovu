import { z } from 'zod';

// Geld ist immer eine Ganzzahl in Cent, nie Gleitkomma. Bewusst ein reiner `number`-Alias ohne
// Branding: die Ganzzahligkeit sichern das Schema an der Grenze und die DB-Spalte.
export type Cents = number;

// 0 ist erlaubt, z. B. fuer eine Gratis-Beilage.
export const NonNegativeCentsSchema = z.number().int().nonnegative();

// Ein Preis, der etwas kostet: mindestens ein Cent.
export const PositiveCentsSchema = z.number().int().positive();
