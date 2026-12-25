import {
  CallerPhoneSchema,
  RetellEndedCallSchema,
  RetellFunctionCallSchema,
  RetellWebhookSchema,
  VoiceCallEventSchema,
  VoiceFunctionCallSchema,
  type VoiceCallEvent,
  type VoiceCallEventRejection,
  type VoiceFunctionCall,
  type VoiceProviderName,
} from '@fluvo/schemas';
import { ownField } from '../../own-field.js';
import { endReasonOf } from './end-reason.js';
import type { VoiceCallEventReading } from '../../voice-provider.js';

// Retell-Bodies in die neutralen Formen. Gelesen werden nur die benoetigten Felder; Transkript, `transcript_object`,
// `metadata`, Variablen, Kosten und Rufnummern fallen weg (Regel 8), vom Grund des Endes bleibt nur ein fester Code.
// `call_started` und `call_ended` werden verarbeitet, jedes andere Ereignis gilt als `ignored`. Die Dauer kommt aus
// `duration_ms`, sonst aus Ende minus Beginn.

const PROVIDER: VoiceProviderName = 'retell';
const MS_PER_SECOND = 1_000;

// Eine angefangene Sekunde zaehlt als ganze: Die Dauer dient der Abrechnung der Gespraechszeit, und eine abgerundete
// Dauer zaehlte jeden Anruf zu kurz, einen sehr kurzen sogar als null Sekunden.
export function wholeSeconds(ms: number): number {
  return Math.ceil(ms / MS_PER_SECOND);
}

// Ein Ereignisname, wie Retell ihn vergibt; alles andere heisst in der Logzeile `other`.
const EVENT_NAME = /^[a-z][a-z_]{0,63}$/;

// Ereignisse, die Retell laut Doku schickt und die fluvo bewusst nicht verarbeitet. Jeder andere Name ist unbekannt und
// faellt in der Logzeile auf: Retell hat dann etwas Neues eingefuehrt.
const KNOWN_IGNORED = new Set(['call_analyzed', 'transcript_updated']);
const KNOWN_IGNORED_PREFIX = 'transfer_';

function isKnownIgnored(name: string): boolean {
  return KNOWN_IGNORED.has(name) || name.startsWith(KNOWN_IGNORED_PREFIX);
}

type EventReading =
  | Extract<VoiceCallEventReading, { readonly ok: true }>
  | Omit<Extract<VoiceCallEventReading, { readonly ok: false }>, 'ended_call'>;

function rejected(reason: VoiceCallEventRejection, callId: string | null): EventReading {
  return { ok: false, reason, call_id: callId };
}

function endedCallOf(
  body: unknown,
): { provider_call_id: string; provider_agent_id: string } | null {
  const ended = RetellEndedCallSchema.safeParse(body);
  if (!ended.success) return null;
  const { call_id, agent_id } = ended.data.call;
  return { provider_call_id: call_id, provider_agent_id: agent_id };
}

// Was das neutrale Schema nicht annimmt (etwa ein Zeitstempel jenseits des gueltigen Datums), ist `invalid_time`:
// Kennungen und Form sind zu diesem Zeitpunkt schon geprueft.
function checkedEvent(name: string, event: VoiceCallEvent, callId: string): EventReading {
  const checked = VoiceCallEventSchema.safeParse(event);
  return checked.success
    ? { ok: true, name, known: true, event: checked.data }
    : rejected('invalid_time', callId);
}

export function readRetellCallEvent(body: unknown): VoiceCallEventReading {
  const read = readEvent(body);
  return read.ok ? read : { ...read, ended_call: endedCallOf(body) };
}

function readEvent(body: unknown): EventReading {
  const parsed = RetellWebhookSchema.safeParse(body);
  if (!parsed.success) return rejected('malformed', null);
  const { event, call } = parsed.data;
  const name = EVENT_NAME.test(event) ? event : 'other';
  const callId = call.call_id;
  const ids = { provider: PROVIDER, provider_call_id: callId, provider_agent_id: call.agent_id };
  const start = call.start_timestamp;
  switch (event) {
    case 'call_started':
      if (start === undefined) return rejected('missing_start', callId);
      return checkedEvent(
        name,
        { kind: 'call_started', ...ids, started_at: new Date(start) },
        callId,
      );
    case 'call_ended': {
      const end = call.end_timestamp;
      if (end === undefined) return rejected('missing_end', callId);
      if (start !== undefined && end < start) return rejected('end_before_start', callId);
      const durationMs = call.duration_ms ?? (start === undefined ? undefined : end - start);
      // Ohne Beginn und ohne `duration_ms` ist die Dauer unbekannt; geraten wird sie nicht.
      if (durationMs === undefined) return rejected('unknown_duration', callId);
      return checkedEvent(
        name,
        {
          kind: 'call_ended',
          ...ids,
          started_at: start === undefined ? null : new Date(start),
          ended_at: new Date(end),
          duration_seconds: wholeSeconds(durationMs),
          end_reason: endReasonOf(call.disconnection_reason),
        },
        callId,
      );
    }
    default:
      return { ok: true, name, known: isKnownIgnored(name), event: { kind: 'ignored' } };
  }
}

export function parseRetellFunctionCall(body: unknown): VoiceFunctionCall | undefined {
  const parsed = RetellFunctionCallSchema.safeParse(body);
  if (!parsed.success) return undefined;
  const { name, args, call } = parsed.data;
  const neutral = VoiceFunctionCallSchema.safeParse({
    provider: PROVIDER,
    provider_call_id: call.call_id,
    provider_agent_id: call.agent_id,
    name,
    args,
    // Aus dem rohen Anruf: Das Schema oben behaelt die Nummernfelder bewusst nicht.
    caller_phone: callerPhoneOf(ownField(body, 'call')),
  });
  return neutral.success ? neutral.data : undefined;
}

function phoneOrNull(value: unknown): string | null {
  const phone = CallerPhoneSchema.safeParse(value);
  return phone.success ? phone.data : null;
}

// Die eine austauschbare Stelle fuer die Rufnummer des Anrufers (ADR 0067, Abschnitt 4): aus `call.from_number`, sonst aus der
// Systemvariable `retell_llm_dynamic_variables.user_number`, beide aus dem signierten Body. Fehlt sie, ist sie leer,
// „anonymous“ oder keine Nummer im Format E.164, dann `null`. Nie aus Kopfzeilen und nie aus den Argumenten der KI.
export function callerPhoneOf(call: unknown): string | null {
  const from = phoneOrNull(ownField(call, 'from_number'));
  if (from !== null) return from;
  return phoneOrNull(ownField(ownField(call, 'retell_llm_dynamic_variables'), 'user_number'));
}
