import type {
  VoiceCallEnded,
  VoiceCallEndResult,
  VoiceCallRecordResult,
  VoiceCallStarted,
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

export async function receiveCallEvent(
  inputs: VoiceInputs,
  callLog: VoiceCallLog,
  elapsedMs: () => number,
  request: FastifyRequest,
  reply: FastifyReply,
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
  if (!read.ok) {
    // Signiert und damit in der Menge begrenzt: jedes verlorene Ereignis eine eigene Zeile.
    request.log.warn(
      { event: 'voice.call_event_unusable', call_id: read.call_id, reason: read.reason },
      'voice: signed call event cannot be used',
    );
    const suppressed = gates.eventUnusable.pass(inputs.deps.now());
    if (suppressed !== undefined) {
      inputs.report.server('server.voice_call_event_unusable', null, {
        route: routeOf(request),
        errorType: read.reason,
      });
    }
    return reject(reply, 400);
  }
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
    // Nichts geaendert; Retell schickt das Ende erneut, wenn das Gespraech frei ist. Bleibt es belegt, bleiben die
    // Angebote des Anrufs liegen: Der Meldeweg erfaehrt davon, einmal je Fenster und Restaurant; die Zeile, die mit
    // der Meldung hinausgeht, nennt die Zahl der seither unterdrueckten.
    const suppressed = gates.callBusy.pass(agent.tenant_id, inputs.deps.now());
    request.log.warn(
      { event: 'voice.call_busy', ...fields, ...(suppressed === undefined ? {} : { suppressed }) },
      'voice: conversation held, call end refused for a retry',
    );
    if (suppressed !== undefined) {
      inputs.report.server('server.voice_call_busy', null, {
        route: routeOf(request),
        tenantId: agent.tenant_id,
        errorType: 'busy',
      });
    }
    await reply.code(503).send({ error: 'busy' });
    return reply;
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
