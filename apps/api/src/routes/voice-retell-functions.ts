import {
  errorClassOf,
  handleCheckCall,
  handOverAnswer,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import type { OrderCheckAnswer, OrderCheckReport, VoiceFunctionCall } from '@fluvo/schemas';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { KeyedThrottle } from '../throttle.js';
import {
  DEADLINE,
  noteUnknownAgent,
  readSignedBody,
  rejectSignature,
  routeOf,
  type Deadline,
  type KeyedCountingGate,
  type VoiceInputs,
} from './voice-retell-common.js';

// Funktionsaufrufe der KI von Retell. Sie kommen mitten im Gespraech: Nach gueltiger Signatur antwortet der Server
// immer mit 200, notfalls mit der Uebergabe an einen Menschen — der Anrufer bleibt nie haengen. Die harte Frist zaehlt
// ab Eingang der Anfrage.

// Ziel je Funktionsaufruf; was laenger dauert, bekommt eine Logzeile.
export const VOICE_SLOW_CHECK_MS = 150;

export interface FunctionWork {
  readonly checkPortFor: (tenantId: string) => OrderCheckPort;
  readonly byCall: KeyedThrottle;
  readonly elapsedMs: () => number;
  readonly deadlineMs: number;
  // Antwort auf einen signierten, aber unlesbaren Funktionsaufruf: ohne Funktionsnamen, darum immer dieselbe.
  readonly unreadableHandOver: OrderCheckAnswer;
}

// Erwartbare Uebergaben (der Anruf ist beendet oder gehoert einem anderen Restaurant) gehen nur gedrosselt an den
// Meldeweg, je Restaurant: Eine KI, die nach dem Ende weiter fragt, flutet ihn sonst. Jede andere Klasse geht einzeln
// hinaus, auch `conversation_busy`: Ein belegtes Gespraech ist selten und soll auffallen.
function reportGateOf(inputs: VoiceInputs, errorClass: string): KeyedCountingGate | undefined {
  if (errorClass === 'call_ended') return inputs.gates.quoteCallEnded;
  if (errorClass === 'foreign_call') return inputs.gates.quoteCallForeign;
  return undefined;
}

// Eine Zeile je Pruefung, nur Kennungen, Funktion, Ergebnis-Code und Dauer; ueber dem Ziel als Warnung. Scheiterte die
// Pruefung selbst (Fehler im Kern, unbrauchbare Antwort), geht ihre Klasse zusaetzlich an den Meldeweg. Bei einer
// gedrosselten Klasse traegt die Zeile, die mit der Meldung hinausgeht, die Zahl der seither unterdrueckten.
function reportCheck(
  inputs: VoiceInputs,
  request: FastifyRequest,
  tenantId: string,
  entry: OrderCheckReport,
): void {
  const failedClass = entry.outcome === 'check_failed' ? entry.error_class : undefined;
  const gate = failedClass === undefined ? undefined : reportGateOf(inputs, failedClass);
  const suppressed = gate?.pass(tenantId, inputs.deps.now());
  const fields = {
    tenant_id: tenantId,
    call_id: entry.call_id,
    tool: entry.tool,
    outcome: entry.outcome,
    ms: entry.ms,
    ...(entry.error_class === undefined ? {} : { error_class: entry.error_class }),
    ...(suppressed === undefined ? {} : { suppressed }),
  };
  if (entry.ms > VOICE_SLOW_CHECK_MS) {
    request.log.warn({ event: 'voice.check_slow', ...fields }, 'voice: check slower than target');
  } else if (entry.error_class !== undefined) {
    request.log.warn({ event: 'voice.check', ...fields }, 'voice: check failed, handed to a human');
  } else {
    request.log.info({ event: 'voice.check', ...fields }, 'voice: check');
  }
  if (failedClass === undefined) return;
  if (gate !== undefined && suppressed === undefined) return;
  inputs.report.server('server.voice_check_failed', null, {
    route: routeOf(request),
    tenantId,
    errorType: failedClass,
  });
}

// Agent nachschlagen, drosseln, pruefen. Was nicht beantwortet werden kann, endet in der Uebergabe an einen Menschen.
async function answerFunctionCall(
  inputs: VoiceInputs,
  work: FunctionWork,
  request: FastifyRequest,
  call: VoiceFunctionCall,
  handOver: OrderCheckAnswer,
  now: Date,
): Promise<OrderCheckAnswer> {
  const agent = await inputs.resolveAgent(inputs.provider.name, call.provider_agent_id);
  if (agent === null) {
    noteUnknownAgent(inputs, request, call.provider_call_id);
    return handOver;
  }
  const decision = work.byCall.hit(
    { tenantId: agent.tenant_id, deviceId: call.provider_call_id },
    now,
  );
  if (!decision.allowed) {
    if (decision.logGlobalCap || decision.logTenantCap || decision.logKeyLimited) {
      request.log.warn(
        { event: 'throttle.voice_function', reason: decision.reason, ...decision.logFields },
        'throttle: voice function limit reached, handed to a human',
      );
    }
    return handOver;
  }
  return handleCheckCall(
    { name: call.name, args: call.args },
    { callId: call.provider_call_id, now, callerPhone: call.caller_phone },
    {
      checks: work.checkPortFor(agent.tenant_id),
      report: (entry) => {
        reportCheck(inputs, request, agent.tenant_id, entry);
      },
      elapsedMs: work.elapsedMs,
    },
  );
}

type Settled =
  | { readonly kind: 'answer'; readonly answer: OrderCheckAnswer }
  | { readonly kind: 'failed'; readonly error: unknown };

// Fristablauf: eine Warnzeile je Anruf, an den Meldeweg einmal je Fenster.
function noteDeadline(
  inputs: VoiceInputs,
  work: FunctionWork,
  request: FastifyRequest,
  callId: string,
  tool: string,
): void {
  request.log.warn(
    { event: 'voice.check_deadline', call_id: callId, tool, ms: work.deadlineMs },
    'voice: function call missed its hard deadline, handed to a human',
  );
  const suppressed = inputs.gates.deadline.pass(inputs.deps.now());
  if (suppressed !== undefined) {
    inputs.report.server('server.voice_check_deadline', null, {
      route: routeOf(request),
      errorType: 'deadline',
    });
  }
}

function noteFailure(
  inputs: VoiceInputs,
  request: FastifyRequest,
  callId: string,
  error: unknown,
  late: boolean,
): void {
  request.log.error(
    {
      event: late ? 'voice.function_failed_late' : 'voice.function_failed',
      call_id: callId,
      error_class: errorClassOf(error),
    },
    late
      ? 'voice: function call failed after its deadline'
      : 'voice: function call failed, handed to a human',
  );
  inputs.report.server('server.unexpected', error, { route: routeOf(request) });
}

// Ein Funktionsaufruf: nach gueltiger Signatur immer 200, notfalls mit der Uebergabe an einen Menschen.
export async function receiveFunctionCall(
  inputs: VoiceInputs,
  work: FunctionWork,
  deadline: Deadline,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const now = inputs.deps.now();
  const signed = readSignedBody(inputs, request, now);
  if (!signed.ok && signed.reason === 'signature') return rejectSignature(inputs, request, reply);
  const call = signed.ok ? inputs.provider.parseFunctionCall(signed.body) : undefined;
  if (call === undefined) {
    noteUnreadable(inputs, request);
    await reply.code(200).send(work.unreadableHandOver);
    return reply;
  }
  const handOver = handOverAnswer({ name: call.name, args: call.args });
  const callId = call.provider_call_id;
  // Nach einem langsamen Upload ist die Frist womoeglich schon vorbei: Dann beginnt keine Arbeit mehr.
  if (deadline.hasPassed()) {
    noteDeadline(inputs, work, request, callId, handOver.tool);
    await reply.code(200).send(handOver.answer);
    return reply;
  }
  // Laeuft auch nach der Frist zu Ende und wird nie abgewiesen: Ein Fehler wird zum Ergebnis `failed`.
  const settled: Promise<Settled> = answerFunctionCall(
    inputs,
    work,
    request,
    call,
    handOver.answer,
    now,
  ).then(
    (answer): Settled => ({ kind: 'answer', answer }),
    (error: unknown): Settled => ({ kind: 'failed', error }),
  );
  const first = await Promise.race([settled, deadline.expired]);
  if (first === DEADLINE) {
    noteDeadline(inputs, work, request, callId, handOver.tool);
    // `settled` weist nie ab; ein spaeter Fehler bleibt so nicht stumm.
    void settled.then((late) => {
      if (late.kind === 'failed') noteFailure(inputs, request, callId, late.error, true);
    });
    await reply.code(200).send(handOver.answer);
    return reply;
  }
  if (first.kind === 'failed') {
    noteFailure(inputs, request, callId, first.error, false);
    await reply.code(200).send(handOver.answer);
    return reply;
  }
  await reply.code(200).send(first.answer);
  return reply;
}

// Signiert, aber unlesbar: gedrosselte Warnzeile mit eigenem Tor, nicht dem der Ereignisse.
function noteUnreadable(inputs: VoiceInputs, request: FastifyRequest): void {
  const suppressed = inputs.gates.functionUnreadable.pass(inputs.deps.now());
  if (suppressed === undefined) return;
  request.log.warn(
    { event: 'voice.function_unreadable', route: routeOf(request), suppressed },
    'voice: signed function call cannot be read, handed to a human',
  );
}
