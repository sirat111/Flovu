// ERLAUBT (Gegenprobe für test/module-boundary.test.ts): Die Website importiert @fluvo/schemas, den einzigen Repo-Weg
// einer Oberfläche, über den Paket-Eingang und über den Unterpfad `site`.
import { ALLERGEN_LABELS_DE } from '@fluvo/schemas';
import { PublicMenuSchema } from '@fluvo/schemas/site';

export const allowedValue = `site darf das: ${PublicMenuSchema.description ?? 'menu'} ${Object.keys(ALLERGEN_LABELS_DE).length}`;
