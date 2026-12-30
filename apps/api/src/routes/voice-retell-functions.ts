import {
  checkAnswerBySchema,
  errorClassOf,
  handleFunctionCall,
  handOverAnswer,
  type CallRepeats,
  type CallRepeatsStore,
  type OrderCheckPort,
  type TenantCheckPortOptions,
} from '@fluvo/module-voice';
import type { OrderCheckAnswer, OrderCheckReport, VoiceFunctionCall } from '@fluvo/schemas';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { KeyedThrottle } from '../throttle.js';
import { noteIntakePause } from './voice-intake-pause.js';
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
// mit 200, notfalls mit der Uebergabe an einen Menschen — der Anrufer bleibt nie haengen. Die harte Frist zaehlt ab
// Eingang der Anfrage. Ausnahme `create_order` (ADR 0070 Punkt 4): Wo sein Ausgang unklar ist, antwortet der Server
// 503 ohne Satz — die eigene, laengere Frist ist um, der Anruf gesperrt, das Anlegen scheiterte unerwartet, oder der
// Aufruf kam gar nicht bis zum Anlegen (Agent unbekannt oder nicht nachschlagbar, Drossel). Eine Uebergabe hiesse
// dort womoeglich „nicht angelegt“, obwohl die Bestellung gerade entsteht; Retell wiederholt, und die Wiederholung
// findet sie oder legt sie an. Eine Frist fuer Test-Restaurants (`FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS`) gilt nur, wenn
// das Anlegen das Restaurant des Anrufs als Test-Restaurant gelesen hat. `escalate_to_human` (ADR 0074) antwortet aus
// denselben Gruenden 503, mit der Frist der Pruefungen: Eine 200 hiesse bei Retell „Zettel da“.

// Ziel je Funktionsaufruf; was laenger dauert, bekommt eine Logzeile.
export const VOICE_SLOW_CHECK_MS = 150;

// Was die Route dem Port eines Aufrufs mitgibt: die Restzeit ab Eingang, bei `create_order` dazu den Empfaenger der
// Testmarke.
export type CheckPortHooks = Pick<TenantCheckPortOptions, 'onTestMark'> &
  Required<Pick<TenantCheckPortOptions, 'remainingMs'>>;

export interface FunctionWork {
  readonly checkPortFor: (tenantId: string, hooks: CheckPortHooks) => OrderCheckPort;
  readonly byCall: KeyedThrottle;
  // Eigene Drossel der Uebergabe: Verbrauchte Pruefungen nehmen dem Gast nicht den Rueckruf-Zettel.
  readonly escalationsByCall: KeyedThrottle;
  readonly repeats: CallRepeatsStore;
  // Wie oft `escalate_to_human` in einem Anruf hintereinander 503 bekam.
  readonly failedEscalations: CallRepeatsStore;
  readonly elapsedMs: () => number;
  readonly deadlineMs: number;
  readonly createOrderDeadlineMs: number;
  // Frist von `create_order` nur fuer Test-Restaurants (`tenants.is_test`); ohne Angabe gilt fuer alle
  // `createOrderDeadlineMs`.
  readonly testCreateOrderDeadlineMs: number | undefined;
  // Antwort auf einen signierten, aber unlesbaren Funktionsaufruf: ohne Funktionsnamen, darum immer dieselbe.
  readonly unreadableHandOver: OrderCheckAnswer;
}

// Erwartbare Uebergaben (der Anruf ist beendet oder gehoert einem anderen Restaurant) gehen nur gedrosselt an den
// Meldeweg, je Restaurant: Eine KI, die nach dem Ende weiter fragt, flutet ihn sonst. Jede andere Klasse geht einzeln
// hinaus, auch `conversation_busy`: Ein belegtes Gespraech ist selten und soll auffallen. Ausnahme `create_order`: Auf
// einem beendeten Anruf ohne Bestellung ging womoeglich eine Bestellung verloren; das geht jedes Mal hinaus,
// ebenso ein `escalate_to_human` mit fremdem Anruf: Dann gibt es keinen Rueckruf-Zettel.
function reportGateOf(
  inputs: VoiceInputs,
  entry: OrderCheckReport,
  errorClass: string,
): KeyedCountingGate | undefined {
  if (entry.tool === 'create_order' || entry.tool === 'escalate_to_human') return undefined;
  if (errorClass === 'call_ended') return inputs.gates.checkCallEnded;
  if (errorClass === 'foreign_call') return inputs.gates.checkCallForeign;
  return undefined;
}

