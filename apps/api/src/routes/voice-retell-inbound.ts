import { checkOpeningState, classifyHandlerError } from '@fluvo/core';
import { readLiveVoiceAgents, withTenant, type Tx } from '@fluvo/db';
import {
  acceptWithFallback,
  acceptWithOrder,
  decideInbound,
  isPausedByDevice,
  recordWebhookDecision,
  type InboundState,
} from '@fluvo/module-voice';
import type {
  VoiceInboundDecision,
  VoiceInboundReading,
  VoiceUnavailableAction,
} from '@fluvo/schemas';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { CountingGate } from '../throttle.js';
import { createInboundFloodGate, type InboundFloodGate } from './voice-inbound-flood.js';
import { noteIntakePause } from './voice-intake-pause.js';
import {
  DEADLINE,
  noteUnknownAgent,
  readSignedBody,
  rejectSignature,
  routeOf,
  startDeadline,
  type KeyedCountingGate,
  type VoiceInputs,
} from './voice-retell-common.js';

// Eingang vor dem Abheben (`call_inbound`): Retell fragt, wer den Anruf annimmt. Quelle (403) und Signatur (401) vor
// dem Lesen des Inhalts; danach antwortet der Server immer 200, bei Frist, Fehler oder unlesbarem Inhalt leer. Die
// Entscheidung je Anruf wird einmal festgehalten (K28); ein wiederholter Webhook bekommt dieselbe Entscheidung — dieselbe
// Art und denselben Agenten, in seiner dann veröffentlichten Version und mit der dann hinterlegten zweiten Nummer.

export const RETELL_CALL_INBOUND_PATH = '/voice/retell/call-inbound';

// Frist der Antwort an Retell: deutlich unter dessen 10-Sekunden-Grenze, damit der Gast nicht wartet.
export const INBOUND_DEADLINE_MS = 1_000;
export const DEFAULT_INBOUND_FLOOD_LIMIT = 5;
export const INBOUND_FLOOD_TTL_MS = 10 * 60_000;

// Die leere Antwort vor dem Abheben: Es nimmt der Agent an der Nummer ab. Auch der Fehler-Handler des Plugins gibt sie
// zurueck, wenn der Body ueber der Grenze liegt.
export const INBOUND_EMPTY_RESPONSE = '{"call_inbound":{}}';

// Was jede Naht zu einem Restaurant gefragt wird: unter dessen Tenant, mit der hereingereichten Uhr.
export interface InboundPortContext {
  readonly tenantId: string;
  readonly now: Date;
}

// Ohne diese Naehte gibt es den Eingang nicht. Eine Vorgabe „eingeschaltet“ gibt es nur in Tests.
export interface VoiceInboundOptions {
  // Ist die KI des Restaurants eingeschaltet und gebucht (nur `active`)?
  readonly isAiIntakeActive: (tx: Tx, ctx: InboundPortContext) => Promise<boolean>;
  // Die zweite Nummer des Restaurants fuers Durchstellen; `null`, wenn keine gepflegt ist.
  readonly readTransferPhone: (tx: Tx, ctx: InboundPortContext) => Promise<string | null>;
  // Hat sich das Annahme-Tablet in den letzten zwei Minuten gemeldet?
  readonly isIntakeDeviceReachable: (tx: Tx, ctx: InboundPortContext) => Promise<boolean>;
  // Bei ausgeschalteter KI und ausserhalb der Oeffnungszeit; ohne Angabe `transfer`.
  readonly unavailableAction?: VoiceUnavailableAction;
}

// Was an der Einrichtung eines Restaurants fehlen kann, sodass die Entscheidung nicht wie gewollt ausfaellt.
export type SetupGap = Extract<
  VoiceInboundDecision['reason'],
  'transfer_phone_missing' | 'agent_unpublished' | 'agent_missing'
>;

