import { existsSync } from 'node:fs';
import { join } from 'node:path';

// Ohne gebaute App wuerde der Server nur 404 ausliefern und am Tablet waere unklar, warum. Deshalb
// scheitert der Start laut, mit dem Hinweis auf den Build.
export function assertBuiltApp(dir: string): void {
  if (!existsSync(join(dir, 'index.html'))) {
    throw new Error(
      'Gebaute Staff-App fehlt (index.html nicht gefunden) — zuerst `pnpm --filter @fluvo/web-staff build`.',
    );
  }
}