// Was eine Zeile mit Fehlerklasse sagt: Eine Ablehnung des Kerns uebergibt mit eigenem Satz, ein unklarer Ausgang von
// `create_order` wird mit 503 wiederholt, alles andere ist eine gescheiterte Pruefung mit Uebergabe.
function failedCheckMessage(outcome: OrderCheckReport['outcome']): string {
  if (outcome === 'order_rejected') return 'voice: order rejected by the core, handed to a human';
  if (outcome === 'order_unavailable')
    return 'voice: create_order failed, answered 503 for a retry';
  if (outcome === 'ticket_unavailable')
    return 'voice: escalate_to_human failed, answered 503 for a retry';
  return 'voice: check failed, handed to a human';
}

// Eine Zeile je Pruefung, nur Kennungen, Funktion, Ergebnis-Code und Dauer; ueber dem Ziel als Warnung. Scheiterte die
// Pruefung selbst (Fehler im Kern, unbrauchbare Antwort), geht ihre Klasse zusaetzlich an den Meldeweg. Bei einer
// gedrosselten Klasse traegt die Zeile, die mit der Meldung hinausgeht, die Zahl der seither unterdrueckten. Scheiterte
// `create_order` unerwartet, geht das Fehlerobjekt selbst an den Meldeweg (Klasse und SQLSTATE, nie die Meldung).
function reportCheck(
  inputs: VoiceInputs,
  request: FastifyRequest,
  tenantId: string,
  entry: OrderCheckReport,
  error: unknown,
): void {
  const failedClass = entry.outcome === 'check_failed' ? entry.error_class : undefined;
  const gate = failedClass === undefined ? undefined : reportGateOf(inputs, entry, failedClass);
  const suppressed = gate?.pass(tenantId, inputs.deps.now());
  const fields = {
    tenant_id: tenantId,
    call_id: entry.call_id,
    tool: entry.tool,
    outcome: entry.outcome,
    ms: entry.ms,
    ...(entry.error_class === undefined ? {} : { error_class: entry.error_class }),
    ...(entry.flag === undefined ? {} : { flag: entry.flag }),
    ...(entry.invalid_fields === undefined ? {} : { invalid_fields: entry.invalid_fields }),
    ...(entry.reason === undefined ? {} : { reason: entry.reason }),
    ...(suppressed === undefined ? {} : { suppressed }),
  };
  if (entry.ms > VOICE_SLOW_CHECK_MS) {
    request.log.warn({ event: 'voice.check_slow', ...fields }, 'voice: check slower than target');
  } else if (entry.error_class !== undefined) {
    request.log.warn({ event: 'voice.check', ...fields }, failedCheckMessage(entry.outcome));
  } else {
    request.log.info({ event: 'voice.check', ...fields }, 'voice: check');
  }
  if (error !== undefined) {
    inputs.report.server('server.voice_check_failed', error, { route: routeOf(request), tenantId });
    return;
  }
  if (failedClass === undefined) return;
  if (gate !== undefined && suppressed === undefined) return;
  // Die Frist hat die Route schon gemeldet; das Angebot danach ist verworfen.
  if (failedClass === 'deadline_passed') return;
  inputs.report.server('server.voice_check_failed', null, {
    route: routeOf(request),
    tenantId,
    errorType: failedClass,
  });
}

// Was ein Funktionsaufruf ueber sich weiss, waehrend er laeuft: das Restaurant, sobald der Agent zugeordnet ist (fuer
// die Meldung eines 503 nach Fristablauf), und ob seine Frist um ist.
interface CallProgress {
  tenantId: string | undefined;
  readonly expired: () => boolean;
}

// Die Funktionen, deren unklarer Ausgang ein 503 ist, mit Logzeile, Meldeart und eigenem Tor.
const RETRIED_FUNCTIONS = {
  create_order: {
    event: 'voice.order_unavailable',
    message: 'voice: create_order answered 503 for a retry',
    kind: 'server.voice_order_unavailable',
    gate: 'orderUnavailable',
  },
  escalate_to_human: {
    event: 'voice.ticket_unavailable',
    message: 'voice: escalate_to_human answered 503 for a retry',
    kind: 'server.voice_ticket_unavailable',
    gate: 'ticketUnavailable',
  },
} as const;
type RetriedFunction = keyof typeof RETRIED_FUNCTIONS;

function retriedFunctionOf(tool: string): RetriedFunction | undefined {
  return tool === 'create_order' || tool === 'escalate_to_human' ? tool : undefined;
}

