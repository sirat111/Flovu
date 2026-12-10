import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { demoOperatorSignIn } from './demo-operator-sign-in.js';
import { runStandaloneDemo } from './demo-standalone.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur der Abschnitt „Betreiber-Anmeldung“ der Vorfuehrung (ADR 0071), fuer `pnpm demo:betreiber:throwaway`.
runStandaloneDemo('Betreiber-Anmeldung', demoOperatorSignIn);
