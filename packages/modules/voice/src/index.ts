// Modul `voice`: die Pruef-Funktionen des Kerns als Antworten an eine KI am Telefon. Der Kern rechnet und fragt ab, das
// Modul formuliert die Saetze. Dazu der Adapter des Telefon-Anbieters hinter `VoiceProvider` (Regel 10) und das
// Festhalten der Anrufe in `voice_calls`. Es importiert nur Kern, Schemas und Datenbank.

export { tenantCheckPort, type OrderCheckPort } from './check-port.js';
export {
  errorClassOf,
  handOverAnswer,
  handleCheckCall,
  type CheckCall,
  type CheckCallContext,
  type CheckCallDeps,
} from './handle-check-call.js';
export { speakMenuItemCheck } from './speech/menu-item.js';
export { speakOrderQuoteCheck } from './speech/order-quote.js';
export { speakAddressCheck } from './speech/address.js';
export { speakOpeningCheck } from './speech/opening.js';
export { speakCustomerCheck } from './speech/customer.js';
export type {
  VoiceCallEventReading,
  VoiceProvider,
  VoiceRequestHeaders,
} from './voice-provider.js';
export {
  createRetellProvider,
  RETELL_FUNCTION_TIMEOUT_MS,
  computeRetellSignature,
  verifyRetellSignature,
  callerPhoneOf,
  parseRetellFunctionCall,
  readRetellCallEvent,
  type RetellProviderConfig,
  buildRetellSetup,
  checkRetellSetup,
  RETELL_MODEL,
  RETELL_TEMPLATE_VERSION,
} from './providers/retell/index.js';
export { recordCallStarted, recordCallEnded } from './call-log.js';
export { registerVoiceAgent, type RegisterVoiceAgentInput } from './register-agent.js';
export { revokeVoiceAgent, type RevokeVoiceAgentInput } from './revoke-agent.js';
export {
  agentSpecFingerprint,
  agentSpecOf,
  readAgentSpec,
  type AgentSpecInput,
  type ReadAgentSpecOptions,
} from './agent-spec.js';