// Was der Eingang je Anfrage braucht, ueber die gemeinsamen Teile hinaus.
export interface InboundDeps {
  readonly inputs: VoiceInputs;
  readonly inbound: VoiceInboundOptions;
  readonly flood: InboundFloodGate;
  readonly floodLimit: number;
  // Je Luecke der Einrichtung ein eigenes Tor, damit keine die andere verdeckt: hoechstens einmal je Fenster und
  // Restaurant.
  readonly setupGates: Readonly<Record<SetupGap, KeyedCountingGate>>;
  // Ein unerwarteter Fehler beim Entscheiden wird gemeldet, hoechstens einmal je Fenster (ADR 0060).
  readonly errorGate: CountingGate;
  // Eine Entscheidung, die laenger als die Frist brauchte, zaehlt als Meldung, hoechstens einmal je Fenster.
  readonly deadlineGate: CountingGate;
  // Eine signierte, aber unbrauchbare Frage (kein JSON, falsche Form) wird gemeldet, hoechstens einmal je Fenster.
  readonly unusableGate: CountingGate;
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly deadlineMs: number;
}

// Eine prozesslokale Flut-Bremse fuer den Eingang; der Takt zaehlt in ihr die Bestell-Anrufe.
export function createInboundGate(): InboundFloodGate {
  return createInboundFloodGate({ ttlMs: INBOUND_FLOOD_TTL_MS });
}

// Die Zustaende eines Restaurants unter seinem Tenant lesen und zur Entscheidungsform zusammensetzen. Die Flut-Zahl
// kommt aus dem Speicher (keine Transaktion), alles andere aus den Naehten und der Oeffnungszeit.
async function gatherState(deps: InboundDeps, tenantId: string, now: Date): Promise<InboundState> {
  const { inbound } = deps;
  const ctx = { tenantId, now };
  const read = await withTenant(tenantId, async (tx: Tx) => {
    const aiIntakeActive = await inbound.isAiIntakeActive(tx, ctx);
    const opening = await checkOpeningState(tx, { now });
    const intakeDeviceReachable = await inbound.isIntakeDeviceReachable(tx, ctx);
    const transferPhone = await inbound.readTransferPhone(tx, ctx);
    const agents = await readLiveVoiceAgents(tx, deps.inputs.provider.name);
    return { aiIntakeActive, opening, intakeDeviceReachable, transferPhone, agents };
  });
  return {
    blocked: false,
    aiIntakeActive: read.aiIntakeActive,
    opening: read.opening,
    intakeDeviceReachable: read.intakeDeviceReachable,
    activeOrderCalls: deps.flood.active(tenantId, now),
    floodLimit: deps.floodLimit,
    unavailableAction: inbound.unavailableAction ?? 'transfer',
    agents: read.agents,
    transferPhone: read.transferPhone,
  };
}

// Der Entscheid zu einer festgehaltenen Art. Stimmt die festgehaltene Art mit der gerade berechneten ueberein (der
// Normalfall, auch beim ersten Festhalten), gilt der berechnete Entscheid samt zutreffendem Grund. Nur wenn sich der
// Zustand seit der ersten Antwort geaendert hat, wird die Art aus dem aktuellen Zustand neu aufgebaut; ihr Grund ist
// dann nur ein Platzhalter und steht nicht im Log.
function decisionFor(
  stored: VoiceInboundDecision['kind'],
  fresh: VoiceInboundDecision,
  state: InboundState,
): VoiceInboundDecision {
  if (stored === fresh.kind) return fresh;
  switch (stored) {
    case 'accept_order':
      return acceptWithOrder(state.agents, state.transferPhone);
    case 'accept_fallback':
      return acceptWithFallback(state.agents, 'flood_limit');
    case 'reject':
      return { kind: 'reject', reason: 'blocked' };
    case 'empty':
      return { kind: 'empty', reason: 'agent_missing' };
  }
}

// Das Ergebnis einer Entscheidung: die Antwort-Bytes, und — bei bekanntem Restaurant — was in die Logzeile gehoert.
interface DecisionOutput {
  readonly body: string;
  readonly log: {
    readonly tenantId: string;
    readonly decision: VoiceInboundDecision['kind'];
    readonly reason: VoiceInboundDecision['reason'] | 'repeated';
    // Die genannte Fassung, wenn ein Agent annimmt.
    readonly agentVersion?: number;
  } | null;
  // Gesetzt, wenn gerade erst eine Entscheidung wegen unvollstaendiger Einrichtung festgehalten wurde: dann eine
  // Logzeile fuer das Restaurant; fehlt ein Agent oder seine veroeffentlichte Fassung, auch eine Meldung.
  readonly setupGap: { readonly tenantId: string; readonly gap: SetupGap } | null;
  // Das Restaurant, wenn die KI diesen Anruf nur wegen des stillen Annahme-Tablets nicht bekommt.
  readonly pausedTenantId: string | null;
  // Kein, ein unbekannter oder ein widerrufener Agent: Zu dieser Nummer kennt der Server kein Restaurant.
  readonly unknownAgent?: true;
}

