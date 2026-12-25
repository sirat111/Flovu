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

// Warum der Anruf endete. Nur ein Code in Retells Schreibweise wird gelesen; alles andere (fehlt, `null`, zu lang,
// fremde Zeichen) wird `undefined` und lehnt Ereignis oder Eintrag nie ab, sonst fehlte die Dauer des Anrufs. Auf die
// feste Liste der neutralen Codes bildet erst der Adapter ab.
const RetellDisconnectionReasonSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,63}$/)
  .optional()
  .catch(undefined);

// Ein Anruf-Ereignis `{event, call}`. Eindeutig ist (`call_id`, `event`); eine eigene Ereignis-ID gibt es nicht.
export const RetellWebhookSchema = z.object({
  event: z.string().min(1).max(64),
  call: z.object({
    call_id: ProviderCallIdSchema,
    agent_id: ProviderAgentIdSchema,
    start_timestamp: MillisSchema.optional(),
    end_timestamp: MillisSchema.optional(),
    duration_ms: MillisSchema.optional(),
    disconnection_reason: RetellDisconnectionReasonSchema,
  }),
});
export type RetellWebhook = z.infer<typeof RetellWebhookSchema>;

// Nur die Kennungen eines Endes, ohne die Zeiten: So bleibt auch ein Ende, dessen Zeiten unbrauchbar sind, seinem Anruf
// zuzuordnen.
export const RetellEndedCallSchema = z.object({
  event: z.literal('call_ended'),
  call: z.object({ call_id: ProviderCallIdSchema, agent_id: ProviderAgentIdSchema }),
});
export type RetellEndedCall = z.infer<typeof RetellEndedCallSchema>;

// Die Frage vor dem Abheben `{event:'call_inbound', call_inbound:{...}}`. Nur die zwei benoetigten Felder; alles
// andere (agent_version, beide Rufnummern und vor allem custom_sip_headers) faellt beim Lesen weg und wird nie gelesen,
// gespeichert oder geloggt (Regel 8). Eine Anruf-ID ausserhalb des Anbieter-Formats oder eine ungueltige Agent-ID macht die Frage unbrauchbar.
export const RetellInboundSchema = z.object({
  event: z.literal('call_inbound'),
  call_inbound: z.object({
    call_id: ProviderCallIdSchema,
    agent_id: ProviderAgentIdSchema.optional(),
  }),
});
export type RetellInbound = z.infer<typeof RetellInboundSchema>;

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

// Eine Seite einer Liste bei Retell, ohne ihre Eintraege zu lesen.
export const RetellPageSchema = z.object({
  items: z.array(z.unknown()),
  has_more: z.boolean(),
});

// Eine Seite der Anrufliste (`POST /v3/list-calls`). Die Eintraege prueft der Adapter einzeln
// (`RetellListCallsItemSchema`): Ein unlesbarer Eintrag macht nicht die ganze Seite unlesbar.
export const RetellListCallsPageSchema = RetellPageSchema.extend({
  pagination_key: z.string().min(1).max(1024).optional(),
});
export type RetellListCallsPage = z.infer<typeof RetellListCallsPageSchema>;

// Ein Eintrag der Anrufliste, nur die benoetigten Felder. Nummern, Variablen, Kosten, Auswertung und Metadaten fallen
// beim Lesen weg; nur ein unbrauchbarer Grund des Endes wird zu `undefined`.
export const RetellListCallsItemSchema = z.object({
  call_id: ProviderCallIdSchema,
  agent_id: ProviderAgentIdSchema,
  call_status: z.string().min(1).max(64),
  start_timestamp: MillisSchema.optional(),
  end_timestamp: MillisSchema.optional(),
  duration_ms: MillisSchema.optional(),
  disconnection_reason: RetellDisconnectionReasonSchema,
});
export type RetellListCallsItem = z.infer<typeof RetellListCallsItemSchema>;
