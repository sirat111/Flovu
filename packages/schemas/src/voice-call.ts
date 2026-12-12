import { z } from 'zod';

// Anrufe der Telefon-KI, anbieterneutral (Regel 10): Was der Adapter eines Anbieters aus dessen Ereignissen und
// Funktionsaufrufen liest, steht hier ohne Anbieter-Felder. Ein Anruf-Ereignis traegt bewusst kein Feld fuer eine
// Rufnummer, kein Transkript und keine Metadaten (Regel 8). Die Rufnummer des Anrufers kennt nur der Funktionsaufruf,
// und nur aus dem signierten Anruf, nie aus den Argumenten der KI.

export const VOICE_PROVIDERS = ['retell'] as const;
export const VoiceProviderNameSchema = z.enum(VOICE_PROVIDERS);
export type VoiceProviderName = z.infer<typeof VoiceProviderNameSchema>;

// Kennungen beim Anbieter; dieselbe Regel wie die CHECKs von `voice_agents` und `voice_calls`. Sie sind keine
// Personendaten und duerfen in eine Logzeile.
const PROVIDER_ID = /^[A-Za-z0-9_-]{1,128}$/;
export const ProviderAgentIdSchema = z.string().regex(PROVIDER_ID);
export const ProviderCallIdSchema = z.string().regex(PROVIDER_ID);

// Rufnummer im Format E.164 (Plus, Landesvorwahl ohne fuehrende Null, hoechstens 15 Ziffern), wie sie ein Anbieter
// uebermittelt. Alles andere zaehlt als keine Nummer.
export const CallerPhoneSchema = z.string().regex(/^\+[1-9]\d{6,14}$/);

export const VoiceCallOutcomeSchema = z.enum(['ordered', 'escalated', 'no_order']);
export type VoiceCallOutcome = z.infer<typeof VoiceCallOutcomeSchema>;

const DurationSecondsSchema = z.number().int().nonnegative();

// Warum ein Anruf endete, anbieterneutral und nur als fester Code (Regel 8: nie ein Text des Anbieters). `normal`: ein
// gewoehnliches Ende. `max_duration`: die Hoechstdauer beim Anbieter hat das Gespraech abgebrochen. `provider_error`:
// ein Fehler beim Anbieter oder seiner Telefonie hat den Anruf beendet oder verhindert. `other`: ein bekannter Grund
// ohne eigene Bedeutung fuer fluvo (`other`) oder ein fehlender, unbekannter oder unlesbarer Grund (`unknown`); ein
// solches Ende wird trotzdem angenommen, sonst fehlte seine Dauer.
const NORMAL_END_CODES = ['caller_hangup', 'agent_hangup', 'inactivity', 'transferred'] as const;
export const VOICE_PROVIDER_ERROR_CODES = [
  'llm_connection',
  'no_audio',
  'speech_recognition',
  'provider_internal',
  'provider_unknown',
  'caller_not_joined',
  'telephony',
  'concurrency_limit',
  'account_limit',
  // Ein Fehler-Grund, den der Adapter noch nicht kennt: Der Anbieter hat einen neuen eingefuehrt.
  'unlisted_error',
] as const;
export const VoiceProviderErrorCodeSchema = z.enum(VOICE_PROVIDER_ERROR_CODES);
export type VoiceProviderErrorCode = z.infer<typeof VoiceProviderErrorCodeSchema>;

export const VoiceCallEndReasonSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('normal'), code: z.enum(NORMAL_END_CODES) }).strict(),
  z.object({ kind: z.literal('max_duration'), code: z.literal('max_duration') }).strict(),
  z.object({ kind: z.literal('provider_error'), code: VoiceProviderErrorCodeSchema }).strict(),
  z.object({ kind: z.literal('other'), code: z.enum(['other', 'unknown']) }).strict(),
]);
export type VoiceCallEndReason = z.infer<typeof VoiceCallEndReasonSchema>;

const CallStartedSchema = z
  .object({
    kind: z.literal('call_started'),
    provider: VoiceProviderNameSchema,
    provider_call_id: ProviderCallIdSchema,
    provider_agent_id: ProviderAgentIdSchema,
    started_at: z.date(),
  })
  .strict();

const CallEndedSchema = z
  .object({
    kind: z.literal('call_ended'),
    provider: VoiceProviderNameSchema,
    provider_call_id: ProviderCallIdSchema,
    provider_agent_id: ProviderAgentIdSchema,
    started_at: z.date().nullable(),
    ended_at: z.date(),
    duration_seconds: DurationSecondsSchema,
    end_reason: VoiceCallEndReasonSchema,
  })
  .strict();

// Jedes andere Ereignis des Anbieters (etwa die Auswertung nach dem Anruf): angenommen, nicht verarbeitet.
const CallIgnoredSchema = z.object({ kind: z.literal('ignored') }).strict();

