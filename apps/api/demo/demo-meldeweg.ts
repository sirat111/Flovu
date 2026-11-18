import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { demoErrorReport } from './demo-error-report.js';
import { runStandaloneDemo } from './demo-standalone.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur der Abschnitt „Fehler-Meldeweg“ der Vorfuehrung (ADR 0060), fuer `pnpm demo:meldeweg:throwaway`.
runStandaloneDemo('Fehler im Betrieb sichtbar machen', demoErrorReport);
