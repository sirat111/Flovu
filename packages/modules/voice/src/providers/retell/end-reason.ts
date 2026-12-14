import type { VoiceCallEndReason } from '@fluvo/schemas';

// Retells `disconnection_reason` (Doku Stand 2026-12-01) auf die neutralen Codes. Was hier fehlt, ist entweder ein
// bekannter Grund ohne eigene Bedeutung (`KNOWN_OTHER_END`) oder unbekannt; beides lehnt das Ende nie ab.
const END_REASONS: ReadonlyMap<string, VoiceCallEndReason> = new Map<string, VoiceCallEndReason>([
  ['user_hangup', { kind: 'normal', code: 'caller_hangup' }],
  ['agent_hangup', { kind: 'normal', code: 'agent_hangup' }],
  ['inactivity', { kind: 'normal', code: 'inactivity' }],
  ['call_transfer', { kind: 'normal', code: 'transferred' }],
  ['transfer_bridged', { kind: 'normal', code: 'transferred' }],
  ['max_duration_reached', { kind: 'max_duration', code: 'max_duration' }],
  ['error_llm_websocket_open', { kind: 'provider_error', code: 'llm_connection' }],
  ['error_llm_websocket_lost_connection', { kind: 'provider_error', code: 'llm_connection' }],
  ['error_llm_websocket_runtime', { kind: 'provider_error', code: 'llm_connection' }],
  ['error_llm_websocket_corrupt_payload', { kind: 'provider_error', code: 'llm_connection' }],
  ['error_no_audio_received', { kind: 'provider_error', code: 'no_audio' }],
  ['error_asr', { kind: 'provider_error', code: 'speech_recognition' }],
  ['error_retell', { kind: 'provider_error', code: 'provider_internal' }],
  ['error_unknown', { kind: 'provider_error', code: 'provider_unknown' }],
  ['error_user_not_joined', { kind: 'provider_error', code: 'caller_not_joined' }],
  ['telephony_provider_permission_denied', { kind: 'provider_error', code: 'telephony' }],
  ['telephony_provider_unavailable', { kind: 'provider_error', code: 'telephony' }],
  ['sip_routing_error', { kind: 'provider_error', code: 'telephony' }],
  // Ein Anrufer, den das Konto beim Anbieter nicht durchliess, haette sonst niemand bemerkt.
  ['concurrency_limit_reached', { kind: 'provider_error', code: 'concurrency_limit' }],
  ['no_concurrency_fallback', { kind: 'provider_error', code: 'concurrency_limit' }],
  ['credit_exhausted', { kind: 'provider_error', code: 'account_limit' }],
  ['no_valid_payment', { kind: 'provider_error', code: 'account_limit' }],
  ['budget_reached', { kind: 'provider_error', code: 'account_limit' }],
]);
const KNOWN_OTHER_END = new Set([
  'user_requested_dnc',
  'user_requested_callback',
  'voicemail_reached',
  'ivr_reached',
  'scam_detected',
  'dial_busy',
  'dial_failed',
  'dial_no_answer',
  'invalid_destination',
  'marked_as_spam',
  'network_blocked',
  'user_declined',
  'registered_call_timeout',
  'transfer_cancelled',
  'manual_stopped',
  'call_take_over',
]);
// Retell kennzeichnet jeden Fehler-Grund mit diesem Anfang; ein neuer faellt so trotzdem als Fehler auf.
const ERROR_END_PREFIX = 'error_';

export function endReasonOf(reason: string | undefined): VoiceCallEndReason {
  if (reason === undefined) return { kind: 'other', code: 'unknown' };
  const mapped = END_REASONS.get(reason);
  if (mapped !== undefined) return mapped;
  if (KNOWN_OTHER_END.has(reason)) return { kind: 'other', code: 'other' };
  if (reason.startsWith(ERROR_END_PREFIX))
    return { kind: 'provider_error', code: 'unlisted_error' };
  return { kind: 'other', code: 'unknown' };
}
