// Was Annahme-Tablet und Server laufend austauschen.

// Live-Meldung: Kennungen und Zahlen ohne Personendaten (ADR 0076).
export {
  LIVE_STATE_CALLBACK_LIMIT,
  LIVE_STREAM_BEAT_MS,
  LIVE_STREAM_EVENTS,
  LIVE_STREAM_SILENCE_MS,
  LiveStateSchema,
  type LiveState,
} from './http/live-state.js';
// Lebenszeichen: Kann gerade jemand eine Bestellung sehen? (ADR 0013)
export {
  INTAKE_DEVICE_SILENT_AFTER_MS,
  SignOfLifeResponseSchema,
  type SignOfLifeResponse,
} from './http/sign-of-life.js';
// Die Pause der Telefon-KI, wenn es ausbleibt, im Ereignisprotokoll.
export {
  IntakePauseTriggerSchema,
  VoiceIntakeDeviceUnreachablePayloadSchema,
  type IntakePauseTrigger,
  type VoiceIntakeDeviceUnreachablePayload,
} from './intake-pause.js';
