import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { runStandaloneDemo } from './demo-standalone.js';
import { demoVoiceAfterCall } from './demo-voice-after-call-section.js';
import { demoVoiceAgentSync } from './demo-voice-agent-sync-section.js';
import { demoVoiceAgent } from './demo-voice-agent-section.js';
import { demoVoiceInbound } from './demo-voice-inbound-section.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur die Abschnitte zur Telefon-KI aus der Speisekarte, für die `…:throwaway`-Skripte: Die volle Vorführung liest die
// Umgebungsdatei, die es in der Wegwerf-Datenbank nicht gibt. Ohne Argument die Einrichtung aus der Karte
// (`pnpm demo:voice-agent:throwaway`), mit `--sync` der Abgleich mit Retell (`pnpm demo:voice-agent-sync:throwaway`),
// mit `--after-call` die Nachkontrolle nach dem Anruf (`pnpm demo:voice-after-call:throwaway`), mit `--inbound` die
// Entscheidung vor dem Abheben samt Notfall-Agent (`pnpm demo:voice-inbound:throwaway`).
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--sync') {
  runStandaloneDemo('Anrufmanager KI: Abgleich mit Retell', demoVoiceAgentSync);
} else if (args.length === 1 && args[0] === '--after-call') {
  runStandaloneDemo('Telefon-KI: Nachkontrolle nach dem Anruf', demoVoiceAfterCall);
} else if (args.length === 1 && args[0] === '--inbound') {
  runStandaloneDemo('Telefon-KI: Entscheidung vor dem Abheben', demoVoiceInbound);
} else if (args.length === 0) {
  runStandaloneDemo('Anrufmanager KI: Einrichtung aus der Speisekarte', demoVoiceAgent);
} else {
  process.stderr.write('Aufruf: demo-voice-agent.ts [--sync | --after-call | --inbound]\n');
  process.exitCode = 2;
}
