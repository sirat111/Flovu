import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { demoOperatorAccess } from './demo-operator-access.js';
import { demoOperatorDirectory } from './demo-operator-directory.js';
import { demoOperatorSignIn } from './demo-operator-sign-in.js';
import { runStandaloneDemo } from './demo-standalone.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur die Abschnitte des Betreiber-Bereichs der Vorfuehrung — Anmeldung (ADR 0071), Verzeichnis der Restaurants
// (ADR 0069) und Zugriff auf den Betrieb eines Restaurants (ADR 0075) —, fuer `pnpm demo:betreiber:throwaway`.
runStandaloneDemo('Betreiber-Bereich', async (migrator, ui) => {
  await demoOperatorSignIn(migrator, ui);
  await demoOperatorDirectory(migrator, ui);
  await demoOperatorAccess(migrator, ui);
});
