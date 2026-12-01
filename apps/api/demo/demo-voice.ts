import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { runStandaloneDemo } from './demo-standalone.js';
import { demoVoiceChecks } from './demo-voice-checks.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur der Abschnitt zu den Prüf-Funktionen des Anrufmanagers KI, für `pnpm demo:voice:throwaway`: Die volle
// Vorführung liest die Umgebungsdatei, die es in der Wegwerf-Datenbank nicht gibt.
runStandaloneDemo('Anrufmanager KI: Prüf-Funktionen', demoVoiceChecks);
