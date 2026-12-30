import { classifyHandlerError } from '@fluvo/core';
import type { ResolvedVoiceAgent } from '@fluvo/db';
import type { VoiceCallEventReading } from '@fluvo/module-voice';
import type {
  VoiceCallEnded,
  VoiceCallEndResult,
  VoiceCallRecordResult,
  VoiceCallStarted,
  VoiceProviderName,
  VoiceWebhookDecision,
} from '@fluvo/schemas';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  noteUnknownAgent,
  readSignedBody,
  reject,
  rejectSignature,
  routeOf,
  type VoiceInputs,
} from './voice-retell-common.js';

// Anruf-Ereignisse von Retell: unlesbarer Body 400, unbekannter oder widerrufener Agent und fremde Anruf-ID 404, ein
// gerade gesperrtes Gespraech beim Ende 503 `busy` und ein unerwarteter Fehler 5xx, damit Retell es erneut versucht
// (ohne 2xx binnen 10 s wiederholt Retell ein Ereignis bis zu dreimal).
// Jedes andere Ereignis wird mit 204 angenommen. Das Ende verwirft die Angebote des Anrufs (ADR 0070); verwirft es dabei
// ein noch gueltiges Angebot eines Anrufs ohne Bestellung, geht das an den Meldeweg, ebenso ein Ende durch die
// Hoechstdauer oder einen Fehler beim Anbieter.

// Schreibweg der Anruf-Ereignisse; im Betrieb das Modul `voice`, im Test ersetzbar.
export interface VoiceCallLog {
  readonly recordStarted: (
    tenantId: string,
    event: VoiceCallStarted,
  ) => Promise<VoiceCallRecordResult>;
  readonly recordEnded: (tenantId: string, event: VoiceCallEnded) => Promise<VoiceCallEndResult>;
  // Die vor dem Abheben festgehaltene Entscheidung; dient der Meldung, wenn der Notfall-Agent abhebt, ohne dass der
  // Server ihn gewaehlt hat. Ohne Naht (Test ohne Eingang) entfaellt sie.
  readonly readDecision?: (
    tenantId: string,
    provider: VoiceProviderName,
    callId: string,
  ) => Promise<VoiceWebhookDecision | null>;
}

// Der Grund des Endes als fester Code fuer die Logzeile eines Anruf-Endes.
function endFieldsOf(event: VoiceCallStarted | VoiceCallEnded): { readonly end_code?: string } {
  return event.kind === 'call_ended' ? { end_code: event.end_reason.code } : {};
}

// Ein Ende durch die Hoechstdauer oder einen Fehler beim Anbieter geht an den Meldeweg, je Anruf einmal: nur das erste
// festgehaltene Ende meldet, ein wiederholtes (`duplicate`) nicht. Hinaus gehen nur Route, Restaurant und fester Code.
function reportEndReason(
  inputs: VoiceInputs,
  request: FastifyRequest,
  tenantId: string,
  event: VoiceCallStarted | VoiceCallEnded,
  status: 'recorded' | 'duplicate',
): void {
  if (event.kind !== 'call_ended' || status !== 'recorded') return;
  const reason = event.end_reason;
  if (reason.kind === 'max_duration') {
    inputs.report.server('server.voice_max_duration', null, {
      route: routeOf(request),
      tenantId,
      errorType: 'max_duration',
    });
  } else if (reason.kind === 'provider_error') {
    inputs.report.server('server.voice_provider_error', null, {
      route: routeOf(request),
      tenantId,
      errorType: reason.code,
    });
  }
}

// Die Logzeile eines festgehaltenen Anruf-Ereignisses. Ein Grund des Endes, den der Adapter nicht kennt und der kein
// Fehler-Grund ist, faellt als Warnung auf: Retell hat womoeglich einen neuen eingefuehrt. Gemeldet wird er nicht.
function logCallEvent(
  request: FastifyRequest,
  event: VoiceCallStarted | VoiceCallEnded,
  fields: Readonly<Record<string, unknown>>,
): void {
  const unknownEnd = event.kind === 'call_ended' && event.end_reason.code === 'unknown';
  request.log[unknownEnd ? 'warn' : 'info'](
    { event: `voice.${event.kind}`, ...fields, ...endFieldsOf(event) },
    'voice: call event',
  );
}

async function noContent(reply: FastifyReply): Promise<FastifyReply> {
  await reply.code(204).send();
  return reply;
}

