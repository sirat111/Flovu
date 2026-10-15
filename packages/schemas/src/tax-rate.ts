import { z } from 'zod';

// `standard` (19 %) und `reduced` (7 %) als Kategorie statt Prozentwert; die Zuordnung zu Basispunkten
// liegt an einer Stelle im Kern (price.ts).
export const TaxRateSchema = z.enum(['standard', 'reduced']);
export type TaxRate = z.infer<typeof TaxRateSchema>;
