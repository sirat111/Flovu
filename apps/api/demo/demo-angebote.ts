import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { demoOffers } from './demo-offers.js';
import { runStandaloneDemo } from './demo-standalone.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur die Abschnitte zu den Angeboten der Vorfuehrung (ADR 0065: Tagespreis und Kombi), fuer
// `pnpm demo:angebote:throwaway`.
runStandaloneDemo('Angebote (Tagespreis und Kombi)', demoOffers);
