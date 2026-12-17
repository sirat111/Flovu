import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { runStandaloneDemo } from './demo-standalone.js';
import { demoVoiceIntake } from './demo-voice-intake-section.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur der Abschnitt zum Schalter der KI-Annahme, für `pnpm demo:voice-intake:throwaway`: Die volle Vorführung liest die
// Umgebungsdatei, die es in der Wegwerf-Datenbank nicht gibt.
runStandaloneDemo('KI-Annahme an/aus', demoVoiceIntake);