const EMPTY_OUTPUT: DecisionOutput = {
  body: INBOUND_EMPTY_RESPONSE,
  log: null,
  setupGap: null,
  pausedTenantId: null,
};
const UNKNOWN_AGENT_OUTPUT: DecisionOutput = { ...EMPTY_OUTPUT, unknownAgent: true };

function setupGapOf(tenantId: string, decision: VoiceInboundDecision): DecisionOutput['setupGap'] {
  const { reason } = decision;
  return reason === 'transfer_phone_missing' ||
    reason === 'agent_unpublished' ||
    reason === 'agent_missing'
    ? { tenantId, gap: reason }
    : null;
}

// Agent → Restaurant → Zustaende → Entscheidung → festhalten. Ein unbekannter oder widerrufener Agent und eine fremde
// Anruf-ID antworten leer, ohne etwas festzuhalten. Ist die Frist beim Erreichen der Schreibschritte schon verstrichen,
// wird nichts mehr festgehalten; die leere Antwort ging dann ohnehin hinaus.
async function decide(
  deps: InboundDeps,
  call: VoiceInboundReading,
  now: Date,
  isExpired: () => boolean,
): Promise<DecisionOutput> {
  if (!call.ok) return EMPTY_OUTPUT;
  if (call.call.provider_agent_id === null) return UNKNOWN_AGENT_OUTPUT;
  const agent = await deps.inputs.resolveAgent(
    deps.inputs.provider.name,
    call.call.provider_agent_id,
  );
  if (agent === null) return UNKNOWN_AGENT_OUTPUT;
  const tenantId = agent.tenant_id;
  const callId = call.call.provider_call_id;
  const state = await gatherState(deps, tenantId, now);
  // Riegel am Beginn der Schreibschritte: Ist die Frist schon verstrichen, belegt und haelt der Server nichts mehr fest.
  // Ein Schreibvorgang, der danach noch beginnt (das `recordWebhookDecision` unten), kann die Frist zwar ueberlappen —
  // das ist folgenlos: Das Festhalten ist idempotent, und der Flut-Platz wird beim Anruf-Ende oder per TTL wieder frei.
  const fresh = decideInbound(state);
  const pausedTenantId = isPausedByDevice(state) ? tenantId : null;
  if (isExpired())
    return { ...EMPTY_OUTPUT, setupGap: setupGapOf(tenantId, fresh), pausedTenantId };
  // Den Flut-Platz atomar belegen, noch bevor etwas festgehalten wird: Ist keiner mehr frei, stellt der Notfall-Agent
  // durch (leer, wenn es keinen veroeffentlichten gibt).
  const held =
    fresh.kind === 'accept_order' && deps.flood.tryHold(tenantId, callId, deps.floodLimit, now);
  const intended =
    fresh.kind === 'accept_order' && !held
      ? acceptWithFallback(state.agents, 'flood_limit')
      : fresh;
  const record = await recordWebhookDecision(tenantId, {
    provider: deps.inputs.provider.name,
    provider_call_id: callId,
    decision: intended.kind,
  });
  if (!record.ok) {
    if (held) deps.flood.release(tenantId, callId);
    return EMPTY_OUTPUT;
  }
  const decision = decisionFor(record.decision, intended, state);
  // Der Flut-Platz gehoert genau zu einer festgehaltenen accept_order-Entscheidung; passt die festgehaltene Art nicht,
  // wird ein gerade belegter Platz wieder frei (idempotent).
  if (held && decision.kind !== 'accept_order') deps.flood.release(tenantId, callId);
  return {
    body: deps.inputs.provider.inboundResponse(decision),
    log: {
      tenantId,
      decision: decision.kind,
      reason: decision === intended ? decision.reason : 'repeated',
      ...('agent_version' in decision ? { agentVersion: decision.agent_version } : {}),
    },
    setupGap: record.status === 'recorded' ? setupGapOf(tenantId, decision) : null,
    // Bleibt nach einer wiederholten Frage der Bestell-Agent dran, hat die Stille noch keine Folge.
    pausedTenantId: decision.kind === 'accept_order' ? null : pausedTenantId,
  };
}