// Statt einer Antwort ein 503 fuer eine dieser Funktionen, mit dem festen Grund fuer Logzeile und Meldung.
interface RetryLater {
  readonly retry: 'unknown_agent' | 'throttled' | 'call_busy' | 'failed';
}

// Jeder Grund eines 503: einer aus `RetryLater` oder die abgelaufene Frist.
type UnavailableReason = RetryLater['retry'] | 'deadline';

// Agent nachschlagen, drosseln, pruefen. Was nicht beantwortet werden kann, endet in der Uebergabe an einen Menschen;
// bei `create_order` und `escalate_to_human` (`retried`) statt dessen in einem 503.
async function answerFunctionCall(
  inputs: VoiceInputs,
  work: FunctionWork,
  request: FastifyRequest,
  call: VoiceFunctionCall,
  handOver: OrderCheckAnswer,
  retried: RetriedFunction | undefined,
  now: Date,
  progress: CallProgress,
  arrivedMs: number,
  hooks: CheckPortHooks,
): Promise<OrderCheckAnswer | RetryLater> {
  const agent = await inputs.resolveAgent(inputs.provider.name, call.provider_agent_id);
  // Nur der Bestell-Agent darf Funktionen fuers Restaurant ausloesen. Der Notfall-Agent (`fallback`) wird wie ein
  // unbekannter Agent behandelt: gleicher Status, gleiche Antwort, keine Unterscheidung nach aussen — sonst koennte ein
  // Aufruf mit seiner ID bis hin zu `create_order` fuer das Restaurant angenommen werden.
  if (agent === null || agent.role !== 'order') {
    noteUnknownAgent(inputs, request, call.provider_call_id);
    return retried === undefined ? handOver : { retry: 'unknown_agent' };
  }
  progress.tenantId = agent.tenant_id;
  const throttle = retried === 'escalate_to_human' ? work.escalationsByCall : work.byCall;
  const decision = throttle.hit(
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
    return retried === undefined ? handOver : { retry: 'throttled' };
  }
  const answer = await handleFunctionCall(
    { name: call.name, args: call.args },
    { callId: call.provider_call_id, now, callerPhone: call.caller_phone },
    {
      checks: work.checkPortFor(agent.tenant_id, hooks),
      report: (entry, error) => {
        reportCheck(inputs, request, agent.tenant_id, entry, error);
      },
      elapsedMs: work.elapsedMs,
      // Die Dauer zaehlt ab Eingang, wie die Frist: Lesen des Bodys und Nachschlagen des Agenten gehoeren dazu.
      startedMs: arrivedMs,
      checkAnswer: checkAnswerBySchema,
      expired: progress.expired,
      repeats: work.repeats.of(agent.tenant_id, call.provider_call_id),
    },
  );
  if (!('unavailable' in answer)) return answer;
  return { retry: answer.unavailable === 'conversation_busy' ? 'call_busy' : 'failed' };
}

type Settled =
  | { readonly kind: 'answer'; readonly answer: OrderCheckAnswer | RetryLater }
  | { readonly kind: 'failed'; readonly error: unknown };

// Schluessel des Tors fuer ein 503, bevor der Agent einem Restaurant zugeordnet ist (Frist schon beim Eingang um,
// Agent unbekannt oder nicht nachschlagbar): alle solchen Faelle teilen sich ein Fenster.
const UNASSIGNED_TENANT_KEY = 'unassigned';

// `create_order` oder `escalate_to_human` ohne rechtzeitige oder eindeutige Antwort: 503 ohne Satz, eine Warnzeile je Fall und an den Meldeweg
// einmal je Fenster und Restaurant, nur mit Kennungen und festem Grund; die Warnzeile nach Fristablauf dazu mit der
// Frist in Millisekunden.
async function replyUnavailable(
  inputs: VoiceInputs,
  work: FunctionWork,
  tool: RetriedFunction,
  request: FastifyRequest,
  reply: FastifyReply,
  fields: {
    readonly tenantId: string | undefined;
    readonly callId: string;
    readonly reason: UnavailableReason;
    // Die Frist, die zuletzt galt; die Logzeile nennt sie nur beim Grund `deadline`.
    readonly deadlineMs: number;
  },
): Promise<FastifyReply> {
  const retried = RETRIED_FUNCTIONS[tool];
  const suppressed = inputs.gates[retried.gate].pass(
    fields.tenantId ?? UNASSIGNED_TENANT_KEY,
    inputs.deps.now(),
  );
  request.log.warn(
    {
      event: retried.event,
      ...(fields.tenantId === undefined ? {} : { tenant_id: fields.tenantId }),
      call_id: fields.callId,
      reason: fields.reason,
      ...(fields.reason === 'deadline' ? { deadline_ms: fields.deadlineMs } : {}),
      ...(suppressed === undefined ? {} : { suppressed }),
    },
    retried.message,
  );
  if (suppressed !== undefined) {
    inputs.report.server(retried.kind, null, {
      route: routeOf(request),
      errorType: fields.reason,
      ...(fields.tenantId === undefined ? {} : { tenantId: fields.tenantId }),
    });
  }
  if (tool === 'escalate_to_human') noteLostTicket(inputs, work, request, fields);
  await reply.code(503).send({ error: 'unavailable' });
  return reply;
}