// Hebt der Notfall-Agent ab, ohne dass der Server ihn vor dem Abheben gewaehlt hat, hat unser Server nicht oder leer
// geantwortet (E20): genau eine Meldung `server.voice_webhook_fallback`, ohne Rufnummer. Beide Agenten melden nur das
// Ende, also beim ersten festgehaltenen Ende (`recorded`); ein wiederholtes `call_ended` meldet nicht erneut.
async function reportWebhookFallback(
  inputs: VoiceInputs,
  callLog: VoiceCallLog,
  request: FastifyRequest,
  tenantId: string,
  provider: VoiceProviderName,
  callId: string,
): Promise<void> {
  if (callLog.readDecision === undefined) return;
  // Scheitert das Lesen der Entscheidung, darf das das schon festgehaltene Ende nicht zu 5xx machen: Retell schickte es
  // sonst erneut, faende es dann als `duplicate` vor und die Meldung ginge verloren. Also im Zweifel melden (E20 zieht
  // Sichtbarkeit vor), statt den Lesefehler aufsteigen zu lassen.
  const decision = await callLog
    .readDecision(tenantId, provider, callId)
    .catch((): 'read_failed' => 'read_failed');
  if (decision === 'accept_fallback') return;
  request.log.warn(
    { event: 'voice.webhook_fallback', tenant_id: tenantId, route: routeOf(request) },
    'voice: fallback agent picked up without the server choosing it',
  );
  inputs.report.server('server.voice_webhook_fallback', null, {
    route: routeOf(request),
    tenantId,
    errorType: 'webhook_fallback',
  });
}

// Nach einem festgehaltenen Ende: Hob der Notfall-Agent ab, ohne dass der Server ihn gewaehlt hat, geht eine Meldung
// hinaus (nur beim ersten Festhalten). Was der Server zum Anruf im Speicher haelt, gibt schon `receiveCallEvent` bei jedem
// Ende frei.
async function afterRecorded(
  inputs: VoiceInputs,
  callLog: VoiceCallLog,
  request: FastifyRequest,
  agent: ResolvedVoiceAgent,
  event: VoiceCallStarted | VoiceCallEnded,
  status: 'recorded' | 'duplicate',
): Promise<void> {
  if (event.kind !== 'call_ended' || status !== 'recorded' || agent.role !== 'fallback') return;
  await reportWebhookFallback(
    inputs,
    callLog,
    request,
    agent.tenant_id,
    inputs.provider.name,
    event.provider_call_id,
  );
}

// Das Ende traf das Gespraech gesperrt: nichts geaendert, 503 `busy`, damit Retell es erneut schickt, wenn das
// Gespraech frei ist. Bleibt es belegt, bleiben die Angebote des Anrufs liegen; der Meldeweg erfaehrt davon einmal je
// Fenster und Restaurant, die Logzeile nennt die Zahl der seither unterdrueckten.
async function answerBusy(
  inputs: VoiceInputs,
  request: FastifyRequest,
  reply: FastifyReply,
  tenantId: string,
  fields: Record<string, unknown>,
): Promise<FastifyReply> {
  const suppressed = inputs.gates.callBusy.pass(tenantId, inputs.deps.now());
  request.log.warn(
    { event: 'voice.call_busy', ...fields, ...(suppressed === undefined ? {} : { suppressed }) },
    'voice: conversation held, call end refused for a retry',
  );
  if (suppressed !== undefined) {
    inputs.report.server('server.voice_call_busy', null, {
      route: routeOf(request),
      tenantId,
      errorType: 'busy',
    });
  }
  await reply.code(503).send({ error: 'busy' });
  return reply;
}

// Gibt frei, was der Server zu einem beendeten Anruf im Speicher haelt: den Platz in der Flut-Bremse und den Stand des
// Gespraechs. Mehrfach aufrufen schadet nicht.
export type ForgetCall = (tenantId: string, callId: string) => void;

// Ein Ende, das sich nicht festhalten laesst, beendet den Anruf trotzdem: Sein Platz in der Flut-Bremse wird frei, sonst
// ginge bis zum Ablauf der Frist ein Anrufer zu wenig an die Bestell-KI. Der Agent bestimmt das Restaurant, wie bei jedem
// Ereignis; die Antwort bleibt 400, auch wenn das Nachschlagen scheitert.
async function freeEndedPlace(
  inputs: VoiceInputs,
  request: FastifyRequest,
  ended: { readonly provider_call_id: string; readonly provider_agent_id: string },
  forgetCall: ForgetCall,
): Promise<void> {
  try {
    const agent = await inputs.resolveAgent(inputs.provider.name, ended.provider_agent_id);
    if (agent !== null) forgetCall(agent.tenant_id, ended.provider_call_id);
  } catch (error) {
    request.log.warn(
      {
        event: 'voice.flood_place_kept',
        call_id: ended.provider_call_id,
        error_class: classifyHandlerError(error).errorClass,
      },
      'voice: ended call keeps its place until it expires',
    );
  }
}

