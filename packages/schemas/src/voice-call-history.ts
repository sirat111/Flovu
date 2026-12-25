import { z } from 'zod';
import {
  ProviderAgentIdSchema,
  ProviderCallIdSchema,
  VoiceCallEndReasonSchema,
} from './voice-call.js';

// Die Anrufliste beim Telefon-Anbieter, anbieterneutral (Regel 10): ein Eintrag je Anruf eines eigenen Agenten, nur mit
// Kennungen, Status, Zeiten, Dauer und dem Grund des Endes als festem Code. Keine Rufnummer, keine Variablen, keine
// Kosten, kein Transkript (Regel 8). Grundlage des Abgleichs der Anrufe gegen `voice_calls`.

// `ended`: Das Gespraech ist vorbei. `ongoing`: Es laeuft noch. `failed`: nicht verbunden oder mit Fehler abgebrochen.
// `other`: nur angemeldet oder ein Status, den flovu nicht kennt.
export const VOICE_CALL_HISTORY_STATUSES = ['ended', 'ongoing', 'failed', 'other'] as const;
export const VoiceCallHistoryStatusSchema = z.enum(VOICE_CALL_HISTORY_STATUSES);
export type VoiceCallHistoryStatus = z.infer<typeof VoiceCallHistoryStatusSchema>;

// Dauer in ganzen Sekunden, eine angefangene zaehlt als ganze; `null`, wenn der Anbieter sie (noch) nicht kennt.
export const VoiceCallHistoryEntrySchema = z
  .object({
    provider_call_id: ProviderCallIdSchema,
    provider_agent_id: ProviderAgentIdSchema,
    status: VoiceCallHistoryStatusSchema,
    started_at: z.date().nullable(),
    ended_at: z.date().nullable(),
    duration_seconds: z.number().int().nonnegative().nullable(),
    end_reason: VoiceCallEndReasonSchema,
  })
  .strict();
export type VoiceCallHistoryEntry = z.infer<typeof VoiceCallHistoryEntrySchema>;

// Was beim Lesen der Liste schiefgehen kann, nur als Code, nie mit einem Text des Anbieters. `invalid_request`: auch
// eine Anfrage, die fluvo gar nicht erst sendet (ungueltige Agent-ID, Zeitraum endet vor seinem Beginn).
export const VOICE_CALL_HISTORY_ERRORS = [
  'unauthorized',
  'not_found',
  'rate_limited',
  'invalid_request',
  'server_error',
  'timeout',
  'network',
  'unexpected_response',
] as const;
export const VoiceCallHistoryErrorSchema = z.enum(VOICE_CALL_HISTORY_ERRORS);
export type VoiceCallHistoryError = z.infer<typeof VoiceCallHistoryErrorSchema>;
