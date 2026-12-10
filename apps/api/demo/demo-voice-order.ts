import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { runStandaloneDemo } from './demo-standalone.js';
import { demoVoiceOrder } from './demo-voice-order-section.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur der Abschnitt „Bestellung nach dem Ja“, für `pnpm demo:voice-order:throwaway`: Die volle Vorführung liest die
// Umgebungsdatei, die es in der Wegwerf-Datenbank nicht gibt.
runStandaloneDemo('Anrufmanager KI: Bestellung nach dem Ja', demoVoiceOrder);