// Ein signiertes Ereignis, mit dem sich nichts anfangen laesst: 400, eine Logzeile und je Fenster eine Meldung.
async function rejectUnusable(
  inputs: VoiceInputs,
  request: FastifyRequest,
  reply: FastifyReply,
  read: Extract<VoiceCallEventReading, { readonly ok: false }>,
  forgetCall: ForgetCall,
): Promise<FastifyReply> {
  // Signiert und damit in der Menge begrenzt: jedes verlorene Ereignis eine eigene Zeile.
  request.log.warn(
    { event: 'voice.call_event_unusable', call_id: read.call_id, reason: read.reason },
    'voice: signed call event cannot be used',
  );
  const suppressed = inputs.gates.eventUnusable.pass(inputs.deps.now());
  if (suppressed !== undefined) {
    inputs.report.server('server.voice_call_event_unusable', null, {
      route: routeOf(request),
      errorType: read.reason,
    });
  }
  if (read.ended_call !== null) await freeEndedPlace(inputs, request, read.ended_call, forgetCall);
  return reject(reply, 400);
}

export async function receiveCallEvent(
  inputs: VoiceInputs,
  callLog: VoiceCallLog,
  elapsedMs: () => number,
  request: FastifyRequest,
  reply: FastifyReply,
  forgetCall: ForgetCall,
): Promise<FastifyReply> {
  const { provider, gates } = inputs;
  const signed = readSignedBody(inputs, request, inputs.deps.now());
  if (!signed.ok) {
    if (signed.reason === 'signature') return rejectSignature(inputs, request, reply);
    const suppressed = gates.eventUnreadable.pass(inputs.deps.now());
    if (suppressed !== undefined) {
      request.log.warn(
        { event: 'voice.malformed_rejected', route: routeOf(request), suppressed },
        'voice: signed call event that is no JSON rejected',
      );
    }
    return reject(reply, 400);
  }
  const read = provider.readCallEvent(signed.body);
  if (!read.ok) return rejectUnusable(inputs, request, reply, read, forgetCall);
  const event = read.event;
  // Andere Ereignisse sind angenommen; ein Fehler hier liesse Retell sie nur erneut schicken. Ein Name, den der Adapter
  // nicht kennt, faellt auf: Retell hat etwas Neues eingefuehrt.
  if (event.kind === 'ignored') {
    if (read.known) {
      request.log.debug(
        { event: 'voice.event_ignored', event_name: read.name },
        'voice: event ignored',
      );
    } else {
      const suppressed = gates.eventUnknown.pass(inputs.deps.now());
      if (suppressed !== undefined) {
        request.log.warn(
          { event: 'voice.event_unknown', event_name: read.name, suppressed },
          'voice: event of an unknown kind ignored',
        );
      }
    }
    return noContent(reply);
  }
  const agent = await inputs.resolveAgent(provider.name, event.provider_agent_id);
  if (agent === null) {
    noteUnknownAgent(inputs, request, event.provider_call_id);
    return reject(reply, 404);
  }
  // Jedes Ende gibt den Flut-Platz und den Stand des Gespraechs frei (idempotent), auch das mit 503 `busy` abgewiesene
  // und ein wiederholtes: Der Anruf ist vorbei, der Platz gehoert wieder einem naechsten Anrufer.
  if (event.kind === 'call_ended') forgetCall(agent.tenant_id, event.provider_call_id);
  const started = elapsedMs();
  // Ein unerwarteter Fehler steigt bis zum Fehler-Handler auf (5xx): Retell schickt das Ereignis dann erneut.
  const result: VoiceCallRecordResult | VoiceCallEndResult =
    event.kind === 'call_started'
      ? await callLog.recordStarted(agent.tenant_id, event)
      : await callLog.recordEnded(agent.tenant_id, event);
  const fields = {
    tenant_id: agent.tenant_id,
    call_id: event.provider_call_id,
    ms: Math.max(0, Math.round(elapsedMs() - started)),
  };
  if (!result.ok && result.error === 'busy') {
    return answerBusy(inputs, request, reply, agent.tenant_id, fields);
  }
  if (!result.ok) {
    const suppressed = gates.callForeign.pass(inputs.deps.now());
    if (suppressed !== undefined) {
      request.log.warn(
        { event: 'voice.call_foreign', ...fields, result: result.error, suppressed },
        'voice: call id belongs to another restaurant',
      );
    }
    return reject(reply, 404);
  }
  logCallEvent(request, event, {
    ...fields,
    result: result.status,
    ...('discarded' in result ? { discarded: result.discarded } : {}),
  });
  reportEndReason(inputs, request, agent.tenant_id, event, result.status);
  await afterRecorded(inputs, callLog, request, agent, event, result.status);
  if ('lost_quotes' in result && result.lost_quotes !== undefined) {
    // Der Anruf endete ohne Bestellung, obwohl noch ein gueltiges Angebot vorlag: Womoeglich ging eine Bestellung
    // verloren. Jedes Mal an den Meldeweg, ungedrosselt; das Ende ist je Anruf nur einmal `recorded`.
    request.log.warn(
      { event: 'voice.quote_lost', ...fields, lost_quotes: result.lost_quotes },
      'voice: call ended without an order while a quote was still valid',
    );
    inputs.report.server('server.voice_quote_lost', null, {
      route: routeOf(request),
      tenantId: agent.tenant_id,
      errorType: 'quote_lost',
    });
  }
  return noContent(reply);
}