async function sendJson(reply: FastifyReply, body: string): Promise<FastifyReply> {
  await reply.header('content-type', 'application/json').code(200).send(body);
  return reply;
}

// Ein unerwarteter Fehler beim Entscheiden darf nicht stumm verschluckt werden: Er geht an den Meldeweg (ADR 0060),
// hoechstens einmal je Fenster, mit Fehlerklasse und — bei einem Datenbankfehler — SQLSTATE, nie mit Rufnummer oder
// Meldung (Regel 8). Der Server antwortet dem Anrufer trotzdem leer.
function reportInboundFailure(
  deps: InboundDeps,
  request: FastifyRequest,
  error: unknown,
  now: Date,
): void {
  const suppressed = deps.errorGate.pass(now);
  if (suppressed === undefined) return;
  const classified = classifyHandlerError(error);
  request.log.error(
    {
      event: 'voice.inbound_failed',
      route: routeOf(request),
      error_class: classified.errorClass,
      suppressed,
    },
    'voice: inbound decision failed before pickup',
  );
  deps.inputs.report.server('server.voice_inbound_failed', error, { route: routeOf(request) });
}

// Die Frist gewann: Der Anrufer bekam die leere Antwort, weil das Entscheiden zu lange dauerte. Je Anruf eine Logzeile,
// gemeldet hoechstens einmal je Fenster. Ohne Restaurant: Zu dem Zeitpunkt steht es womoeglich noch nicht fest.
function reportInboundDeadline(
  deps: InboundDeps,
  request: FastifyRequest,
  callId: string,
  now: Date,
): void {
  request.log.warn(
    {
      event: 'voice.inbound_deadline',
      route: routeOf(request),
      call_id: callId,
      ms: deps.deadlineMs,
    },
    'voice: inbound decision took too long, answered empty',
  );
  if (deps.deadlineGate.pass(now) === undefined) return;
  deps.inputs.report.server('server.voice_inbound_failed', null, {
    route: routeOf(request),
    errorType: DEADLINE,
  });
}

// Was eine Entscheidung ueber die Einrichtung und das Annahme-Tablet verraet, auch wenn sie erst nach der Frist fertig
// wurde.
function noteFindings(
  deps: InboundDeps,
  request: FastifyRequest,
  callId: string,
  output: DecisionOutput,
  now: Date,
): void {
  if (output.unknownAgent === true) noteUnknownAgent(deps.inputs, request, callId);
  if (output.setupGap !== null) noteSetupGap(deps, request, output.setupGap, now);
  if (output.pausedTenantId !== null)
    void noteIntakePause(deps.inputs, request, output.pausedTenantId, 'inbound', now);
}

// Die Einrichtung ist unvollstaendig: keine zweite Nummer (nur Logzeile, der Inhaber pflegt sie), oder ein Agent fehlt
// oder wurde nie veroeffentlicht (Logzeile und Meldung, das behebt nur ein Befehl). Je Fenster und Restaurant einmal.
function noteSetupGap(
  deps: InboundDeps,
  request: FastifyRequest,
  { tenantId, gap }: NonNullable<DecisionOutput['setupGap']>,
  now: Date,
): void {
  const suppressed = deps.setupGates[gap].pass(tenantId, now);
  if (suppressed === undefined) return;
  const fields = { tenant_id: tenantId, route: routeOf(request), suppressed };
  if (gap === 'transfer_phone_missing') {
    request.log.warn(
      { event: 'voice.transfer_phone_missing', ...fields },
      'voice: no second number configured, inbound answered empty',
    );
    return;
  }
  request.log.warn(
    { event: `voice.${gap}`, ...fields },
    'voice: an agent is missing or was never published and takes no call',
  );
  deps.inputs.report.server('server.voice_inbound_failed', null, {
    route: routeOf(request),
    tenantId,
    errorType: gap,
  });
}

// Eine signierte, aber unbrauchbare Frage vor dem Abheben (kein JSON oder falsche Form) geht an den Meldeweg (ADR 0060),
// hoechstens einmal je Fenster, mit festem Grund und ohne Inhalt. Der Anrufer bekommt trotzdem die leere Antwort.
function reportInboundUnusable(
  deps: InboundDeps,
  request: FastifyRequest,
  reason: 'unreadable' | 'malformed',
  now: Date,
): void {
  const suppressed = deps.unusableGate.pass(now);
  if (suppressed === undefined) return;
  request.log.warn(
    { event: 'voice.inbound_unusable', route: routeOf(request), reason, suppressed },
    'voice: signed inbound call cannot be used',
  );
  deps.inputs.report.server('server.voice_inbound_unusable', null, {
    route: routeOf(request),
    errorType: reason,
  });
}

