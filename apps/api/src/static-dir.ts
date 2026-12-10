import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Ohne gebaute App wuerde der Server nur 404 ausliefern und am Tablet waere unklar, warum. Deshalb
// scheitert der Start laut, mit dem Hinweis auf den Build. Die Meldung nennt nie einen Pfad. Neben der Seite
// braucht jede App ihre Buendel unter `assets/`: Ein Build, der nur `index.html` hinterlaesst (abgebrochen, falsch
// kopiert), lieferte sonst eine leere Seite aus.

interface BuiltApp {
  readonly name: string;
  readonly filter: string;
}

const STAFF_APP: BuiltApp = { name: 'Staff-App', filter: '@fluvo/web-staff' };
const OPERATOR_APP: BuiltApp = { name: 'Betreiber-App', filter: '@fluvo/web-operator' };

function hasFilledAssets(dir: string): boolean {
  const assets = join(dir, 'assets');
  return existsSync(assets) && statSync(assets).isDirectory() && readdirSync(assets).length > 0;
}

function assertBuilt(dir: string, app: BuiltApp): void {
  const build = `zuerst \`pnpm --filter ${app.filter} build\``;
  if (!existsSync(join(dir, 'index.html'))) {
    throw new Error(`Gebaute ${app.name} fehlt (index.html nicht gefunden) — ${build}.`);
  }
  if (!hasFilledAssets(dir)) {
    throw new Error(`Gebaute ${app.name} unvollstaendig (assets fehlt oder ist leer) — ${build}.`);
  }
}

export function assertBuiltApp(dir: string): void {
  assertBuilt(dir, STAFF_APP);
}

// Die Betreiber-App wird nur gebraucht, wenn der Betreiber-Bereich an ist (ADR 0071 Punkt 1); sonst bekaeme der
// Betreiber-Name nur 404, ohne dass klar waere, warum.
export function assertBuiltApps(dirs: {
  readonly staff: string;
  readonly operator?: string;
}): void {
  assertBuiltApp(dirs.staff);
  if (dirs.operator !== undefined) assertBuilt(dirs.operator, OPERATOR_APP);
}