const FAILED_ESCALATION = 'failed';

// Gezaehlt je Anruf, ohne Restaurant: Beim ersten Versuch kann es noch unbekannt sein.
const failedEscalationsOf = (work: FunctionWork, callId: string): CallRepeats =>
  work.failedEscalations.of(UNASSIGNED_TENANT_KEY, callId);

// Retell wiederholt `escalate_to_human` einmal. Scheitert auch das, stellt die KI ohne bestaetigten Zettel durch: Nimmt
// dort niemand ab, weiss es sonst keiner. Genau beim zweiten Mal eine eigene Warnzeile und Meldung, ohne Drossel.
function noteLostTicket(
  inputs: VoiceInputs,
  work: FunctionWork,
  request: FastifyRequest,
  fields: {
    readonly tenantId: string | undefined;
    readonly callId: string;
    readonly reason: UnavailableReason;
  },
): void {
  if (failedEscalationsOf(work, fields.callId).count(FAILED_ESCALATION) !== 2) return;
  const tenant = fields.tenantId;
  request.log.warn(
    {
      event: 'voice.ticket_lost',
      ...(tenant === undefined ? {} : { tenant_id: tenant }),
      call_id: fields.callId,
      reason: fields.reason,
    },
    'voice: escalate_to_human failed twice, caller handed over without a confirmed ticket',
  );
  inputs.report.server('server.voice_ticket_lost', null, {
    route: routeOf(request),
    errorType: fields.reason,
    ...(tenant === undefined ? {} : { tenantId: tenant }),
  });
}

// Die Frist des Aufrufs: zuerst die der Pruefungen ab Eingang; `restart` ersetzt sie durch eine andere, ebenfalls ab
// Eingang.
export interface FunctionDeadline {
  readonly deadline: Deadline;
  readonly arrivedMs: number;
  readonly restart: (ms: number) => Deadline;
}

// Die laufende Frist eines Aufrufs. `create_order` beginnt mit seiner eigenen; meldet das Anlegen ein Test-Restaurant
// und ist dafuer eine Frist gesetzt, ersetzt `replace` sie, wie jede Frist ab Eingang. Die Gesamtzeit bleibt so unter
// der eigenen Frist von `create_order`: Die Frist fuer Test-Restaurants ist nie laenger (`parseServerEnv`).
// Nach Ablauf oder nach `close` (die Antwort steht fest) ersetzt nichts mehr eine Frist: Ein Zeitgeber nach der Antwort
// wuerde nie gestoppt.
interface RunningDeadline {
  readonly expired: Promise<typeof DEADLINE>;
  readonly hasPassed: () => boolean;
  readonly ms: () => number;
  readonly replace: (ms: number) => void;
  readonly close: () => void;
}

function runningDeadline(
  timing: FunctionDeadline,
  first: Deadline,
  firstMs: number,
): RunningDeadline {
  let current = first;
  let currentMs = firstMs;
  let closed = false;
  let expire: (value: typeof DEADLINE) => void = () => undefined;
  const expired = new Promise<typeof DEADLINE>((resolve) => {
    expire = resolve;
  });
  // Nur die geltende Frist beendet den Aufruf; eine ersetzte, die trotzdem ablaeuft, zaehlt nicht mehr.
  const follow = (deadline: Deadline): void => {
    void deadline.expired.then(() => {
      if (current === deadline) expire(DEADLINE);
    });
  };
  follow(first);
  return {
    expired,
    hasPassed: () => current.hasPassed(),
    ms: () => currentMs,
    replace: (ms) => {
      if (closed || current.hasPassed()) return;
      current = timing.restart(ms);
      currentMs = ms;
      follow(current);
    },
    close: () => {
      closed = true;
    },
  };
}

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

