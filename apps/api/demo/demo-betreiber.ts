import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { demoOperatorDirectory } from './demo-operator-directory.js';
import { demoOperatorSignIn } from './demo-operator-sign-in.js';
import { runStandaloneDemo } from './demo-standalone.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur die Abschnitte des Betreiber-Bereichs der Vorfuehrung — Anmeldung (ADR 0071) und Verzeichnis der Restaurants
// (ADR 0069) —, fuer `pnpm demo:betreiber:throwaway`.
runStandaloneDemo('Betreiber-Bereich', async (migrator, ui) => {
  await demoOperatorSignIn(migrator, ui);
  await demoOperatorDirectory(migrator, ui);
});
