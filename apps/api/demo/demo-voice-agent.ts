import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { runStandaloneDemo } from './demo-standalone.js';
import { demoVoiceAgent } from './demo-voice-agent-section.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur der Abschnitt zur Einrichtung der Telefon-KI aus der Speisekarte, für `pnpm demo:voice-agent:throwaway`: Die
// volle Vorführung liest die Umgebungsdatei, die es in der Wegwerf-Datenbank nicht gibt.
runStandaloneDemo('Anrufmanager KI: Einrichtung aus der Speisekarte', demoVoiceAgent);