export const VoiceCallEventSchema = z.discriminatedUnion('kind', [
  CallStartedSchema,
  CallEndedSchema,
  CallIgnoredSchema,
]);
export type VoiceCallEvent = z.infer<typeof VoiceCallEventSchema>;

// Warum ein Anruf-Ereignis unbrauchbar ist, als fester Code fuer die Logzeile. `malformed`: die Form stimmt nicht,
// es gibt nicht einmal eine gepruefte Anruf-ID. `unknown_duration`: Ende ohne Beginn und ohne Dauer. `invalid_time`:
// ein Zeitstempel ausserhalb des darstellbaren Datums.
export const VoiceCallEventRejectionSchema = z.enum([
  'malformed',
  'missing_start',
  'missing_end',
  'end_before_start',
  'unknown_duration',
  'invalid_time',
]);
export type VoiceCallEventRejection = z.infer<typeof VoiceCallEventRejectionSchema>;
export type VoiceCallStarted = z.infer<typeof CallStartedSchema>;
export type VoiceCallEnded = z.infer<typeof CallEndedSchema>;

// Ein Funktionsaufruf der KI waehrend des Gespraechs. `args` ist Ausgabe eines Sprachmodells und wird erst vom Handler
// geprueft. `caller_phone` stammt aus dem signierten Anruf; `null` heisst „keine Nummer“ und ist ein normaler Fall.
export const VoiceFunctionCallSchema = z
  .object({
    provider: VoiceProviderNameSchema,
    provider_call_id: ProviderCallIdSchema,
    provider_agent_id: ProviderAgentIdSchema,
    name: z.string(),
    args: z.unknown(),
    caller_phone: CallerPhoneSchema.nullable(),
  })
  .strict();
export type VoiceFunctionCall = z.infer<typeof VoiceFunctionCallSchema>;

// Ergebnis beim Festhalten eines Anruf-Ereignisses. `duplicate`: dasselbe Ereignis kam schon einmal, nichts geaendert.
// `foreign_call`: die Anruf-ID gehoert einem anderen Restaurant, nichts geaendert.
export const VoiceCallRecordResultSchema = z.union([
  z.object({ ok: z.literal(true), status: z.enum(['recorded', 'duplicate']) }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('foreign_call') }).strict(),
]);
export type VoiceCallRecordResult = z.infer<typeof VoiceCallRecordResultSchema>;

// Ergebnis beim Festhalten eines Anruf-Endes, das zugleich die Angebote des Gespraechs verwirft (ADR 0070, Loeschweg):
// `discarded` zaehlt die verworfenen Angebote. `lost_quotes` steht nur, wenn dieses Ende den Anruf ohne Bestellung
// abschloss und dabei noch gueltige Angebote verwarf: Womoeglich ging eine Bestellung verloren. `busy`: Das Gespraech
// war gerade gesperrt, nichts geaendert; der Anbieter soll das Ende erneut schicken.
export const VoiceCallEndResultSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      status: z.enum(['recorded', 'duplicate']),
      discarded: z.number().int().nonnegative(),
      lost_quotes: z.number().int().positive().optional(),
    })
    .strict(),
  z.object({ ok: z.literal(false), error: z.enum(['foreign_call', 'busy']) }).strict(),
]);
export type VoiceCallEndResult = z.infer<typeof VoiceCallEndResultSchema>;

// Zuordnung eines Agenten beim Anbieter zu einem Restaurant. `agent_taken`: Die Agent-ID ist schon vergeben, bei
// diesem oder einem anderen Restaurant, auch widerrufen. `agent_exists`: Das Restaurant hat schon einen aktiven Agenten
// dieser Rolle. `invalid_agent_id`: keine Kennung, die ein Anbieter vergibt.
export const RegisterVoiceAgentResultSchema = z.union([
  z.object({ ok: z.literal(true), voice_agent_id: z.uuid() }).strict(),
  z
    .object({
      ok: z.literal(false),
      error: z.enum(['agent_taken', 'agent_exists', 'invalid_agent_id']),
    })
    .strict(),
]);
export type RegisterVoiceAgentResult = z.infer<typeof RegisterVoiceAgentResultSchema>;

// Widerruf eines Agenten beim Restaurant, unter dessen Tenant er laeuft. Endgueltig: `already_revoked` aendert nichts,
// der erste Zeitpunkt bleibt. `not_found`: kein Agent dieses Restaurants mit dieser ID, auch wenn er einem anderen
// gehoert — ohne Auskunft, ob es ihn gibt. `invalid_agent_id`: keine Kennung, die ein Anbieter vergibt.
export const RevokeVoiceAgentResultSchema = z.union([
  z.object({ ok: z.literal(true), status: z.enum(['revoked', 'already_revoked']) }).strict(),
  z.object({ ok: z.literal(false), error: z.enum(['not_found', 'invalid_agent_id']) }).strict(),
]);
export type RevokeVoiceAgentResult = z.infer<typeof RevokeVoiceAgentResultSchema>;