// Ein Funktionsaufruf: nach gueltiger Signatur 200, notfalls mit der Uebergabe an einen Menschen; `create_order` und
// `escalate_to_human` mit unklarem Ausgang 503.
export async function receiveFunctionCall(
  inputs: VoiceInputs,
  work: FunctionWork,
  request: FastifyRequest,
  reply: FastifyReply,
  timing: FunctionDeadline,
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
  const ordering = handOver.tool === 'create_order';
  const retried = retriedFunctionOf(handOver.tool);
  const deadline = ordering
    ? runningDeadline(
        timing,
        timing.restart(work.createOrderDeadlineMs),
        work.createOrderDeadlineMs,
      )
    : runningDeadline(timing, timing.deadline, work.deadlineMs);
  const testMs = work.testCreateOrderDeadlineMs;
  // Die Marke liest das Anlegen in seiner eigenen Transaktion unter dem Tenant des Agenten, nie aus dem Anruf.
  const hooks: CheckPortHooks = {
    remainingMs: () => deadline.ms() - (work.elapsedMs() - timing.arrivedMs),
    ...(ordering && testMs !== undefined
      ? {
          onTestMark: (isTest) => {
            if (isTest) deadline.replace(testMs);
          },
        }
      : {}),
  };
  const progress: CallProgress = { tenantId: undefined, expired: () => deadline.hasPassed() };
  const replyFailed = (reason: UnavailableReason): Promise<FastifyReply> | undefined =>
    retried === undefined
      ? undefined
      : replyUnavailable(inputs, work, retried, request, reply, {
          tenantId: progress.tenantId,
          callId,
          reason,
          deadlineMs: deadline.ms(),
        });
  // Nach einem langsamen Upload ist die Frist womoeglich schon vorbei: Dann beginnt keine Arbeit mehr.
  if (deadline.hasPassed()) {
    deadline.close();
    const late = replyFailed('deadline');
    if (late !== undefined) return late;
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
    retried,
    now,
    progress,
    timing.arrivedMs,
    hooks,
  ).then(
    (answer): Settled => ({ kind: 'answer', answer }),
    (error: unknown): Settled => ({ kind: 'failed', error }),
  );
  const first = await Promise.race([settled, deadline.expired]);
  deadline.close();
  if (first === DEADLINE) {
    // `settled` weist nie ab; ein spaeter Fehler bleibt so nicht stumm. Scheitert selbst das Melden, bleibt eine
    // Zeile ohne Personendaten, statt einer unbehandelten Abweisung.
    void settled
      .then((late) => {
        if (late.kind === 'failed') noteFailure(inputs, request, callId, late.error, true);
        else noteSilentTablet(inputs, request, progress.tenantId, late.answer, now);
      })
      .catch((error: unknown) => {
        request.log.error(
          { event: 'voice.late_report_failed', call_id: callId, error_class: errorClassOf(error) },
          'voice: reporting a late function call failure failed',
        );
      });
    const late = replyFailed('deadline');
    if (late !== undefined) return late;
    noteDeadline(inputs, work, request, callId, handOver.tool);
    await reply.code(200).send(handOver.answer);
    return reply;
  }
  if (first.kind === 'failed') {
    noteFailure(inputs, request, callId, first.error, false);
    const failed = replyFailed('failed');
    if (failed !== undefined) return failed;
    await reply.code(200).send(handOver.answer);
    return reply;
  }
  if ('retry' in first.answer) {
    const pending = replyFailed(first.answer.retry);
    if (pending === undefined) throw new Error('voice: 503 ohne wiederholte Funktion');
    return pending;
  }
  noteSilentTablet(inputs, request, progress.tenantId, first.answer, now);
  if (retried === 'escalate_to_human') {
    failedEscalationsOf(work, callId).forget(FAILED_ESCALATION);
  }
  await reply.code(200).send(first.answer);
  return reply;
}

// Lehnte die Funktion ab, weil kein Annahme-Tablet erreichbar ist, kommt die Pause ins Protokoll, auch wenn die Antwort
// erst nach der Frist fertig wurde. Laeuft neben der Antwort her und haelt sie nie auf.
function noteSilentTablet(
  inputs: VoiceInputs,
  request: FastifyRequest,
  tenantId: string | undefined,
  answer: OrderCheckAnswer | RetryLater,
  now: Date,
): void {
  if (tenantId === undefined || 'retry' in answer || !answer.ok) return;
  if (answer.result.outcome !== 'intake_unreachable') return;
  void noteIntakePause(inputs, request, tenantId, 'function_call', now);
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
