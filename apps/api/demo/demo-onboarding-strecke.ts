import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { demoOnboarding } from './demo-onboarding.js';
import { runStandaloneDemo } from './demo-standalone.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur der Abschnitt der Vorfuehrung zur Onboarding-Strecke (Erfassungsvorlage bis Testbestellung), fuer
// `pnpm demo:onboarding:throwaway`.
runStandaloneDemo('Onboarding-Strecke (Vorlage bis Testbestellung)', demoOnboarding);
