import { resolveVoiceAgent } from '@fluvo/db';
import {
  createCallRepeats,
  createRetellProvider,
  handOverAnswer,
  readWebhookDecision,
  recordCallEndedDiscardingQuotes,
  recordCallStarted,
  tenantCheckPort,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import { VOICE_CREATE_ORDER_DEADLINE_MS, VOICE_FUNCTION_DEADLINE_MS } from '@fluvo/schemas';
import type { FastifyPluginAsync, FastifyRequest, onRequestAsyncHookHandler } from 'fastify';
import { performance } from 'node:perf_hooks';
import type { ApiDeps } from '../deps.js';
import {
  createCountingGate,
  createIpThrottle,
  createKeyedThrottle,
  ipThrottlePreHandler,
  type IpThrottleConfig,
  type KeyedThrottleConfig,
} from '../throttle.js';
import { recordPauseOf } from './voice-intake-pause.js';
import {
  createKeyedCountingGate,
  createRejectionGates,
  createSourceGuard,
  routeOf,
  sleepUntilAborted,
  startDeadline,
  type Deadline,
  type RecordPause,
  type ResolveVoiceAgent,
  type VoiceInputs,
} from './voice-retell-common.js';
import { receiveCallEvent, type ForgetCall, type VoiceCallLog } from './voice-retell-events.js';
import {
  createInboundGate,
  DEFAULT_INBOUND_FLOOD_LIMIT,
  INBOUND_DEADLINE_MS,
  INBOUND_EMPTY_RESPONSE,
  receiveInboundCall,
  RETELL_CALL_INBOUND_PATH,
  type VoiceInboundOptions,
} from './voice-retell-inbound.js';
import {
  receiveFunctionCall,
  type CheckPortHooks,
  type FunctionWork,
} from './voice-retell-functions.js';

// Eingaenge der Telefon-KI von Retell, ohne Anmeldung: Anruf-Ereignisse und Funktionsaufrufe. Reihenfolge je Anfrage,
// noch vor dem Lesen des Bodys: Liste der Absender (403), Drossel je Quell-IP (429). Danach Signatur ueber den rohen Body (401, jede Ablehnung byte-gleich) → JSON und Form →
// Agent-ID → Restaurant → Arbeit. Der rohe Body bleibt in diesem gekapselten Plugin; andere Routen parsen JSON
// unveraendert. Ablehnungen gehen gedrosselt ins Log und an den Meldeweg (ADR 0060). Die Ablaeufe stehen in
// `voice-retell-events.ts` und `voice-retell-functions.ts`, die gemeinsamen Teile in `voice-retell-common.ts`.

export { sleepUntilAborted, type VoiceCallLog };
export { VOICE_SLOW_CHECK_MS } from './voice-retell-functions.js';

export const RETELL_EVENTS_PATH = '/voice/retell/events';
export const RETELL_FUNCTIONS_PATH = '/voice/retell/functions';

// Ein Ereignis nach dem Anruf traegt das ganze Transkript mit Wort-Zeiten; ein Funktionsaufruf das bisherige.
export const VOICE_EVENTS_BODY_LIMIT_BYTES = 2 * 1024 * 1024;
export const VOICE_FUNCTIONS_BODY_LIMIT_BYTES = 1024 * 1024;
// Die Frage vor dem Abheben traegt nur Anruf-ID, Agent-ID und ein paar Felder: wenige hundert Bytes. Eine enge Grenze
// weist aufgeblaehte Anfragen ab, bevor der rohe Body ueberhaupt gelesen und die Signatur geprueft wird.
export const VOICE_INBOUND_BODY_LIMIT_BYTES = 16 * 1024;

// Harte Fristen je Funktionsaufruf ab Eingang der Anfrage. Sie stehen in `@fluvo/schemas` neben den Wartezeiten der
// Einrichtung bei Retell, gegen die die Pruefliste sie haelt (Begruendung dort).
export const DEFAULT_VOICE_FUNCTION_DEADLINE_MS = VOICE_FUNCTION_DEADLINE_MS;
export const DEFAULT_VOICE_CREATE_ORDER_DEADLINE_MS = VOICE_CREATE_ORDER_DEADLINE_MS;

// Je Anruf und Restaurant: Ein Gespraech ruft selten mehr als ein paar Funktionen je Minute auf; ein Agent in einer
// Schleife soll weder sein Restaurant noch die anderen ausbremsen. Ueber alle Restaurants hoechstens 30 000 je Minute.
export const DEFAULT_VOICE_TENANT_THROTTLE: KeyedThrottleConfig = {
  limit: 60,
  tenantLimit: 600,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 30_000,
};

// Die Uebergabe an einen Menschen (`escalate_to_human`) zaehlt fuer sich: Eine KI, die sich an den Pruefungen fest
// laeuft, soll den Rueckruf-Zettel noch anlegen koennen. Je Anruf braucht sie einen Aufruf und eine Wiederholung; mehr
// als sechs in einer Minute sind eine Schleife.
export const DEFAULT_VOICE_ESCALATION_THROTTLE: KeyedThrottleConfig = {
  limit: 6,
  tenantLimit: 120,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 6_000,
};

// Je Quelle, fuer beide Eingaenge zusammen. Retell schickt fuer alle Restaurants von wenigen Adressen; laege diese
// Grenze unter dem, was die Drossel je Restaurant insgesamt durchlaesst, sperrte ein Restaurant in einer Schleife alle
// anderen aus, auch ihre Anruf-Enden. Darum das Doppelte des globalen Deckels der Funktionsaufrufe: Platz fuer diese,
// fuer die Uebergaben und fuer die zwei bis drei Ereignisse je Anruf. Sie schuetzt nur vor einer Flut fremder Absender,
// bevor der Body gelesen wird; das Raten verhindert die Signatur.
export const DEFAULT_VOICE_IP_THROTTLE: IpThrottleConfig = {
  limit: 2 * DEFAULT_VOICE_TENANT_THROTTLE.globalLimit,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Was die App fuer die Eingaenge braucht. Ohne Angabe sind sie abgeschaltet (404).
export interface VoiceOptions {
  readonly retellApiKeys: readonly string[];
  // Adressen oder Netze, von denen Retell sendet (`FLOVU_RETELL_SOURCE_IPS`, schon geprueft); jede andere Quelle
  // bekommt 403.
  readonly retellSourceIps: readonly string[];
  // Ohne Angabe das Modul `voice`; das Ende verwirft dort die Angebote des Anrufs.
  readonly callLog?: VoiceCallLog;
  // Ohne Angabe die Pruef-Funktionen des Kerns unter dem Tenant des Agenten; `hooks` reicht die Restzeit des Aufrufs
  // herein, bei `create_order` dazu den Empfaenger der Testmarke.
  readonly checkPortFor?: (tenantId: string, hooks: CheckPortHooks) => OrderCheckPort;
  // Zuordnung Agent → Restaurant; ohne Angabe `resolveVoiceAgent` der Datenbank.
  readonly resolveAgent?: ResolveVoiceAgent;
  // Haelt die Pause bei stillem Annahme-Tablet fest; ohne Angabe das Modul `voice` unter dem Tenant des Agenten.
  readonly recordPause?: RecordPause;
  // Harte Frist je Funktionsaufruf; ohne Angabe `DEFAULT_VOICE_FUNCTION_DEADLINE_MS`.
  readonly functionDeadlineMs?: number;
  // Harte Frist von `create_order`; ohne Angabe `DEFAULT_VOICE_CREATE_ORDER_DEADLINE_MS`.
  readonly createOrderDeadlineMs?: number;
  // Harte Frist von `create_order` nur fuer Test-Restaurants (`tenants.is_test`, gelesen in der Transaktion des
  // Anlegens), zur Probe aus `FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS`; ohne Angabe gilt auch fuer sie
  // `createOrderDeadlineMs`.
  readonly testCreateOrderDeadlineMs?: number;
  // Wartet die Frist ab und hoert auf, sobald `signal` abbricht; ohne Angabe `sleepUntilAborted`.
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  // Monotone Uhr in Millisekunden fuer die Dauer eines Aufrufs; ohne Angabe `performance.now`.
  readonly elapsedMs?: () => number;
  // Naehte des Eingangs vor dem Abheben; ohne Angabe gibt es ihn nicht (404).
  readonly inbound?: VoiceInboundOptions;
}

export interface VoiceRetellRoutesOptions {
  readonly deps: ApiDeps;
  readonly voice: VoiceOptions | undefined;
  // Je Quell-IP, vor dem Lesen des Bodys, fuer beide Eingaenge.
  readonly ipThrottle: IpThrottleConfig;
  // Je Anruf und Restaurant, fuer die Funktionsaufrufe ausser der Uebergabe.
  readonly tenantThrottle: KeyedThrottleConfig;
  // Je Anruf und Restaurant, nur fuer die Uebergabe an einen Menschen.
  readonly escalationThrottle: KeyedThrottleConfig;
}

export const voiceRetellRoutes: FastifyPluginAsync<VoiceRetellRoutesOptions> = async (
  app,
  opts,
) => {
  const { deps, voice } = opts;
  // Ohne Schluessel gibt es die Routen nicht: Der 404 des Servers antwortet.
  if (voice === undefined) return;

  const gates = createRejectionGates();
  const inputs: VoiceInputs = {
    deps,
    provider: createRetellProvider({ apiKeys: voice.retellApiKeys }),
    gates,
    guard: createSourceGuard(deps, gates, app.errorReport, voice.retellSourceIps),
    report: app.errorReport,
    resolveAgent: voice.resolveAgent ?? resolveVoiceAgent,
    recordPause: voice.recordPause ?? recordPauseOf,
  };
  const callLog: VoiceCallLog = voice.callLog ?? {
    recordStarted: recordCallStarted,
    recordEnded: recordCallEndedDiscardingQuotes,
    readDecision: readWebhookDecision,
  };
  // Flut-Bremse vor dem Abheben: prozesslokal, je Restaurant. Das Anruf-Ende gibt hier seinen Platz frei, darum gibt es
  // sie auch ohne eingeschalteten Eingang (dann zaehlt nur das Freigeben, nie das Halten).
  const flood = createInboundGate();
  const work: FunctionWork = {
    checkPortFor:
      voice.checkPortFor ??
      ((tenantId, hooks) =>
        tenantCheckPort(tenantId, { provider: inputs.provider.name, ...hooks })),
    byCall: createKeyedThrottle(opts.tenantThrottle),
    escalationsByCall: createKeyedThrottle(opts.escalationThrottle),
    repeats: createCallRepeats(),
    failedEscalations: createCallRepeats(),
    elapsedMs: voice.elapsedMs ?? (() => performance.now()),
    deadlineMs: voice.functionDeadlineMs ?? DEFAULT_VOICE_FUNCTION_DEADLINE_MS,
    createOrderDeadlineMs: voice.createOrderDeadlineMs ?? DEFAULT_VOICE_CREATE_ORDER_DEADLINE_MS,
    testCreateOrderDeadlineMs: voice.testCreateOrderDeadlineMs,
    unreadableHandOver: handOverAnswer({ name: '', args: undefined }).answer,
  };
  const forgetCall: ForgetCall = (tenantId, callId) => {
    flood.release(tenantId, callId);
    work.repeats.end(tenantId, callId);
  };
  const sleep = voice.sleep ?? sleepUntilAborted;

  // Eine Instanz fuer beide Eingaenge: ein Budget je Quelle.
  const byIp = ipThrottlePreHandler(
    createIpThrottle(opts.ipThrottle),
    deps.now,
    'throttle.voice_ip_cap',
  );
  // Die Frist eines Funktionsaufrufs zaehlt ab Eingang; jede Antwort stoppt ihren Timer. Bis der Name der Funktion
  // gelesen ist, gilt die Frist der Pruefungen; `create_order` ersetzt sie dann durch seine eigene, ebenfalls ab Eingang.
  const deadlines = new WeakMap<FastifyRequest, Deadline>();
  const arrivals = new WeakMap<FastifyRequest, number>();
  const startFunctionDeadline: onRequestAsyncHookHandler = async (request) => {
    arrivals.set(request, work.elapsedMs());
    deadlines.set(request, startDeadline(sleep, work.deadlineMs));
  };
  const arrivalOf = (request: FastifyRequest): number => arrivals.get(request) ?? work.elapsedMs();
  const restartDeadline = (request: FastifyRequest, ms: number): Deadline => {
    deadlines.get(request)?.stop.abort();
    const spent = work.elapsedMs() - arrivalOf(request);
    const next = startDeadline(sleep, Math.max(0, ms - spent));
    deadlines.set(request, next);
    return next;
  };
  app.addHook('onResponse', async (request) => {
    deadlines.get(request)?.stop.abort();
  });

  // Nur in diesem gekapselten Plugin: Jeder Body bleibt als rohe Bytes stehen, damit die Signatur genau ueber das
  // Gesendete rechnet. Gelesen wird er erst nach der Pruefung.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });

  // Ein Body ueber der Grenze scheitert schon beim Lesen, die Signatur laesst sich ohne ihn nicht pruefen. Ereignisse
  // bekommen 413 vom Fehler-Handler der App.
  // Ein Funktionsaufruf bekommt dieselbe feste Uebergabe wie ein unlesbarer: Sie traegt keinen Wert, ein Absender ohne
  // Schluessel erfaehrt daraus nichts, und ein echter, sehr langer Anruf bleibt nicht ohne Satz. Jeder andere Fehler
  // geht weiter an den Fehler-Handler der App.
  app.setErrorHandler(async (error: unknown, request, reply) => {
    const status =
      typeof error === 'object' && error !== null ? Reflect.get(error, 'statusCode') : undefined;
    if (status !== 413) throw error;
    const suppressed = gates.tooLarge.pass(deps.now());
    if (suppressed !== undefined) {
      request.log.warn(
        { event: 'voice.too_large', route: routeOf(request), status: 413, suppressed },
        'voice: request above the size limit refused',
      );
    }
    const route = routeOf(request);
    if (route.endsWith(RETELL_FUNCTIONS_PATH)) {
      await reply.code(200).send(work.unreadableHandOver);
      return reply;
    }
    // Die Frage vor dem Abheben bekommt dieselbe leere Antwort wie bei unlesbarem Inhalt: Es nimmt der Agent an der
    // Nummer ab. Jeder andere Eingang bekommt 413 vom Fehler-Handler der App.
    if (route.endsWith(RETELL_CALL_INBOUND_PATH)) {
      await reply.code(200).header('content-type', 'application/json').send(INBOUND_EMPTY_RESPONSE);
      return reply;
    }
    throw error;
  });

  app.post(
    RETELL_EVENTS_PATH,
    { bodyLimit: VOICE_EVENTS_BODY_LIMIT_BYTES, onRequest: [inputs.guard.admit, byIp] },
    async (request, reply) =>
      receiveCallEvent(inputs, callLog, work.elapsedMs, request, reply, forgetCall),
  );

  // Der Eingang vor dem Abheben gibt es nur mit seinen Naehten; sonst antwortet der 404 des Servers.
  if (voice.inbound !== undefined) {
    const inbound = voice.inbound;
    const setupGates = {
      transfer_phone_missing: createKeyedCountingGate(60_000, 1_000),
      agent_unpublished: createKeyedCountingGate(60_000, 1_000),
      agent_missing: createKeyedCountingGate(60_000, 1_000),
    };
    const inboundErrorGate = createCountingGate(60_000);
    const inboundDeadlineGate = createCountingGate(60_000);
    const inboundUnusableGate = createCountingGate(60_000);
    app.post(
      RETELL_CALL_INBOUND_PATH,
      { bodyLimit: VOICE_INBOUND_BODY_LIMIT_BYTES, onRequest: [inputs.guard.admit, byIp] },
      async (request, reply) =>
        receiveInboundCall(
          {
            inputs,
            inbound,
            flood,
            floodLimit: DEFAULT_INBOUND_FLOOD_LIMIT,
            setupGates,
            errorGate: inboundErrorGate,
            deadlineGate: inboundDeadlineGate,
            unusableGate: inboundUnusableGate,
            sleep,
            deadlineMs: INBOUND_DEADLINE_MS,
          },
          request,
          reply,
        ),
    );
  }

  app.post(
    RETELL_FUNCTIONS_PATH,
    {
      bodyLimit: VOICE_FUNCTIONS_BODY_LIMIT_BYTES,
      onRequest: [inputs.guard.admit, byIp, startFunctionDeadline],
    },
    async (request, reply) => {
      const deadline = deadlines.get(request);
      // `startFunctionDeadline` laeuft als onRequest vor jedem Handler; fehlt die Frist, ist das ein Programmierfehler.
      if (deadline === undefined) throw new Error('voice: function call without deadline');
      try {
        return await receiveFunctionCall(inputs, work, request, reply, {
          deadline,
          arrivedMs: arrivalOf(request),
          restart: (ms) => restartDeadline(request, ms),
        });
      } finally {
        deadlines.get(request)?.stop.abort();
      }
    },
  );
};
