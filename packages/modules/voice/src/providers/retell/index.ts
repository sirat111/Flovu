import { RETELL_SIGNATURE_HEADER } from '@fluvo/schemas';
import type { VoiceProvider } from '../../voice-provider.js';
import { readRetellInboundCall, retellInboundResponse } from './inbound.js';
import { parseRetellFunctionCall, readRetellCallEvent } from './parse.js';
import { verifyRetellSignature } from './signature.js';

// Adapter fuer Retell hinter `VoiceProvider`. Die API-Schluessel sind Geheimnisse: nur im Speicher des Servers, nie in
// einer Logzeile, Antwort oder Fehlermeldung.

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
    readInboundCall: readRetellInboundCall,
    inboundResponse: retellInboundResponse,
  };
}

export { computeRetellSignature, verifyRetellSignature } from './signature.js';
export { callerPhoneOf, parseRetellFunctionCall, readRetellCallEvent } from './parse.js';
export { readRetellInboundCall, retellInboundResponse } from './inbound.js';
export {
  buildRetellSetup,
  menuNamesLeftOut,
  menuNamesPromptChars,
  checkRetellSetup,
  RETELL_MODEL,
  TEMPLATE_VERSION as RETELL_TEMPLATE_VERSION,
  buildFallbackSetup,
  checkFallbackSetup,
  FALLBACK_TEMPLATE_VERSION as RETELL_FALLBACK_TEMPLATE_VERSION,
  type FallbackSetupExpectation,
} from './template/index.js';
