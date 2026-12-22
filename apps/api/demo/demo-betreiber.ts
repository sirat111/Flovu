import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { demoOperatorAccess } from './demo-operator-access.js';
import { demoOperatorBillingDetails } from './demo-operator-billing-details.js';
import { demoOperatorContract } from './demo-operator-contract.js';
import { demoOperatorDirectory } from './demo-operator-directory.js';
import { demoOperatorPriceList } from './demo-operator-price-list.js';
import { demoOperatorSignIn } from './demo-operator-sign-in.js';
import { runStandaloneDemo } from './demo-standalone.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur die Abschnitte des Betreiber-Bereichs der Vorfuehrung — Anmeldung (ADR 0071), Verzeichnis der Restaurants,
// Preisliste, Rechnungsdaten und Vertrag (ADR 0069) und Zugriff auf den Betrieb eines Restaurants (ADR 0075) —, fuer
// `pnpm demo:betreiber:throwaway`.
runStandaloneDemo('Betreiber-Bereich', async (migrator, ui) => {
  await demoOperatorSignIn(migrator, ui);
  await demoOperatorDirectory(migrator, ui);
  await demoOperatorPriceList(ui);
  await demoOperatorBillingDetails(migrator, ui);
  await demoOperatorContract(migrator, ui);
  await demoOperatorAccess(migrator, ui);
});
