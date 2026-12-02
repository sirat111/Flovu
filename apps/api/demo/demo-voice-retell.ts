import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { runStandaloneDemo } from './demo-standalone.js';
import { demoVoiceRetell } from './demo-voice-retell-section.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur der Abschnitt zum Retell-Eingang des Anrufmanagers KI, für `pnpm demo:voice-retell:throwaway`: Die volle
// Vorführung liest die Umgebungsdatei, die es in der Wegwerf-Datenbank nicht gibt.
runStandaloneDemo('Anrufmanager KI: Retell-Eingang', demoVoiceRetell);
