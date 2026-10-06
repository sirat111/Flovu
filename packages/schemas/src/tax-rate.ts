import { z } from 'zod';

// Steuersatz je Artikel (AP-018, Entscheidung Sirat 2026-10-06, K5 `menu_items.tax_rate`). Im
// Piloten `standard` (19 %) und `reduced` (7 %). String-Literal-Union aus dem Schema (kein freier
// String, kein Prozentwert); die konkrete Zuordnung Satz → Basispunkte liegt im Kern (Rechenkern).
export const TaxRateSchema = z.enum(['standard', 'reduced']);
export type TaxRate = z.infer<typeof TaxRateSchema>;
