import { RETELL_SIGNATURE_HEADER } from '@fluvo/schemas';
import type { VoiceProvider } from '../../voice-provider.js';
import { parseRetellFunctionCall, readRetellCallEvent } from './parse.js';
import { verifyRetellSignature } from './signature.js';

// Adapter fuer Retell hinter `VoiceProvider`. Die API-Schluessel sind Geheimnisse: nur im Speicher des Servers, nie in
// einer Logzeile, Antwort oder Fehlermeldung.

// So lange wartet Retell auf die Antwort eines Funktionsaufrufs; die Einrichtung des Agenten bei Retell traegt diesen
// Wert je Funktion ein. Die harte Frist des Servers liegt deutlich darunter, damit die Uebergabe an einen Menschen
// Retell noch erreicht, bevor Retell selbst aufgibt.
export const RETELL_FUNCTION_TIMEOUT_MS = 5_000;

export interface RetellProviderConfig {
  // Mindestens ein Schluessel; mehrere waehrend eines Schluesselwechsels.
  readonly apiKeys: readonly string[];
}

// Ohne Schluessel liesse sich keine Anfrage annehmen; ein Adapter, der alles abweist, saehe aber eingeschaltet aus.
export function createRetellProvider(config: RetellProviderConfig): VoiceProvider {
  if (config.apiKeys.length === 0) {
    throw new Error('Retell-Adapter ohne API-Schlüssel: mindestens ein Schlüssel ist nötig.');
  }
  const keys = [...config.apiKeys];
  return {
    name: 'retell',
    verifyRequest: (rawBody, headers, now) =>
      verifyRetellSignature({ rawBody, header: headers[RETELL_SIGNATURE_HEADER], keys, now }),
    readCallEvent: readRetellCallEvent,
    parseFunctionCall: parseRetellFunctionCall,
  };
}

export { computeRetellSignature, verifyRetellSignature } from './signature.js';
export { callerPhoneOf, parseRetellFunctionCall, readRetellCallEvent } from './parse.js';