// Was das Entscheiden gegen die Frist zurueckgibt: eine Entscheidung oder ein unerwarteter Fehler. Der Fehler wird nicht
// hier geworfen, sondern oben gemeldet, damit die Frist unterdessen schon leer antworten kann.
interface DecideFailure {
  readonly failed: true;
  readonly error: unknown;
}

function isDecideFailure(value: DecisionOutput | DecideFailure): value is DecideFailure {
  return 'failed' in value;
}

async function runDecide(
  deps: InboundDeps,
  reading: VoiceInboundReading,
  now: Date,
  isExpired: () => boolean,
): Promise<DecisionOutput | DecideFailure> {
  try {
    return await decide(deps, reading, now, isExpired);
  } catch (error) {
    return { failed: true, error };
  }
}

export async function receiveInboundCall(
  deps: InboundDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const now = deps.inputs.deps.now();
  const signed = readSignedBody(deps.inputs, request, now);
  if (!signed.ok) {
    // Falsche oder fehlende Signatur: 401 ohne Echo. Signiert, aber kein JSON: gemeldet und leer mit 200.
    if (signed.reason === 'signature') return rejectSignature(deps.inputs, request, reply);
    reportInboundUnusable(deps, request, 'unreadable', now);
    return sendJson(reply, INBOUND_EMPTY_RESPONSE);
  }
  const reading = deps.inputs.provider.readInboundCall(signed.body);
  if (!reading.ok) {
    reportInboundUnusable(deps, request, reading.reason, now);
    return sendJson(reply, INBOUND_EMPTY_RESPONSE);
  }

  // Ab hier die langsamen Schritte (Datenbank, Naehte): gegen die Frist laufen lassen; jeder Fehler und die Frist
  // antworten leer. Was nach der Frist noch laeuft, sendet nichts mehr — gewinnt die Frist, bekommt ein spaeter doch
  // noch auftretender Fehler trotzdem seine Meldung.
  const callId = reading.call.provider_call_id;
  const deadline = startDeadline(deps.sleep, deps.deadlineMs);
  const decided = runDecide(deps, reading, now, deadline.hasPassed);
  try {
    const output = await Promise.race([deadline.expired, decided]);
    if (output === DEADLINE) {
      reportInboundDeadline(deps, request, callId, now);
      // Die Frist gewann und hat schon leer geantwortet. Scheitert `decide` erst danach oder zeigt es eine Luecke der
      // Einrichtung, geht die Meldung trotzdem hinaus — mit frischer Uhr fuer die Drosselung des spaeteren Fensters. Das `.catch` ist nur eine Rueckfalltuer:
      // `runDecide` wirft nie, doch sollte das Melden selbst stolpern, bleibt eine feste Logzeile statt einer
      // unbehandelten Zurueckweisung.
      void decided
        .then((late) => {
          if (isDecideFailure(late)) {
            reportInboundFailure(deps, request, late.error, deps.inputs.deps.now());
          } else {
            noteFindings(deps, request, callId, late, deps.inputs.deps.now());
          }
        })
        .catch(() => {
          request.log.error(
            { event: 'voice.inbound_late_report_failed', route: routeOf(request) },
            'voice: reporting a late inbound failure itself failed',
          );
        });
      return sendJson(reply, INBOUND_EMPTY_RESPONSE);
    }
    if (isDecideFailure(output)) {
      reportInboundFailure(deps, request, output.error, now);
      return sendJson(reply, INBOUND_EMPTY_RESPONSE);
    }
    if (output.log !== null) {
      request.log.info(
        {
          event: 'voice.call_inbound',
          tenant_id: output.log.tenantId,
          decision: output.log.decision,
          reason: output.log.reason,
          ...(output.log.agentVersion === undefined
            ? {}
            : { agent_version: output.log.agentVersion }),
        },
        'voice: inbound decision before pickup',
      );
    }
    noteFindings(deps, request, callId, output, now);
    return sendJson(reply, output.body);
  } finally {
    deadline.stop.abort();
  }
}
