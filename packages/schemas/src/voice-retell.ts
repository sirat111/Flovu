import { z } from 'zod';
import { ProviderAgentIdSchema, ProviderCallIdSchema } from './voice-call.js';

// Was fluvo von Retell liest (Doku Stand 2026-12-01), nur die benoetigten Felder. Alles andere im Body (Transkript,
// `transcript_object`, `metadata`, Rufnummern) faellt beim Lesen weg und wird nie gespeichert oder geloggt. Die
// Rufnummer des Anrufers liest allein `callerPhoneOf` im Adapter.

// Kopfzeile der Signatur: `v=<Unix-Millisekunden>,d=<HMAC-SHA256 in Hex>`.
export const RETELL_SIGNATURE_HEADER = 'x-retell-signature';
export const RETELL_SIGNATURE_PATTERN = /^v=(\d+),d=([0-9a-f]+)$/i;
export const RETELL_DIGEST_HEX_LENGTH = 64;
// Hoechstens so viele Millisekunden darf der Zeitstempel der Signatur von der Uhr des Servers abweichen.
export const RETELL_MAX_SKEW_MS = 300_000;

const MillisSchema = z.number().int().nonnegative();

// Ein Anruf-Ereignis `{event, call}`. Eindeutig ist (`call_id`, `event`); eine eigene Ereignis-ID gibt es nicht.
export const RetellWebhookSchema = z.object({
  event: z.string().min(1).max(64),
  call: z.object({
    call_id: ProviderCallIdSchema,
    agent_id: ProviderAgentIdSchema,
    start_timestamp: MillisSchema.optional(),
    end_timestamp: MillisSchema.optional(),
    duration_ms: MillisSchema.optional(),
  }),
});
export type RetellWebhook = z.infer<typeof RetellWebhookSchema>;

// Ein Funktionsaufruf `{name, args, call}`. Die Argumente prueft erst der Handler.
export const RetellFunctionCallSchema = z.object({
  name: z.string().min(1).max(64),
  args: z.unknown(),
  call: z.object({
    call_id: ProviderCallIdSchema,
    agent_id: ProviderAgentIdSchema,
  }),
});
export type RetellFunctionCall = z.infer<typeof RetellFunctionCallSchema>;
