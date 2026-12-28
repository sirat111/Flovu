// Modul `voice`: die Pruef-Funktionen des Kerns als Antworten an eine KI am Telefon. Der Kern rechnet und fragt ab, das
// Modul formuliert die Saetze. Dazu der Adapter des Telefon-Anbieters hinter `VoiceProvider` (Regel 10) und das
// Festhalten der Anrufe in `voice_calls`. Es importiert nur Kern, Schemas und Datenbank.

export {
  tenantCheckPort,
  QuoteRejectionMismatchError,
  type CallUnavailable,
  type CheckCallContext,
  type OrderCallUnavailable,
  type OrderCheckPort,
  type OrderSeal,
  type OrderSealing,
  type QuoteCallUnavailable,
  type QuoteSeal,
  type TenantCheckPortOptions,
} from './check-port.js';
export { createCallRepeats, type CallRepeats, type CallRepeatsStore } from './call-repeats.js';
export type { EscalationRequest } from './escalation-args.js';
export {
  checkAnswerBySchema,
  errorClassOf,
  handOverAnswer,
  handleFunctionCall,
  type CheckCall,
  type CheckCallDeps,
  type OrderCallPending,
} from './handle-check-call.js';
export { recordIntakePause, type RecordIntakePauseResult } from './record-intake-pause.js';
export { speakCreateOrderCheck } from './speech/create-order.js';
export { speakMenuItemCheck } from './speech/menu-item.js';
export { speakOrderQuoteCheck } from './speech/order-quote.js';
export {
  speakReadBack,
  speakSavedQuoteCheck,
  summaryPartsOf,
  type ReadBack,
} from './speech/quote-summary.js';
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
  computeRetellSignature,
  verifyRetellSignature,
  callerPhoneOf,
  parseRetellFunctionCall,
  readRetellCallEvent,
  readRetellInboundCall,
  retellInboundResponse,
  type RetellProviderConfig,
  buildRetellSetup,
  menuNamesLeftOut,
  menuNamesPromptChars,
  checkRetellSetup,
  RETELL_MODEL,
  RETELL_TEMPLATE_VERSION,
  buildFallbackSetup,
  checkFallbackSetup,
  RETELL_FALLBACK_TEMPLATE_VERSION,
  type FallbackSetupExpectation,
} from './providers/retell/index.js';
export {
  recordCallStarted,
  recordCallEndedDiscardingQuotes,
  recordWebhookDecision,
  readWebhookDecision,
  type WebhookDecisionResult,
} from './call-log.js';
export {
  acceptWithFallback,
  acceptWithOrder,
  decideInbound,
  isPausedByDevice,
  type InboundState,
} from './inbound-decision.js';
export { registerVoiceAgent, type RegisterVoiceAgentInput } from './register-agent.js';
export { revokeVoiceAgent, type RevokeVoiceAgentInput } from './revoke-agent.js';
export {
  agentSpecFingerprint,
  agentSpecFrameFingerprint,
  agentSpecOf,
  promptNamesOf,
  AgentSpecInvalidError,
  readAgentSpec,
  type AgentSpecInput,
  type ReadAgentSpecOptions,
} from './agent-spec.js';
export {
  fallbackAgentSpecFingerprint,
  fallbackAgentSpecFrameFingerprint,
  fallbackAgentSpecOf,
  readFallbackAgentSpec,
  type FallbackAgentSpecInput,
  type ReadFallbackAgentSpecOptions,
  type ReadTransferNumber,
} from './fallback-agent-spec.js';
export type {
  VoiceAgentAdmin,
  VoiceAgentAdminFailure,
  VoiceAgentAdminResult,
  VoiceAgentLeftovers,
  VoiceAgentLiveResult,
  VoiceAgentRef,
  VoiceFallbackAgentAdmin,
  WriteDraftOptions,
} from './agent-admin.js';
export {
  createRetellAgentAdmin,
  createRetellFallbackAgentAdmin,
  createRetellClient,
  RETELL_ADMIN_BASE_URL,
  type RetellAgentAdminConfig,
  type RetellClient,
} from './providers/retell/admin.js';
export { createVoiceAgent } from './create-agent.js';
export {
  combineSyncResults,
  shouldAutoPublish,
  syncVoiceAgent,
  type AutoPublishInput,
} from './sync-agent.js';
export {
  combinePublishResults,
  publishVoiceAgent,
  type PublishVoiceAgentOptions,
} from './publish-agent.js';
export { restoreVoiceAgent } from './restore-agent.js';
export {
  syncBackoff,
  syncBackoffAfter,
  TRANSIENT_READ_ERRORS,
  type SyncBackoff,
  type SyncVoiceAgentOptions,
  type VoiceAgentSyncDeps,
  type VoiceFallbackSyncDeps,
} from './sync-state.js';
export {
  registerVoiceModule,
  VOICE_MODULE_KEY,
  type ListDueVoiceSyncTenants,
  type VoiceModuleOptions,
  type VoiceSyncTimerOptions,
} from './register-voice-module.js';
export {
  isMenuEventType,
  markedMenuEventTypes,
  marksMenuEvent,
  markVoiceSyncForMenuChange,
  markVoiceSyncForTransferPhoneChange,
  menuEventEffect,
  type MenuEventEffect,
  type MenuEventType,
} from './sync-events.js';
export type { ListCallsInput, VoiceCallHistory, VoiceCallHistoryResult } from './call-history.js';
export {
  auditCallsInScope,
  CALL_AUDIT_TIMER,
  type ListDueVoiceCallAuditTenants,
  type VoiceCallAuditOptions,
} from './call-audit.js';
export {
  checkDriftInScope,
  DRIFT_TIMER,
  FALLBACK_DRIFT_TIMER,
  type ListDueVoiceDriftTenants,
  type VoiceDriftTimerOptions,
} from './drift-check.js';
export { createRetellCallHistory } from './providers/retell/call-history.js';
export type { VoiceProviderCheck, VoiceProviderProbe } from './provider-probe.js';
export { createRetellProviderProbe } from './providers/retell/probe.js';
export {
  decideAiIntake,
  readAiIntakeState,
  readAiIntakeSwitch,
  type AiIntakeFacts,
} from './intake-state.js';
export { setAiIntake, type SetAiIntakeResult } from './set-ai-intake.js';
